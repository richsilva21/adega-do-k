-- =============================================================================
-- Taxas da maquininha e resultado das vendas (líquido e lucro)
--
-- - Uma taxa por forma de pagamento: percentual + valor fixo por transação.
-- - A taxa é GRAVADA em cada pagamento no momento em que ele é registrado, e o
--   custo de cada item é gravado na venda: mudar taxas ou custos depois não
--   altera o histórico.
-- - Devoluções não devolvem a taxa (a maquininha normalmente não estorna).
-- =============================================================================

create table public.taxas_pagamento (
  forma               text primary key check (forma in ('dinheiro', 'debito', 'credito', 'pix')),
  percentual          numeric(6, 3) not null default 0 check (percentual between 0 and 30),
  fixo_centavos       bigint not null default 0 check (fixo_centavos between 0 and 10000),
  atualizado_em       timestamptz not null default now(),
  atualizado_por      uuid references public.perfis (id),
  check (forma <> 'dinheiro' or (percentual = 0 and fixo_centavos = 0))
);
insert into public.taxas_pagamento (forma) values ('dinheiro'), ('debito'), ('credito'), ('pix');

create or replace function public.tg_taxas_atualizado() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.atualizado_em := now();
  new.atualizado_por := auth.uid();
  return new;
end $$;
create trigger taxas_pagamento_atualizado before update on public.taxas_pagamento
  for each row execute function public.tg_taxas_atualizado();
create trigger taxas_pagamento_auditoria after update on public.taxas_pagamento
  for each row execute function public.tg_auditar();
create trigger taxas_pagamento_sem_exclusao before delete on public.taxas_pagamento
  for each row execute function public.tg_imutavel();

alter table public.taxas_pagamento enable row level security;
create policy leitura_usuarios_ativos on public.taxas_pagamento for select to authenticated
  using (public.papel_atual() is not null);
create policy admin_altera on public.taxas_pagamento for update to authenticated
  using (public.papel_atual() = 'admin') with check (public.papel_atual() = 'admin');
revoke all on public.taxas_pagamento from anon, authenticated;
grant select on public.taxas_pagamento to authenticated;
grant update (percentual, fixo_centavos) on public.taxas_pagamento to authenticated;

-- ---------------------------------------------------------------------------
-- Taxa gravada em cada pagamento
-- ---------------------------------------------------------------------------
alter table public.venda_pagamentos
  add column taxa_percentual numeric(6, 3) not null default 0,
  add column taxa_fixa_centavos bigint not null default 0,
  add column taxa_centavos bigint not null default 0 check (taxa_centavos >= 0);

-- Vale para venda online e offline: o pagamento é sempre inserido por funções do banco.
create or replace function public.tg_pagamento_taxa() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_taxa public.taxas_pagamento;
begin
  select * into v_taxa from public.taxas_pagamento where forma = new.forma;
  new.taxa_percentual := coalesce(v_taxa.percentual, 0);
  new.taxa_fixa_centavos := coalesce(v_taxa.fixo_centavos, 0);
  new.taxa_centavos := least(
    round(new.valor_centavos * new.taxa_percentual / 100)::bigint + new.taxa_fixa_centavos,
    new.valor_centavos);
  return new;
end $$;
create trigger venda_pagamentos_taxa before insert on public.venda_pagamentos
  for each row execute function public.tg_pagamento_taxa();

-- ---------------------------------------------------------------------------
-- Custo gravado em cada item (para o lucro). Itens antigos ficam com null e o
-- cálculo usa o custo atual do produto como aproximação.
-- ---------------------------------------------------------------------------
alter table public.venda_itens add column custo_unitario_centavos bigint check (custo_unitario_centavos >= 0);

create or replace function public.tg_item_custo() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select custo_centavos into new.custo_unitario_centavos from public.produtos where id = new.produto_id;
  return new;
end $$;
create trigger venda_itens_custo before insert on public.venda_itens
  for each row execute function public.tg_item_custo();

revoke execute on function public.tg_pagamento_taxa(), public.tg_item_custo(), public.tg_taxas_atualizado()
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Resultado por venda (respeita o RLS de quem consulta)
--   taxas:    soma das taxas dos pagamentos
--   devolvido: soma das devoluções
--   liquido:  total - devolvido - taxas          (o que efetivamente fica)
--   custo:    custo dos itens que não voltaram ao estoque
--   lucro:    liquido - custo
-- ---------------------------------------------------------------------------
create view public.vendas_resultado with (security_invoker = true) as
select
  v.id as venda_id,
  v.total_centavos,
  coalesce(pg.taxas, 0)::bigint as taxas_centavos,
  coalesce(dv.devolvido, 0)::bigint as devolvido_centavos,
  (v.total_centavos - coalesce(dv.devolvido, 0) - coalesce(pg.taxas, 0))::bigint as liquido_centavos,
  coalesce(it.custo, 0)::bigint as custo_centavos,
  (v.total_centavos - coalesce(dv.devolvido, 0) - coalesce(pg.taxas, 0) - coalesce(it.custo, 0))::bigint as lucro_centavos,
  coalesce(it.custo_estimado, false) as custo_estimado
from public.vendas v
left join (
  select venda_id, sum(taxa_centavos) as taxas from public.venda_pagamentos group by venda_id
) pg on pg.venda_id = v.id
left join (
  select venda_id, sum(valor_centavos) as devolvido from public.devolucoes group by venda_id
) dv on dv.venda_id = v.id
left join (
  select i.venda_id,
         sum(coalesce(i.custo_unitario_centavos, p.custo_centavos)
             * (i.quantidade - coalesce(r.voltou, 0))) as custo,
         bool_or(i.custo_unitario_centavos is null) as custo_estimado
    from public.venda_itens i
    join public.produtos p on p.id = i.produto_id
    left join (
      select venda_item_id, sum(quantidade) as voltou from public.devolucao_itens
       where retorna_estoque group by venda_item_id
    ) r on r.venda_item_id = i.id
   group by i.venda_id
) it on it.venda_id = v.id
where v.status = 'finalizada';

revoke all on public.vendas_resultado from anon, authenticated;
grant select on public.vendas_resultado to authenticated;

-- ---------------------------------------------------------------------------
-- Relatório de resultado por dia (gerente/admin)
-- ---------------------------------------------------------------------------
create or replace function public.rel_resultado(p_de date, p_ate date)
returns table (dia date, vendas bigint, bruto_centavos bigint, devolvido_centavos bigint, taxas_centavos bigint,
               liquido_centavos bigint, custo_centavos bigint, lucro_centavos bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform public.exigir_papel('admin', 'gerente');
  return query
  select (v.finalizada_em at time zone 'America/Sao_Paulo')::date,
         count(*)::bigint,
         sum(r.total_centavos)::bigint,
         sum(r.devolvido_centavos)::bigint,
         sum(r.taxas_centavos)::bigint,
         sum(r.liquido_centavos)::bigint,
         sum(r.custo_centavos)::bigint,
         sum(r.lucro_centavos)::bigint
    from public.vendas v
    join public.vendas_resultado r on r.venda_id = v.id
   where v.status = 'finalizada'
     and (v.finalizada_em at time zone 'America/Sao_Paulo')::date between p_de and p_ate
   group by 1
   order by 1;
end $$;

-- Formas de pagamento passam a mostrar as taxas e o líquido
drop function public.rel_formas_pagamento(date, date);
create function public.rel_formas_pagamento(p_de date, p_ate date)
returns table (forma text, vendas bigint, recebido_centavos bigint, troco_centavos bigint,
               devolvido_centavos bigint, taxas_centavos bigint, liquido_centavos bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform public.exigir_papel('admin', 'gerente');
  return query
  with formas(forma) as (values ('dinheiro'), ('debito'), ('credito'), ('pix')),
  p as (
    select pg.forma, count(distinct v.id) as n, sum(pg.valor_centavos) as rec, sum(pg.taxa_centavos) as tx
      from public.venda_pagamentos pg join public.vendas v on v.id = pg.venda_id
     where v.status = 'finalizada'
       and (v.finalizada_em at time zone 'America/Sao_Paulo')::date between p_de and p_ate
     group by pg.forma
  ),
  t as (
    select sum(troco_centavos) as tr from public.vendas
     where status = 'finalizada'
       and (finalizada_em at time zone 'America/Sao_Paulo')::date between p_de and p_ate
  ),
  d as (
    select forma_reembolso as forma, sum(valor_centavos) as dv from public.devolucoes
     where (criado_em at time zone 'America/Sao_Paulo')::date between p_de and p_ate
     group by forma_reembolso
  )
  select f.forma,
         coalesce(p.n, 0)::bigint,
         coalesce(p.rec, 0)::bigint,
         (case when f.forma = 'dinheiro' then coalesce((select tr from t), 0) else 0 end)::bigint,
         coalesce(d.dv, 0)::bigint,
         coalesce(p.tx, 0)::bigint,
         (coalesce(p.rec, 0) - coalesce(d.dv, 0) - coalesce(p.tx, 0)
          - case when f.forma = 'dinheiro' then coalesce((select tr from t), 0) else 0 end)::bigint
    from formas f left join p on p.forma = f.forma left join d on d.forma = f.forma
   order by 3 desc;
end $$;

revoke execute on function public.rel_resultado(date, date), public.rel_formas_pagamento(date, date) from public, anon;
grant execute on function public.rel_resultado(date, date), public.rel_formas_pagamento(date, date) to authenticated;

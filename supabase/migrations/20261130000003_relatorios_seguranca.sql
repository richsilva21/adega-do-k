-- =============================================================================
-- Adega Caixa — relatórios, RLS e permissões
-- Datas de relatório usam o fuso America/Sao_Paulo.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Relatórios (gerente/admin, exceto estoque baixo)
-- ---------------------------------------------------------------------------
create or replace function public.rel_vendas_periodo(p_de date, p_ate date)
returns table (dia date, vendas bigint, canceladas bigint, subtotal_centavos bigint,
               desconto_centavos bigint, total_centavos bigint, devolvido_centavos bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform public.exigir_papel('admin', 'gerente');
  return query
  with v as (
    select (coalesce(finalizada_em, cancelada_em) at time zone 'America/Sao_Paulo')::date as d, *
      from public.vendas where status in ('finalizada', 'cancelada') and finalizada_em is not null
  ), dv as (
    select (criado_em at time zone 'America/Sao_Paulo')::date as d, sum(valor_centavos) as v
      from public.devolucoes group by 1
  ), dias as (
    select d from v union select d from dv
  )
  select dias.d,
         count(v.id) filter (where v.status = 'finalizada'),
         count(v.id) filter (where v.status = 'cancelada'),
         coalesce(sum(v.subtotal_centavos) filter (where v.status = 'finalizada'), 0)::bigint,
         coalesce(sum(v.desconto_centavos) filter (where v.status = 'finalizada'), 0)::bigint,
         coalesce(sum(v.total_centavos) filter (where v.status = 'finalizada'), 0)::bigint,
         coalesce(max(dv.v), 0)::bigint
    from dias
    left join v on v.d = dias.d
    left join dv on dv.d = dias.d
   where dias.d between p_de and p_ate
   group by dias.d
   order by dias.d;
end $$;

create or replace function public.rel_produtos_mais_vendidos(p_de date, p_ate date, p_limite integer default 20)
returns table (produto_id bigint, nome text, quantidade bigint, devolvida bigint, total_centavos bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform public.exigir_papel('admin', 'gerente');
  return query
  select i.produto_id, max(p.nome), sum(i.quantidade)::bigint, sum(i.quantidade_devolvida)::bigint,
         sum(i.total_centavos)::bigint
    from public.venda_itens i
    join public.vendas v on v.id = i.venda_id
    join public.produtos p on p.id = i.produto_id
   where v.status = 'finalizada'
     and (v.finalizada_em at time zone 'America/Sao_Paulo')::date between p_de and p_ate
   group by i.produto_id
   order by 3 desc, 5 desc
   limit greatest(coalesce(p_limite, 20), 1);
end $$;

create or replace function public.rel_formas_pagamento(p_de date, p_ate date)
returns table (forma text, vendas bigint, recebido_centavos bigint, troco_centavos bigint,
               devolvido_centavos bigint, liquido_centavos bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform public.exigir_papel('admin', 'gerente');
  return query
  with formas(forma) as (values ('dinheiro'), ('debito'), ('credito'), ('pix')),
  p as (
    select pg.forma, count(distinct v.id) as n, sum(pg.valor_centavos) as rec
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
         (coalesce(p.rec, 0) - coalesce(d.dv, 0)
          - case when f.forma = 'dinheiro' then coalesce((select tr from t), 0) else 0 end)::bigint
    from formas f left join p on p.forma = f.forma left join d on d.forma = f.forma
   order by 3 desc;
end $$;

create or replace function public.rel_estoque_baixo()
returns table (produto_id bigint, nome text, categoria text, marca text, estoque integer,
               estoque_minimo integer, faltam integer)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform public.exigir_papel('admin', 'gerente', 'operador');
  return query
  select p.id, p.nome, c.nome, p.marca, p.estoque, p.estoque_minimo, p.estoque_minimo - p.estoque
    from public.produtos p left join public.categorias c on c.id = p.categoria_id
   where p.ativo and p.estoque <= p.estoque_minimo
   order by (p.estoque_minimo - p.estoque) desc, p.nome;
end $$;

create or replace function public.rel_movimentos_caixa(p_de date, p_ate date)
returns table (criado_em timestamptz, caixa_id bigint, tipo text, forma text, valor_centavos bigint,
               descricao text, usuario text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform public.exigir_papel('admin', 'gerente');
  return query
  select * from (
    select m.criado_em, m.caixa_id, m.tipo, 'dinheiro'::text, m.valor_centavos, m.motivo, pf.nome
      from public.caixa_movimentos m join public.perfis pf on pf.id = m.usuario_id
    union all
    select d.criado_em, d.caixa_id, 'devolucao'::text, d.forma_reembolso, d.valor_centavos,
           'Venda #' || d.venda_id || ': ' || d.motivo, pf.nome
      from public.devolucoes d join public.perfis pf on pf.id = d.usuario_id
    union all
    select c.aberto_em, c.id, 'abertura'::text, 'dinheiro'::text, c.valor_inicial_centavos,
           c.observacao_abertura, pf.nome
      from public.caixas c join public.perfis pf on pf.id = c.aberto_por
  ) x
  where (x.criado_em at time zone 'America/Sao_Paulo')::date between p_de and p_ate
  order by x.criado_em;
end $$;

create or replace function public.rel_fechamentos(p_de date, p_ate date)
returns table (caixa_id bigint, aberto_em timestamptz, fechado_em timestamptz, aberto_por text,
               fechado_por text, valor_inicial_centavos bigint, esperado_centavos bigint,
               contado_centavos bigint, diferenca_centavos bigint, conferencia jsonb)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform public.exigir_papel('admin', 'gerente');
  return query
  select c.id, c.aberto_em, c.fechado_em, pa.nome, pf.nome, c.valor_inicial_centavos,
         coalesce(sum(cf.esperado_centavos), 0)::bigint,
         coalesce(sum(cf.contado_centavos), 0)::bigint,
         coalesce(sum(cf.diferenca_centavos), 0)::bigint,
         coalesce(jsonb_agg(to_jsonb(cf) order by cf.forma) filter (where cf.id is not null), '[]'::jsonb)
    from public.caixas c
    join public.perfis pa on pa.id = c.aberto_por
    left join public.perfis pf on pf.id = c.fechado_por
    left join public.caixa_conferencias cf on cf.caixa_id = c.id
   where c.status = 'fechado'
     and (c.fechado_em at time zone 'America/Sao_Paulo')::date between p_de and p_ate
   group by c.id, pa.nome, pf.nome
   order by c.fechado_em desc;
end $$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['perfis', 'auditoria', 'configuracoes', 'categorias', 'fornecedores', 'clientes',
                           'produtos', 'movimentos_estoque', 'caixas', 'caixa_movimentos', 'caixa_conferencias',
                           'vendas', 'venda_itens', 'venda_pagamentos', 'devolucoes', 'devolucao_itens'] loop
    execute format('alter table public.%I enable row level security', t);
    if t <> 'auditoria' then
      execute format('create policy leitura_usuarios_ativos on public.%I for select to authenticated
                      using (public.papel_atual() is not null)', t);
    end if;
  end loop;
end $$;

create policy leitura_admin on public.auditoria for select to authenticated
  using (public.papel_atual() = 'admin');

-- Cadastros editáveis diretamente (gerente/admin); clientes por qualquer usuário ativo.
create policy gerente_insere on public.categorias for insert to authenticated
  with check (public.papel_atual() in ('admin', 'gerente'));
create policy gerente_altera on public.categorias for update to authenticated
  using (public.papel_atual() in ('admin', 'gerente')) with check (public.papel_atual() in ('admin', 'gerente'));
create policy gerente_insere on public.fornecedores for insert to authenticated
  with check (public.papel_atual() in ('admin', 'gerente'));
create policy gerente_altera on public.fornecedores for update to authenticated
  using (public.papel_atual() in ('admin', 'gerente')) with check (public.papel_atual() in ('admin', 'gerente'));
create policy gerente_insere on public.produtos for insert to authenticated
  with check (public.papel_atual() in ('admin', 'gerente'));
create policy gerente_altera on public.produtos for update to authenticated
  using (public.papel_atual() in ('admin', 'gerente')) with check (public.papel_atual() in ('admin', 'gerente'));
create policy ativo_insere on public.clientes for insert to authenticated
  with check (public.papel_atual() is not null);
create policy ativo_altera on public.clientes for update to authenticated
  using (public.papel_atual() is not null) with check (public.papel_atual() is not null);
create policy admin_altera on public.configuracoes for update to authenticated
  using (public.papel_atual() = 'admin') with check (public.papel_atual() = 'admin');

-- Funções SECURITY DEFINER rodam como dono das tabelas (sem FORCE RLS), por isso
-- conseguem gravar onde o usuário comum não tem política de escrita.

-- ---------------------------------------------------------------------------
-- Privilégios: nada para anon; leitura para authenticated; escrita só onde há política.
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
grant select on all tables in schema public to authenticated;
grant insert, update on public.categorias, public.fornecedores, public.clientes to authenticated;
grant update (valor) on public.configuracoes to authenticated;
-- produtos: o saldo de estoque (coluna estoque) só muda por movimentos.
grant insert (nome, categoria_id, marca, codigo_barras, custo_centavos, preco_centavos, estoque_minimo,
              fornecedor_id, ativo) on public.produtos to authenticated;
grant update (nome, categoria_id, marca, codigo_barras, custo_centavos, preco_centavos, estoque_minimo,
              fornecedor_id, ativo) on public.produtos to authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.papel_atual(),
  public.movimentar_estoque(bigint, text, integer, text, bigint, bigint),
  public.abrir_caixa(bigint, text),
  public.resumo_caixa(bigint),
  public.movimentar_caixa(text, bigint, text),
  public.fechar_caixa(bigint, jsonb, text),
  public.salvar_pedido(bigint, jsonb, bigint, bigint, text),
  public.finalizar_venda(bigint, jsonb, uuid),
  public.cancelar_venda(bigint, text),
  public.registrar_devolucao(bigint, jsonb, text, text),
  public.rel_vendas_periodo(date, date),
  public.rel_produtos_mais_vendidos(date, date, integer),
  public.rel_formas_pagamento(date, date),
  public.rel_estoque_baixo(),
  public.rel_movimentos_caixa(date, date),
  public.rel_fechamentos(date, date)
to authenticated;

-- Funções criadas no futuro não ficam públicas por padrão.
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Realtime (atualização ao vivo entre computadores), quando disponível.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.produtos, public.caixas, public.vendas;
  end if;
end $$;

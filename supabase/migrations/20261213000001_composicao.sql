-- =============================================================================
-- Composição: packs, combos e doses baixam o estoque das garrafas e latas
--
-- - Um produto composto não tem estoque próprio: a venda baixa os itens dele.
-- - Uma garrafa pode render N doses. O saldo é estoque (garrafas fechadas) +
--   doses_abertas (o que sobrou na garrafa aberta). Vender uma dose abre a garrafa
--   sozinho quando precisa; cancelar devolve as doses.
-- - A composição usada é gravada em cada venda: mudar a receita depois não altera o
--   que volta ao estoque num cancelamento ou devolução.
-- - Venda, cancelamento e devolução (online e offline) não mudam: todas já passam por
--   _aplicar_movimento_estoque, que agora distribui entre os itens.
-- =============================================================================

alter table public.produtos
  add column doses_por_unidade integer check (doses_por_unidade between 2 and 500),
  add column doses_abertas integer not null default 0,
  add constraint produtos_doses_abertas_ck
    check (doses_abertas >= 0 and doses_abertas < coalesce(doses_por_unidade, 1));

create table public.produto_componentes (
  produto_id    bigint not null references public.produtos (id),
  componente_id bigint not null references public.produtos (id),
  quantidade    integer not null check (quantidade between 1 and 999),
  em_doses      boolean not null default false,
  primary key (produto_id, componente_id),
  check (produto_id <> componente_id)
);
create index produto_componentes_componente_idx on public.produto_componentes (componente_id);
alter table public.produto_componentes enable row level security;
create policy leitura_usuarios_ativos on public.produto_componentes for select to authenticated
  using (public.papel_atual() is not null);
revoke all on public.produto_componentes from anon, authenticated;
grant select on public.produto_componentes to authenticated; -- escrita só por salvar_composicao

create table public.venda_composicao (
  venda_id      bigint not null references public.vendas (id),
  produto_id    bigint not null references public.produtos (id),
  componente_id bigint not null references public.produtos (id),
  quantidade    integer not null check (quantidade > 0),
  em_doses      boolean not null,
  primary key (venda_id, produto_id, componente_id)
);
create trigger venda_composicao_imutavel before update or delete on public.venda_composicao
  for each row execute function public.tg_imutavel();
alter table public.venda_composicao enable row level security;
revoke all on public.venda_composicao from anon, authenticated;

alter table public.movimentos_estoque
  add column doses integer not null default 0,
  add column doses_abertas_resultante integer not null default 0,
  drop constraint movimentos_estoque_quantidade_check,
  add constraint movimentos_estoque_quantidade_check check (quantidade <> 0 or doses <> 0);

-- ---------------------------------------------------------------------------
-- Movimento de um produto físico, em unidades ou em doses. Devolve o saldo em unidades
-- (negativo só quando permitido: venda offline já aconteceu).
-- ---------------------------------------------------------------------------
create function public._mover_estoque_fisico(
  p_produto_id bigint, p_tipo text, p_delta integer, p_em_doses boolean, p_usuario uuid,
  p_motivo text, p_custo bigint, p_fornecedor_id bigint, p_venda_id bigint, p_devolucao_id bigint,
  p_permitir_negativo boolean
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_p       public.produtos;
  v_total   integer;
  v_estoque integer;
  v_abertas integer;
begin
  select * into v_p from public.produtos where id = p_produto_id for update;
  if v_p.id is null then
    raise exception 'Produto % não encontrado.', p_produto_id using errcode = 'P0002';
  end if;
  if p_em_doses and v_p.doses_por_unidade is null then
    raise exception 'Informe quantas doses rende "%".', v_p.nome using errcode = 'P0001';
  end if;

  if p_em_doses then
    v_total := v_p.estoque * v_p.doses_por_unidade + v_p.doses_abertas + p_delta;
    if v_total < 0 and not p_permitir_negativo then
      raise exception 'Estoque insuficiente de "%": disponíveis % dose(s), solicitadas %.',
        v_p.nome, v_total - p_delta, -p_delta using errcode = 'P0001';
    end if;
    v_estoque := floor(v_total::numeric / v_p.doses_por_unidade)::integer;
    v_abertas := v_total - v_estoque * v_p.doses_por_unidade;
  else
    v_estoque := v_p.estoque + p_delta;
    v_abertas := v_p.doses_abertas;
    if v_estoque < 0 and not p_permitir_negativo then
      raise exception 'Estoque insuficiente de "%": disponível %, solicitado %.', v_p.nome, v_p.estoque, -p_delta
        using errcode = 'P0001';
    end if;
  end if;

  update public.produtos set estoque = v_estoque, doses_abertas = v_abertas where id = v_p.id;
  insert into public.movimentos_estoque
    (produto_id, tipo, quantidade, estoque_anterior, estoque_resultante, custo_unitario_centavos,
     fornecedor_id, venda_id, devolucao_id, motivo, usuario_id, doses, doses_abertas_resultante)
  values
    (v_p.id, p_tipo, v_estoque - v_p.estoque, v_p.estoque, v_estoque, p_custo,
     p_fornecedor_id, p_venda_id, p_devolucao_id, nullif(trim(p_motivo), ''), p_usuario,
     case when p_em_doses then p_delta else 0 end, v_abertas);
  return v_estoque;
end $$;

create or replace function public._aplicar_movimento_estoque(
  p_produto_id bigint, p_tipo text, p_delta integer, p_usuario uuid,
  p_motivo text default null, p_custo bigint default null, p_fornecedor_id bigint default null,
  p_venda_id bigint default null, p_devolucao_id bigint default null,
  p_permitir_negativo boolean default false
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_saldo integer;
  v_menor integer;
  v_gravada boolean;
  r record;
begin
  if p_venda_id is null then
    if exists (select 1 from public.produto_componentes where produto_id = p_produto_id) then
      raise exception 'O estoque deste produto vem dos itens que o compõem. Movimente o estoque deles.'
        using errcode = 'P0001';
    end if;
    return public._mover_estoque_fisico(p_produto_id, p_tipo, p_delta, false, p_usuario, p_motivo, p_custo,
      p_fornecedor_id, null, p_devolucao_id, p_permitir_negativo);
  end if;

  -- Um combo trava vários produtos; um movimento de venda por vez evita deadlock entre balcões.
  perform pg_advisory_xact_lock(hashtextextended('estoque_vendas', 0));
  if p_tipo = 'venda' then
    insert into public.venda_composicao (venda_id, produto_id, componente_id, quantidade, em_doses)
    select p_venda_id, produto_id, componente_id, quantidade, em_doses
      from public.produto_componentes where produto_id = p_produto_id;
  end if;
  v_gravada := exists (select 1 from public.venda_composicao where venda_id = p_venda_id and produto_id = p_produto_id);

  for r in
    select c.componente_id, c.quantidade, c.em_doses from public.venda_composicao c
     where c.venda_id = p_venda_id and c.produto_id = p_produto_id
    union all
    -- vendido antes de ter composição: voltam os itens da composição atual
    select c.componente_id, c.quantidade, c.em_doses from public.produto_componentes c
     where not v_gravada and c.produto_id = p_produto_id
    order by 1
  loop
    v_saldo := public._mover_estoque_fisico(r.componente_id, p_tipo, p_delta * r.quantidade, r.em_doses, p_usuario,
      p_motivo, p_custo, p_fornecedor_id, p_venda_id, p_devolucao_id, p_permitir_negativo);
    v_menor := least(v_menor, v_saldo);
  end loop;
  if v_menor is not null then
    return v_menor;
  end if;
  return public._mover_estoque_fisico(p_produto_id, p_tipo, p_delta, false, p_usuario, p_motivo, p_custo,
    p_fornecedor_id, p_venda_id, p_devolucao_id, p_permitir_negativo);
end $$;

-- ---------------------------------------------------------------------------
-- Cadastro da composição (gerente/admin)
-- p_componentes: [{"componente_id": 1, "quantidade": 2, "em_doses": false}]; [] = produto comum
-- p_doses_por_unidade: quantas doses a garrafa rende; null = não é vendida em doses
-- ---------------------------------------------------------------------------
create function public.salvar_composicao(
  p_produto_id bigint, p_componentes jsonb, p_doses_por_unidade integer default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_p    public.produtos;
  v_c    public.produtos;
  v_it   jsonb;
  v_qtd  integer;
  v_doses boolean;
begin
  perform public.exigir_papel('admin', 'gerente');
  if p_componentes is null or jsonb_typeof(p_componentes) <> 'array' or jsonb_array_length(p_componentes) > 30 then
    raise exception 'Composição inválida.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('estoque_vendas', 0));
  select * into v_p from public.produtos where id = p_produto_id for update;
  if v_p.id is null then
    raise exception 'Produto não encontrado.' using errcode = 'P0002';
  end if;
  if p_doses_por_unidade is not null and p_doses_por_unidade not between 2 and 500 then
    raise exception 'A garrafa deve render de 2 a 500 doses.' using errcode = '22023';
  end if;

  if jsonb_array_length(p_componentes) > 0 then
    if p_doses_por_unidade is not null then
      raise exception 'Um produto composto não pode render doses.' using errcode = '22023';
    end if;
    if exists (select 1 from public.produto_componentes where componente_id = p_produto_id) then
      raise exception '"%" já faz parte de outro produto e não pode ser composto.', v_p.nome using errcode = 'P0001';
    end if;
    if v_p.estoque <> 0 or v_p.doses_abertas <> 0 then
      raise exception 'Zere o estoque de "%" antes: ele passará a usar o estoque dos itens.', v_p.nome using errcode = 'P0001';
    end if;
  end if;
  if p_doses_por_unidade is null
     and (v_p.doses_abertas <> 0 or exists (select 1 from public.produto_componentes where componente_id = p_produto_id and em_doses)) then
    raise exception '"%" é usado em doses; não dá para retirar o rendimento.', v_p.nome using errcode = 'P0001';
  end if;

  delete from public.produto_componentes where produto_id = p_produto_id;
  for v_it in select * from jsonb_array_elements(p_componentes) loop
    begin
      v_qtd := (v_it ->> 'quantidade')::integer;
      v_doses := coalesce((v_it ->> 'em_doses')::boolean, false);
      select * into v_c from public.produtos where id = (v_it ->> 'componente_id')::bigint;
    exception when others then
      raise exception 'Item da composição inválido.' using errcode = '22023';
    end;
    if v_c.id is null or v_c.id = p_produto_id then
      raise exception 'Item da composição inválido.' using errcode = '22023';
    end if;
    if v_qtd is null or v_qtd not between 1 and 999 then
      raise exception 'Quantidade inválida de "%".', v_c.nome using errcode = '22023';
    end if;
    if exists (select 1 from public.produto_componentes where produto_id = v_c.id) then
      raise exception '"%" também é composto. Use as garrafas e latas.', v_c.nome using errcode = 'P0001';
    end if;
    if v_doses and v_c.doses_por_unidade is null then
      raise exception 'Informe antes quantas doses rende "%".', v_c.nome using errcode = 'P0001';
    end if;
    if exists (select 1 from public.produto_componentes where produto_id = p_produto_id and componente_id = v_c.id) then
      raise exception '"%" está repetido na composição.', v_c.nome using errcode = '22023';
    end if;
    insert into public.produto_componentes (produto_id, componente_id, quantidade, em_doses)
    values (p_produto_id, v_c.id, v_qtd, v_doses);
  end loop;

  -- também avisa os outros computadores (Realtime de produtos)
  update public.produtos
     set doses_por_unidade = p_doses_por_unidade,
         doses_abertas = least(doses_abertas, coalesce(p_doses_por_unidade, 1) - 1)
   where id = p_produto_id;
  perform public.registrar_auditoria('composicao_alterada', 'produtos', p_produto_id::text,
    jsonb_build_object('componentes', p_componentes, 'doses_por_unidade', p_doses_por_unidade));
end $$;

-- ---------------------------------------------------------------------------
-- Correção da garrafa aberta (dose mais cheia, quebra, sobra): informa quantas doses restam nela
-- ---------------------------------------------------------------------------
create function public.ajustar_garrafa_aberta(p_produto_id bigint, p_doses_abertas integer, p_motivo text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_usuario uuid := public.exigir_papel('admin', 'gerente');
  v_p       public.produtos;
begin
  if length(trim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'Informe o motivo da correção.' using errcode = '22023';
  end if;
  select * into v_p from public.produtos where id = p_produto_id for update;
  if v_p.id is null then
    raise exception 'Produto não encontrado.' using errcode = 'P0002';
  end if;
  if v_p.doses_por_unidade is null then
    raise exception '"%" não é vendido em doses.', v_p.nome using errcode = 'P0001';
  end if;
  if p_doses_abertas is null or p_doses_abertas < 0 or p_doses_abertas >= v_p.doses_por_unidade then
    raise exception 'A garrafa aberta pode ter de 0 a % doses.', v_p.doses_por_unidade - 1 using errcode = '22023';
  end if;
  if p_doses_abertas = v_p.doses_abertas then
    raise exception 'O movimento não altera o estoque.' using errcode = '22023';
  end if;
  perform public._mover_estoque_fisico(p_produto_id, 'ajuste', p_doses_abertas - v_p.doses_abertas, true, v_usuario,
    p_motivo, null, null, null, null, true);
  perform public.registrar_auditoria('garrafa_aberta_ajustada', 'produtos', p_produto_id::text,
    jsonb_build_object('antes', v_p.doses_abertas, 'depois', p_doses_abertas, 'motivo', p_motivo));
end $$;

-- ---------------------------------------------------------------------------
-- Custo do composto = soma do custo dos itens (a dose custa uma fração da garrafa)
-- ---------------------------------------------------------------------------
create or replace function public.tg_item_custo() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select coalesce(
    (select round(sum(p.custo_centavos::numeric * c.quantidade
                      / case when c.em_doses then p.doses_por_unidade else 1 end))::bigint
       from public.produto_componentes c join public.produtos p on p.id = c.componente_id
      where c.produto_id = new.produto_id),
    (select custo_centavos from public.produtos where id = new.produto_id))
    into new.custo_unitario_centavos;
  return new;
end $$;

-- Estoque baixo: o composto não tem estoque próprio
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
     and not exists (select 1 from public.produto_componentes k where k.produto_id = p.id)
   order by (p.estoque_minimo - p.estoque) desc, p.nome;
end $$;

revoke execute on function
  public._mover_estoque_fisico(bigint, text, integer, boolean, uuid, text, bigint, bigint, bigint, bigint, boolean),
  public._aplicar_movimento_estoque(bigint, text, integer, uuid, text, bigint, bigint, bigint, bigint, boolean)
from public, anon, authenticated;
revoke execute on function public.salvar_composicao(bigint, jsonb, integer),
  public.ajustar_garrafa_aberta(bigint, integer, text) from public, anon;
grant execute on function public.salvar_composicao(bigint, jsonb, integer),
  public.ajustar_garrafa_aberta(bigint, integer, text) to authenticated;

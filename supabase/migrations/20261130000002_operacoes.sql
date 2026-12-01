-- =============================================================================
-- Adega Caixa — operações de negócio (RPC)
-- Todas as funções são SECURITY DEFINER, validam o papel do usuário e rodam
-- numa única transação: ou tudo é gravado, ou nada é.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Estoque
-- ---------------------------------------------------------------------------
-- Uso interno: aplica um movimento e devolve o novo saldo.
create or replace function public._aplicar_movimento_estoque(
  p_produto_id bigint, p_tipo text, p_delta integer, p_usuario uuid,
  p_motivo text default null, p_custo bigint default null, p_fornecedor_id bigint default null,
  p_venda_id bigint default null, p_devolucao_id bigint default null
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_atual integer;
  v_nome  text;
begin
  select estoque, nome into v_atual, v_nome from public.produtos where id = p_produto_id for update;
  if not found then
    raise exception 'Produto % não encontrado.', p_produto_id using errcode = 'P0002';
  end if;
  if v_atual + p_delta < 0 then
    raise exception 'Estoque insuficiente de "%": disponível %, solicitado %.', v_nome, v_atual, -p_delta
      using errcode = 'P0001';
  end if;
  update public.produtos set estoque = v_atual + p_delta where id = p_produto_id;
  insert into public.movimentos_estoque
    (produto_id, tipo, quantidade, estoque_anterior, estoque_resultante, custo_unitario_centavos,
     fornecedor_id, venda_id, devolucao_id, motivo, usuario_id)
  values
    (p_produto_id, p_tipo, p_delta, v_atual, v_atual + p_delta, p_custo,
     p_fornecedor_id, p_venda_id, p_devolucao_id, nullif(trim(p_motivo), ''), p_usuario);
  return v_atual + p_delta;
end $$;

-- Entrada (compra), perda ou ajuste para a quantidade contada.
--   entrada: p_quantidade > 0 unidades recebidas (custo e fornecedor opcionais)
--   perda:   p_quantidade > 0 unidades perdidas (motivo obrigatório)
--   ajuste:  p_quantidade >= 0 é o NOVO saldo contado (motivo obrigatório)
create or replace function public.movimentar_estoque(
  p_produto_id bigint, p_tipo text, p_quantidade integer,
  p_motivo text default null, p_custo_unitario_centavos bigint default null,
  p_fornecedor_id bigint default null
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_usuario uuid := public.exigir_papel('admin', 'gerente');
  v_atual   integer;
  v_delta   integer;
  v_saldo   integer;
begin
  if p_quantidade is null or p_quantidade < 0 then
    raise exception 'Quantidade inválida.' using errcode = '22023';
  end if;
  if p_tipo in ('perda', 'ajuste') and length(trim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'Informe o motivo da %.', case p_tipo when 'perda' then 'perda' else 'correção' end
      using errcode = '22023';
  end if;
  if p_custo_unitario_centavos is not null and p_custo_unitario_centavos < 0 then
    raise exception 'Custo inválido.' using errcode = '22023';
  end if;

  select estoque into v_atual from public.produtos where id = p_produto_id for update;
  if not found then
    raise exception 'Produto não encontrado.' using errcode = 'P0002';
  end if;

  v_delta := case p_tipo
    when 'entrada' then p_quantidade
    when 'perda'   then -p_quantidade
    when 'ajuste'  then p_quantidade - v_atual
    else null end;
  if v_delta is null then
    raise exception 'Tipo de movimento inválido: %.', p_tipo using errcode = '22023';
  end if;
  if v_delta = 0 then
    raise exception 'O movimento não altera o estoque.' using errcode = '22023';
  end if;

  v_saldo := public._aplicar_movimento_estoque(
    p_produto_id, p_tipo, v_delta, v_usuario, p_motivo,
    case when p_tipo = 'entrada' then p_custo_unitario_centavos end,
    case when p_tipo = 'entrada' then p_fornecedor_id end);

  if p_tipo = 'entrada' and p_custo_unitario_centavos is not null then
    update public.produtos set custo_centavos = p_custo_unitario_centavos where id = p_produto_id;
  end if;

  perform public.registrar_auditoria('estoque_' || p_tipo, 'produtos', p_produto_id::text,
    jsonb_build_object('quantidade', v_delta, 'saldo', v_saldo, 'motivo', p_motivo));
  return v_saldo;
end $$;

-- ---------------------------------------------------------------------------
-- Caixa
-- ---------------------------------------------------------------------------
create or replace function public.abrir_caixa(p_valor_inicial_centavos bigint, p_observacao text default null)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_usuario uuid := public.exigir_papel('admin', 'gerente', 'operador');
  v_id bigint;
begin
  if p_valor_inicial_centavos is null or p_valor_inicial_centavos < 0 then
    raise exception 'Valor inicial inválido.' using errcode = '22023';
  end if;
  if exists (select 1 from public.caixas where status = 'aberto') then
    raise exception 'Já existe um caixa aberto.' using errcode = 'P0001';
  end if;
  insert into public.caixas (valor_inicial_centavos, aberto_por, observacao_abertura)
  values (p_valor_inicial_centavos, v_usuario, nullif(trim(p_observacao), ''))
  returning id into v_id;
  perform public.registrar_auditoria('caixa_abertura', 'caixas', v_id::text,
    jsonb_build_object('valor_inicial_centavos', p_valor_inicial_centavos));
  return v_id;
end $$;

-- Valores esperados por forma de pagamento (uso interno e na tela de caixa).
create or replace function public._esperado_caixa(p_caixa_id bigint)
returns table (forma text, esperado_centavos bigint)
language sql stable security definer set search_path = '' as $$
  with formas(forma) as (values ('dinheiro'), ('debito'), ('credito'), ('pix')),
  pag as (
    select p.forma, sum(p.valor_centavos) as v
      from public.venda_pagamentos p join public.vendas v on v.id = p.venda_id
     where v.caixa_id = p_caixa_id and v.status = 'finalizada'
     group by p.forma
  ),
  troco as (
    select coalesce(sum(troco_centavos), 0) as v from public.vendas
     where caixa_id = p_caixa_id and status = 'finalizada'
  ),
  mov as (
    select coalesce(sum(case tipo when 'suprimento' then valor_centavos else -valor_centavos end), 0) as v
      from public.caixa_movimentos where caixa_id = p_caixa_id
  ),
  dev as (
    select forma_reembolso as forma, sum(valor_centavos) as v
      from public.devolucoes where caixa_id = p_caixa_id group by forma_reembolso
  )
  select f.forma,
         (coalesce(pag.v, 0) - coalesce(dev.v, 0)
          + case when f.forma = 'dinheiro'
                 then (select valor_inicial_centavos from public.caixas where id = p_caixa_id)
                      - (select v from troco) + (select v from mov)
                 else 0 end)::bigint
    from formas f
    left join pag on pag.forma = f.forma
    left join dev on dev.forma = f.forma
$$;

create or replace function public.resumo_caixa(p_caixa_id bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_caixa public.caixas;
  v_res   jsonb;
begin
  perform public.exigir_papel('admin', 'gerente', 'operador');
  if p_caixa_id is null then
    select * into v_caixa from public.caixas where status = 'aberto';
  else
    select * into v_caixa from public.caixas where id = p_caixa_id;
  end if;
  if v_caixa.id is null then
    return null;
  end if;

  select jsonb_build_object(
    'caixa', to_jsonb(v_caixa)
      || jsonb_build_object(
        'aberto_por_nome', (select nome from public.perfis where id = v_caixa.aberto_por),
        'fechado_por_nome', (select nome from public.perfis where id = v_caixa.fechado_por)),
    'esperado', (select coalesce(jsonb_object_agg(forma, esperado_centavos), '{}'::jsonb)
                   from public._esperado_caixa(v_caixa.id)),
    'vendas', (select jsonb_build_object(
                 'quantidade', count(*) filter (where status = 'finalizada'),
                 'canceladas', count(*) filter (where status = 'cancelada'),
                 'total_centavos', coalesce(sum(total_centavos) filter (where status = 'finalizada'), 0),
                 'troco_centavos', coalesce(sum(troco_centavos) filter (where status = 'finalizada'), 0))
                 from public.vendas where caixa_id = v_caixa.id),
    'pagamentos', (select coalesce(jsonb_object_agg(forma, total), '{}'::jsonb) from (
                     select p.forma, sum(p.valor_centavos) as total
                       from public.venda_pagamentos p join public.vendas v on v.id = p.venda_id
                      where v.caixa_id = v_caixa.id and v.status = 'finalizada'
                      group by p.forma) x),
    'devolucoes', (select coalesce(jsonb_object_agg(forma_reembolso, total), '{}'::jsonb) from (
                     select forma_reembolso, sum(valor_centavos) as total
                       from public.devolucoes where caixa_id = v_caixa.id group by forma_reembolso) x),
    'movimentos', (select coalesce(jsonb_agg(jsonb_build_object(
                       'id', m.id, 'tipo', m.tipo, 'valor_centavos', m.valor_centavos,
                       'motivo', m.motivo, 'criado_em', m.criado_em, 'usuario', pf.nome)
                       order by m.criado_em), '[]'::jsonb)
                     from public.caixa_movimentos m join public.perfis pf on pf.id = m.usuario_id
                    where m.caixa_id = v_caixa.id),
    'conferencia', (select coalesce(jsonb_agg(to_jsonb(c) order by c.forma), '[]'::jsonb)
                      from public.caixa_conferencias c where c.caixa_id = v_caixa.id)
  ) into v_res;
  return v_res;
end $$;

create or replace function public.movimentar_caixa(p_tipo text, p_valor_centavos bigint, p_motivo text)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_usuario uuid := public.exigir_papel('admin', 'gerente', 'operador');
  v_caixa   bigint;
  v_dinheiro bigint;
  v_id      bigint;
begin
  if p_tipo not in ('suprimento', 'sangria') then
    raise exception 'Tipo inválido.' using errcode = '22023';
  end if;
  if p_valor_centavos is null or p_valor_centavos <= 0 then
    raise exception 'Valor deve ser maior que zero.' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'Informe o motivo.' using errcode = '22023';
  end if;
  select id into v_caixa from public.caixas where status = 'aberto' for update;
  if v_caixa is null then
    raise exception 'Nenhum caixa aberto.' using errcode = 'P0001';
  end if;
  if p_tipo = 'sangria' then
    select esperado_centavos into v_dinheiro from public._esperado_caixa(v_caixa) where forma = 'dinheiro';
    if p_valor_centavos > v_dinheiro then
      raise exception 'Sangria maior que o dinheiro esperado em caixa.' using errcode = 'P0001';
    end if;
  end if;
  insert into public.caixa_movimentos (caixa_id, tipo, valor_centavos, motivo, usuario_id)
  values (v_caixa, p_tipo, p_valor_centavos, trim(p_motivo), v_usuario)
  returning id into v_id;
  perform public.registrar_auditoria('caixa_' || p_tipo, 'caixas', v_caixa::text,
    jsonb_build_object('valor_centavos', p_valor_centavos, 'motivo', p_motivo));
  return v_id;
end $$;

-- p_contados: {"dinheiro": 12345, "debito": 0, "credito": 0, "pix": 0} (centavos)
create or replace function public.fechar_caixa(p_caixa_id bigint, p_contados jsonb, p_observacao text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_usuario uuid := public.exigir_papel('admin', 'gerente', 'operador');
  v_status  text;
  r record;
  v_contado bigint;
begin
  select status into v_status from public.caixas where id = p_caixa_id for update;
  if v_status is null then
    raise exception 'Caixa não encontrado.' using errcode = 'P0002';
  end if;
  if v_status <> 'aberto' then
    raise exception 'Este caixa já está fechado.' using errcode = 'P0001';
  end if;
  if p_contados is null or jsonb_typeof(p_contados) <> 'object' then
    raise exception 'Informe os valores contados.' using errcode = '22023';
  end if;

  for r in select * from public._esperado_caixa(p_caixa_id) loop
    begin
      v_contado := coalesce((p_contados ->> r.forma)::bigint, 0);
    exception when others then
      raise exception 'Valor contado inválido para %.', r.forma using errcode = '22023';
    end;
    if v_contado < 0 then
      raise exception 'Valor contado negativo para %.', r.forma using errcode = '22023';
    end if;
    insert into public.caixa_conferencias (caixa_id, forma, esperado_centavos, contado_centavos)
    values (p_caixa_id, r.forma, r.esperado_centavos, v_contado);
  end loop;

  update public.caixas
     set status = 'fechado', fechado_por = v_usuario, fechado_em = now(),
         observacao_fechamento = nullif(trim(p_observacao), '')
   where id = p_caixa_id;

  perform public.registrar_auditoria('caixa_fechamento', 'caixas', p_caixa_id::text,
    jsonb_build_object('contados', p_contados));
  return public.resumo_caixa(p_caixa_id);
end $$;

-- ---------------------------------------------------------------------------
-- Vendas
-- ---------------------------------------------------------------------------
-- Cria ou edita um pedido em aberto. Preços vêm SEMPRE do cadastro (servidor).
-- p_itens: [{"produto_id": 1, "quantidade": 2, "desconto_centavos": 0}, ...]
create or replace function public.salvar_pedido(
  p_venda_id bigint, p_itens jsonb, p_desconto_centavos bigint default 0,
  p_cliente_id bigint default null, p_observacao text default null
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_usuario  uuid := public.exigir_papel('admin', 'gerente', 'operador');
  v_papel    text := public.papel_atual();
  v_id       bigint := p_venda_id;
  v_status   text;
  v_item     jsonb;
  v_prod     public.produtos;
  v_qtd      integer;
  v_desc_it  bigint;
  v_subtotal bigint := 0;
  v_desc_tot bigint;
  v_max_pct  numeric;
begin
  if p_itens is null or jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then
    raise exception 'O pedido precisa de pelo menos um item.' using errcode = '22023';
  end if;
  if coalesce(p_desconto_centavos, 0) < 0 then
    raise exception 'Desconto inválido.' using errcode = '22023';
  end if;
  if p_cliente_id is not null and not exists (select 1 from public.clientes where id = p_cliente_id) then
    raise exception 'Cliente não encontrado.' using errcode = 'P0002';
  end if;

  if v_id is null then
    insert into public.vendas (criado_por, cliente_id, observacao)
    values (v_usuario, p_cliente_id, nullif(trim(p_observacao), ''))
    returning id into v_id;
  else
    select status into v_status from public.vendas where id = v_id for update;
    if v_status is null then
      raise exception 'Pedido não encontrado.' using errcode = 'P0002';
    end if;
    if v_status <> 'aberta' then
      raise exception 'Somente pedidos em aberto podem ser editados.' using errcode = 'P0001';
    end if;
    delete from public.venda_itens where venda_id = v_id;
    update public.vendas set cliente_id = p_cliente_id, observacao = nullif(trim(p_observacao), '')
     where id = v_id;
  end if;

  for v_item in select * from jsonb_array_elements(p_itens) loop
    begin
      v_qtd := (v_item ->> 'quantidade')::integer;
      v_desc_it := coalesce((v_item ->> 'desconto_centavos')::bigint, 0);
    exception when others then
      raise exception 'Item inválido no pedido.' using errcode = '22023';
    end;
    select * into v_prod from public.produtos where id = (v_item ->> 'produto_id')::bigint;
    if v_prod.id is null then
      raise exception 'Produto não encontrado.' using errcode = 'P0002';
    end if;
    if not v_prod.ativo then
      raise exception 'O produto "%" está inativo.', v_prod.nome using errcode = 'P0001';
    end if;
    if v_qtd is null or v_qtd <= 0 then
      raise exception 'Quantidade inválida para "%".', v_prod.nome using errcode = '22023';
    end if;
    if v_desc_it < 0 or v_desc_it > v_qtd * v_prod.preco_centavos then
      raise exception 'Desconto inválido para "%".', v_prod.nome using errcode = '22023';
    end if;
    insert into public.venda_itens
      (venda_id, produto_id, descricao, quantidade, preco_unitario_centavos, desconto_centavos, total_centavos)
    values
      (v_id, v_prod.id, v_prod.nome, v_qtd, v_prod.preco_centavos, v_desc_it,
       v_qtd * v_prod.preco_centavos - v_desc_it);
    v_subtotal := v_subtotal + v_qtd * v_prod.preco_centavos - v_desc_it;
  end loop;

  v_desc_tot := coalesce(p_desconto_centavos, 0);
  if v_desc_tot > v_subtotal then
    raise exception 'Desconto maior que o valor do pedido.' using errcode = '22023';
  end if;

  if v_papel = 'operador' then
    select (valor #>> '{}')::numeric into v_max_pct from public.configuracoes
     where chave = 'desconto_maximo_operador_pct';
    if v_max_pct is not null
       and (v_desc_tot + coalesce((select sum(desconto_centavos) from public.venda_itens where venda_id = v_id), 0))
           > (v_subtotal + coalesce((select sum(desconto_centavos) from public.venda_itens where venda_id = v_id), 0))
             * v_max_pct / 100 then
      raise exception 'Desconto acima de % %% exige um gerente.', v_max_pct using errcode = '42501';
    end if;
  end if;

  update public.vendas
     set subtotal_centavos = v_subtotal, desconto_centavos = v_desc_tot,
         total_centavos = v_subtotal - v_desc_tot
   where id = v_id;

  perform public.registrar_auditoria(
    case when p_venda_id is null then 'pedido_criado' else 'pedido_editado' end,
    'vendas', v_id::text,
    jsonb_build_object('itens', p_itens, 'desconto_centavos', v_desc_tot, 'total_centavos', v_subtotal - v_desc_tot));
  return v_id;
end $$;

-- Finaliza: confere pagamentos, baixa estoque, vincula ao caixa aberto.
-- p_pagamentos: [{"forma": "dinheiro", "valor_centavos": 5000}, ...]
-- p_chave: UUID gerado pelo app; repetir a chamada (ex.: queda de rede) não duplica a venda.
create or replace function public.finalizar_venda(p_venda_id bigint, p_pagamentos jsonb, p_chave uuid)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_usuario  uuid := public.exigir_papel('admin', 'gerente', 'operador');
  v_venda    public.vendas;
  v_caixa    bigint;
  v_pag      jsonb;
  v_forma    text;
  v_valor    bigint;
  v_soma     bigint := 0;
  v_dinheiro bigint := 0;
  v_troco    bigint;
  r record;
begin
  if p_chave is null then
    raise exception 'Chave da operação ausente.' using errcode = '22023';
  end if;
  select * into v_venda from public.vendas where chave_idempotencia = p_chave;
  if v_venda.id is not null then
    return v_venda.id; -- já processada
  end if;

  select * into v_venda from public.vendas where id = p_venda_id for update;
  if v_venda.id is null then
    raise exception 'Pedido não encontrado.' using errcode = 'P0002';
  end if;
  if v_venda.status <> 'aberta' then
    raise exception 'Este pedido já foi %.', v_venda.status using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.venda_itens where venda_id = v_venda.id) then
    raise exception 'O pedido não tem itens.' using errcode = 'P0001';
  end if;

  select id into v_caixa from public.caixas where status = 'aberto' for share;
  if v_caixa is null then
    raise exception 'Abra o caixa antes de vender.' using errcode = 'P0001';
  end if;

  if p_pagamentos is null or jsonb_typeof(p_pagamentos) <> 'array' or jsonb_array_length(p_pagamentos) = 0 then
    if v_venda.total_centavos > 0 then
      raise exception 'Informe a forma de pagamento.' using errcode = '22023';
    end if;
    p_pagamentos := '[]'::jsonb;
  end if;

  for v_pag in select * from jsonb_array_elements(p_pagamentos) loop
    v_forma := v_pag ->> 'forma';
    begin
      v_valor := (v_pag ->> 'valor_centavos')::bigint;
    exception when others then
      raise exception 'Valor de pagamento inválido.' using errcode = '22023';
    end;
    if v_forma not in ('dinheiro', 'debito', 'credito', 'pix') then
      raise exception 'Forma de pagamento inválida: %.', v_forma using errcode = '22023';
    end if;
    if v_valor is null or v_valor <= 0 then
      raise exception 'Valor de pagamento inválido.' using errcode = '22023';
    end if;
    v_soma := v_soma + v_valor;
    if v_forma = 'dinheiro' then v_dinheiro := v_dinheiro + v_valor; end if;
  end loop;

  if v_soma < v_venda.total_centavos then
    raise exception 'Pagamento insuficiente: faltam %.',
      to_char((v_venda.total_centavos - v_soma) / 100.0, 'FM999G999G990D00') using errcode = 'P0001';
  end if;
  v_troco := v_soma - v_venda.total_centavos;
  if v_troco > v_dinheiro then
    raise exception 'Troco só é possível em dinheiro: pagamentos em cartão/Pix excedem o total.'
      using errcode = 'P0001';
  end if;

  -- Baixa de estoque em ordem de produto (evita deadlock entre balcões).
  for r in select produto_id, sum(quantidade)::integer as qtd from public.venda_itens
            where venda_id = v_venda.id group by produto_id order by produto_id loop
    perform public._aplicar_movimento_estoque(r.produto_id, 'venda', -r.qtd, v_usuario,
      'Venda #' || v_venda.id, null, null, v_venda.id, null);
  end loop;

  for v_pag in select * from jsonb_array_elements(p_pagamentos) loop
    insert into public.venda_pagamentos (venda_id, forma, valor_centavos)
    values (v_venda.id, v_pag ->> 'forma', (v_pag ->> 'valor_centavos')::bigint);
  end loop;

  update public.vendas
     set status = 'finalizada', caixa_id = v_caixa, troco_centavos = v_troco,
         chave_idempotencia = p_chave, finalizada_por = v_usuario, finalizada_em = now()
   where id = v_venda.id;

  perform public.registrar_auditoria('venda_finalizada', 'vendas', v_venda.id::text,
    jsonb_build_object('total_centavos', v_venda.total_centavos, 'pagamentos', p_pagamentos,
                       'troco_centavos', v_troco, 'caixa_id', v_caixa));
  return v_venda.id;
end $$;

-- Cancela pedido em aberto (qualquer papel) ou venda finalizada (gerente/admin,
-- somente enquanto o caixa da venda estiver aberto; depois disso use devolução).
create or replace function public.cancelar_venda(p_venda_id bigint, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_usuario uuid := public.exigir_papel('admin', 'gerente', 'operador');
  v_venda public.vendas;
  r record;
begin
  if length(trim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'Informe o motivo do cancelamento.' using errcode = '22023';
  end if;
  select * into v_venda from public.vendas where id = p_venda_id for update;
  if v_venda.id is null then
    raise exception 'Venda não encontrada.' using errcode = 'P0002';
  end if;
  if v_venda.status = 'cancelada' then
    raise exception 'Esta venda já está cancelada.' using errcode = 'P0001';
  end if;

  if v_venda.status = 'finalizada' then
    perform public.exigir_papel('admin', 'gerente');
    if (select status from public.caixas where id = v_venda.caixa_id) <> 'aberto' then
      raise exception 'O caixa desta venda já foi fechado. Registre uma devolução.' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.devolucoes where venda_id = v_venda.id) then
      raise exception 'Venda com devolução registrada não pode ser cancelada.' using errcode = 'P0001';
    end if;
    for r in select produto_id, sum(quantidade)::integer as qtd from public.venda_itens
              where venda_id = v_venda.id group by produto_id order by produto_id loop
      perform public._aplicar_movimento_estoque(r.produto_id, 'cancelamento_venda', r.qtd, v_usuario,
        'Cancelamento da venda #' || v_venda.id, null, null, v_venda.id, null);
    end loop;
  end if;

  update public.vendas
     set status = 'cancelada', cancelada_por = v_usuario, cancelada_em = now(),
         motivo_cancelamento = trim(p_motivo)
   where id = v_venda.id;

  perform public.registrar_auditoria('venda_cancelada', 'vendas', v_venda.id::text,
    jsonb_build_object('status_anterior', v_venda.status, 'motivo', p_motivo,
                       'total_centavos', v_venda.total_centavos));
end $$;


-- Devolução parcial/total de venda finalizada; o reembolso sai do caixa aberto.
-- p_itens: [{"venda_item_id": 1, "quantidade": 1, "retorna_estoque": true}]
-- Valor de cada item = proporcional ao total do item, aplicando o desconto geral da venda.
create or replace function public.registrar_devolucao(
  p_venda_id bigint, p_itens jsonb, p_forma_reembolso text, p_motivo text
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_usuario uuid := public.exigir_papel('admin', 'gerente');
  v_venda   public.vendas;
  v_caixa   bigint;
  v_dev     bigint;
  v_it      jsonb;
  v_item    public.venda_itens;
  v_qtd     integer;
  v_total   bigint := 0;
  v_ja_dev  bigint;
  v_linhas  jsonb := '[]'::jsonb;
  v_l       jsonb;
begin
  if length(trim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'Informe o motivo da devolução.' using errcode = '22023';
  end if;
  if p_forma_reembolso is null or p_forma_reembolso not in ('dinheiro', 'debito', 'credito', 'pix') then
    raise exception 'Forma de reembolso inválida.' using errcode = '22023';
  end if;
  if p_itens is null or jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then
    raise exception 'Selecione os itens devolvidos.' using errcode = '22023';
  end if;

  select * into v_venda from public.vendas where id = p_venda_id for update;
  if v_venda.id is null or v_venda.status <> 'finalizada' then
    raise exception 'Só é possível devolver itens de venda finalizada.' using errcode = 'P0001';
  end if;
  select id into v_caixa from public.caixas where status = 'aberto' for share;
  if v_caixa is null then
    raise exception 'Abra o caixa para registrar o reembolso.' using errcode = 'P0001';
  end if;

  -- 1ª passada: valida e calcula (nada é gravado)
  for v_it in select * from jsonb_array_elements(p_itens) loop
    select * into v_item from public.venda_itens
     where id = (v_it ->> 'venda_item_id')::bigint and venda_id = v_venda.id for update;
    if v_item.id is null then
      raise exception 'Item não pertence a esta venda.' using errcode = 'P0002';
    end if;
    begin
      v_qtd := (v_it ->> 'quantidade')::integer;
    exception when others then
      raise exception 'Quantidade inválida.' using errcode = '22023';
    end;
    if v_qtd is null or v_qtd <= 0 or v_qtd > v_item.quantidade - v_item.quantidade_devolvida then
      raise exception 'Quantidade a devolver inválida para "%".', v_item.descricao using errcode = '22023';
    end if;
    if v_linhas @> jsonb_build_array(jsonb_build_object('venda_item_id', v_item.id)) then
      raise exception 'Item repetido na devolução.' using errcode = '22023';
    end if;
    v_l := jsonb_build_object(
      'venda_item_id', v_item.id,
      'produto_id', v_item.produto_id,
      'quantidade', v_qtd,
      'retorna_estoque', coalesce((v_it ->> 'retorna_estoque')::boolean, true),
      'valor_centavos', round(v_item.total_centavos::numeric * v_qtd / v_item.quantidade
                        * case when v_venda.subtotal_centavos = 0 then 0
                               else v_venda.total_centavos::numeric / v_venda.subtotal_centavos end)::bigint);
    v_linhas := v_linhas || jsonb_build_array(v_l);
    v_total := v_total + (v_l ->> 'valor_centavos')::bigint;
  end loop;

  select coalesce(sum(valor_centavos), 0) into v_ja_dev from public.devolucoes where venda_id = v_venda.id;
  v_total := least(v_total, greatest(v_venda.total_centavos - v_ja_dev, 0));

  if p_forma_reembolso = 'dinheiro'
     and v_total > (select esperado_centavos from public._esperado_caixa(v_caixa) where forma = 'dinheiro') then
    raise exception 'Não há dinheiro suficiente no caixa para este reembolso.' using errcode = 'P0001';
  end if;

  -- 2ª passada: grava
  insert into public.devolucoes (venda_id, caixa_id, valor_centavos, forma_reembolso, motivo, usuario_id)
  values (v_venda.id, v_caixa, v_total, p_forma_reembolso, trim(p_motivo), v_usuario)
  returning id into v_dev;

  for v_l in select * from jsonb_array_elements(v_linhas) loop
    update public.venda_itens
       set quantidade_devolvida = quantidade_devolvida + (v_l ->> 'quantidade')::integer
     where id = (v_l ->> 'venda_item_id')::bigint;
    insert into public.devolucao_itens (devolucao_id, venda_item_id, produto_id, quantidade, valor_centavos, retorna_estoque)
    values (v_dev, (v_l ->> 'venda_item_id')::bigint, (v_l ->> 'produto_id')::bigint,
            (v_l ->> 'quantidade')::integer, (v_l ->> 'valor_centavos')::bigint,
            (v_l ->> 'retorna_estoque')::boolean);
    if (v_l ->> 'retorna_estoque')::boolean then
      perform public._aplicar_movimento_estoque((v_l ->> 'produto_id')::bigint, 'devolucao',
        (v_l ->> 'quantidade')::integer, v_usuario,
        'Devolução #' || v_dev || ' da venda #' || v_venda.id, null, null, v_venda.id, v_dev);
    end if;
  end loop;

  perform public.registrar_auditoria('devolucao', 'vendas', v_venda.id::text,
    jsonb_build_object('devolucao_id', v_dev, 'valor_centavos', v_total, 'forma', p_forma_reembolso,
                       'itens', p_itens, 'motivo', p_motivo));
  return v_dev;
end $$;

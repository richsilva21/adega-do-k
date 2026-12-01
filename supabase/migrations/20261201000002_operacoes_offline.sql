-- =============================================================================
-- Operações feitas sem internet (vendas, suprimentos e sangrias)
--
-- Uma venda offline já aconteceu de verdade (o cliente levou e pagou). Por isso,
-- ao sincronizar, ela é ACEITA mesmo com conflitos e as divergências ficam
-- registradas para o gerente conferir (vendas.divergencias, auditoria e o
-- relatório rel_operacoes_offline). Só é recusada se os dados forem inválidos.
-- Todas as operações são idempotentes pela chave gerada no computador.
-- =============================================================================

-- Estoque pode ficar negativo SOMENTE por venda offline; as demais operações
-- continuam bloqueadas por _aplicar_movimento_estoque.
alter table public.produtos drop constraint if exists produtos_estoque_check;

alter table public.vendas
  add column origem text not null default 'online' check (origem in ('online', 'offline')),
  add column sincronizada_em timestamptz,
  add column divergencias jsonb not null default '{}'::jsonb;

alter table public.caixa_movimentos
  add column origem text not null default 'online' check (origem in ('online', 'offline')),
  add column chave_idempotencia uuid unique,
  add column sincronizada_em timestamptz,
  add column divergencias jsonb not null default '{}'::jsonb;

create index vendas_origem_idx on public.vendas (origem) where origem = 'offline';

-- ---------------------------------------------------------------------------
-- Movimento de estoque com opção de permitir saldo negativo
-- ---------------------------------------------------------------------------
drop function public._aplicar_movimento_estoque(bigint, text, integer, uuid, text, bigint, bigint, bigint, bigint);

create function public._aplicar_movimento_estoque(
  p_produto_id bigint, p_tipo text, p_delta integer, p_usuario uuid,
  p_motivo text default null, p_custo bigint default null, p_fornecedor_id bigint default null,
  p_venda_id bigint default null, p_devolucao_id bigint default null,
  p_permitir_negativo boolean default false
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
  -- só saídas são barradas; entradas sempre podem ocorrer (inclusive sobre saldo negativo)
  if p_delta < 0 and v_atual + p_delta < 0 and not p_permitir_negativo then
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

revoke execute on function public._aplicar_movimento_estoque(bigint, text, integer, uuid, text, bigint, bigint, bigint, bigint, boolean)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Suprimento/sangria online passa a aceitar a chave de idempotência: se a rede
-- cair depois de gravar e o app registrar a mesma operação offline, não duplica.
-- ---------------------------------------------------------------------------
drop function public.movimentar_caixa(text, bigint, text);

create function public.movimentar_caixa(p_tipo text, p_valor_centavos bigint, p_motivo text, p_chave uuid default null)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_usuario  uuid := public.exigir_papel('admin', 'gerente', 'operador');
  v_caixa    bigint;
  v_dinheiro bigint;
  v_id       bigint;
begin
  if p_chave is not null then
    select id into v_id from public.caixa_movimentos where chave_idempotencia = p_chave;
    if v_id is not null then
      return v_id;
    end if;
  end if;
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
  insert into public.caixa_movimentos (caixa_id, tipo, valor_centavos, motivo, usuario_id, chave_idempotencia)
  values (v_caixa, p_tipo, p_valor_centavos, trim(p_motivo), v_usuario, p_chave)
  returning id into v_id;
  perform public.registrar_auditoria('caixa_' || p_tipo, 'caixas', v_caixa::text,
    jsonb_build_object('valor_centavos', p_valor_centavos, 'motivo', p_motivo));
  return v_id;
end $$;

revoke execute on function public.movimentar_caixa(text, bigint, text, uuid) from public, anon;
grant execute on function public.movimentar_caixa(text, bigint, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Quem é o operador da operação offline
-- ---------------------------------------------------------------------------
-- O operador que fez a operação pode enviá-la; gerente/admin podem enviar a de
-- outra pessoa (ex.: o operador não voltou a logar naquele computador).
create or replace function public._operador_offline(p_operador_id uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_chamador uuid := public.exigir_papel('admin', 'gerente', 'operador');
  v_operador uuid := coalesce(p_operador_id, v_chamador);
begin
  if v_operador <> v_chamador then
    if public.papel_atual() not in ('admin', 'gerente') then
      raise exception 'Somente gerente ou administrador pode enviar operações de outro usuário.' using errcode = '42501';
    end if;
    if not exists (select 1 from public.perfis where id = v_operador) then
      raise exception 'Usuário da operação offline não encontrado.' using errcode = 'P0002';
    end if;
  end if;
  return v_operador;
end $$;

revoke execute on function public._operador_offline(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Venda offline
-- p_itens: [{"produto_id": 1, "quantidade": 2, "preco_unitario_centavos": 4990, "desconto_centavos": 0}]
-- p_pagamentos: [{"forma": "dinheiro", "valor_centavos": 10000}]
-- Devolve {"venda_id": N, "repetida": bool, "divergencias": {...}}
-- ---------------------------------------------------------------------------
create or replace function public.registrar_venda_offline(
  p_chave uuid, p_caixa_id bigint, p_itens jsonb, p_pagamentos jsonb,
  p_desconto_centavos bigint default 0, p_cliente_id bigint default null,
  p_observacao text default null, p_realizada_em timestamptz default null,
  p_operador_id uuid default null, p_pedido_id bigint default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_operador  uuid := public._operador_offline(p_operador_id);
  v_existente public.vendas;
  v_caixa     public.caixas;
  v_quando    timestamptz := coalesce(p_realizada_em, now());
  v_div       jsonb := '{}'::jsonb;
  v_precos    jsonb := '[]'::jsonb;
  v_negativos jsonb := '[]'::jsonb;
  v_cliente   bigint := p_cliente_id;
  v_id        bigint;
  v_item      jsonb;
  v_prod      public.produtos;
  v_qtd       integer;
  v_preco     bigint;
  v_desc_it   bigint;
  v_subtotal  bigint := 0;
  v_desc      bigint := coalesce(p_desconto_centavos, 0);
  v_pag       jsonb;
  v_forma     text;
  v_valor     bigint;
  v_soma      bigint := 0;
  v_dinheiro  bigint := 0;
  v_troco     bigint;
  v_max_pct   numeric;
  v_saldo     integer;
  r record;
begin
  if p_chave is null then
    raise exception 'Chave da operação ausente.' using errcode = '22023';
  end if;
  -- idempotência: inclui o caso em que a venda foi finalizada online e só a resposta se perdeu
  select * into v_existente from public.vendas where chave_idempotencia = p_chave;
  if v_existente.id is not null then
    return jsonb_build_object('venda_id', v_existente.id, 'repetida', true, 'divergencias', v_existente.divergencias);
  end if;

  select * into v_caixa from public.caixas where id = p_caixa_id;
  if v_caixa.id is null then
    raise exception 'Caixa da venda offline não encontrado.' using errcode = 'P0002';
  end if;
  if v_caixa.status = 'fechado' then
    v_div := v_div || jsonb_build_object('caixa_ja_fechado', true);
  end if;
  if v_quando > now() + interval '10 minutes' or v_quando < v_caixa.aberto_em - interval '10 minutes' then
    v_div := v_div || jsonb_build_object('horario_informado', p_realizada_em);
    v_quando := now();
  end if;

  if p_itens is null or jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then
    raise exception 'A venda offline não tem itens.' using errcode = '22023';
  end if;
  if p_pagamentos is null or jsonb_typeof(p_pagamentos) <> 'array' then
    raise exception 'Pagamentos inválidos.' using errcode = '22023';
  end if;
  if v_desc < 0 then
    raise exception 'Desconto inválido.' using errcode = '22023';
  end if;
  if v_cliente is not null and not exists (select 1 from public.clientes where id = v_cliente) then
    v_div := v_div || jsonb_build_object('cliente_nao_encontrado', v_cliente);
    v_cliente := null;
  end if;

  insert into public.vendas (criado_por, criado_em, cliente_id, observacao, origem)
  values (v_operador, v_quando, v_cliente, nullif(trim(p_observacao), ''), 'offline')
  returning id into v_id;

  for v_item in select * from jsonb_array_elements(p_itens) loop
    begin
      v_qtd := (v_item ->> 'quantidade')::integer;
      v_preco := (v_item ->> 'preco_unitario_centavos')::bigint;
      v_desc_it := coalesce((v_item ->> 'desconto_centavos')::bigint, 0);
    exception when others then
      raise exception 'Item inválido na venda offline.' using errcode = '22023';
    end;
    select * into v_prod from public.produtos where id = (v_item ->> 'produto_id')::bigint;
    if v_prod.id is null then
      raise exception 'Produto % da venda offline não encontrado.', v_item ->> 'produto_id' using errcode = 'P0002';
    end if;
    if v_qtd is null or v_qtd <= 0 or v_preco is null or v_preco < 0
       or v_desc_it < 0 or v_desc_it > v_qtd * v_preco then
      raise exception 'Quantidade, preço ou desconto inválido para "%".', v_prod.nome using errcode = '22023';
    end if;
    if v_preco <> v_prod.preco_centavos then
      v_precos := v_precos || jsonb_build_array(jsonb_build_object(
        'produto_id', v_prod.id, 'nome', v_prod.nome, 'cobrado', v_preco, 'cadastro', v_prod.preco_centavos));
    end if;
    insert into public.venda_itens
      (venda_id, produto_id, descricao, quantidade, preco_unitario_centavos, desconto_centavos, total_centavos)
    values (v_id, v_prod.id, v_prod.nome, v_qtd, v_preco, v_desc_it, v_qtd * v_preco - v_desc_it);
    v_subtotal := v_subtotal + v_qtd * v_preco - v_desc_it;
  end loop;

  if v_desc > v_subtotal then
    raise exception 'Desconto maior que o valor da venda.' using errcode = '22023';
  end if;

  if (select papel from public.perfis where id = v_operador) = 'operador' then
    select (valor #>> '{}')::numeric into v_max_pct from public.configuracoes
     where chave = 'desconto_maximo_operador_pct';
    if v_max_pct is not null
       and (v_desc + coalesce((select sum(desconto_centavos) from public.venda_itens where venda_id = v_id), 0))
           > (v_subtotal + coalesce((select sum(desconto_centavos) from public.venda_itens where venda_id = v_id), 0))
             * v_max_pct / 100 then
      v_div := v_div || jsonb_build_object('desconto_acima_limite', true);
    end if;
  end if;

  for v_pag in select * from jsonb_array_elements(p_pagamentos) loop
    v_forma := v_pag ->> 'forma';
    begin
      v_valor := (v_pag ->> 'valor_centavos')::bigint;
    exception when others then
      raise exception 'Valor de pagamento inválido.' using errcode = '22023';
    end;
    if v_forma is null or v_forma not in ('dinheiro', 'debito', 'credito', 'pix') or v_valor is null or v_valor <= 0 then
      raise exception 'Pagamento inválido na venda offline.' using errcode = '22023';
    end if;
    v_soma := v_soma + v_valor;
    if v_forma = 'dinheiro' then v_dinheiro := v_dinheiro + v_valor; end if;
  end loop;
  if v_soma < v_subtotal - v_desc then
    raise exception 'Pagamento menor que o total da venda offline.' using errcode = '22023';
  end if;
  v_troco := v_soma - (v_subtotal - v_desc);
  if v_troco > v_dinheiro then
    raise exception 'Troco maior que o pago em dinheiro.' using errcode = '22023';
  end if;

  for r in select produto_id, sum(quantidade)::integer as qtd from public.venda_itens
            where venda_id = v_id group by produto_id order by produto_id loop
    v_saldo := public._aplicar_movimento_estoque(r.produto_id, 'venda', -r.qtd, v_operador,
      'Venda offline #' || v_id, null, null, v_id, null, true);
    if v_saldo < 0 then
      v_negativos := v_negativos || jsonb_build_array(jsonb_build_object(
        'produto_id', r.produto_id, 'nome', (select nome from public.produtos where id = r.produto_id), 'saldo', v_saldo));
    end if;
  end loop;

  for v_pag in select * from jsonb_array_elements(p_pagamentos) loop
    insert into public.venda_pagamentos (venda_id, forma, valor_centavos, criado_em)
    values (v_id, v_pag ->> 'forma', (v_pag ->> 'valor_centavos')::bigint, v_quando);
  end loop;

  if jsonb_array_length(v_precos) > 0 then v_div := v_div || jsonb_build_object('precos_diferentes', v_precos); end if;
  if jsonb_array_length(v_negativos) > 0 then v_div := v_div || jsonb_build_object('estoque_negativo', v_negativos); end if;

  update public.vendas
     set status = 'finalizada', caixa_id = v_caixa.id,
         subtotal_centavos = v_subtotal, desconto_centavos = v_desc, total_centavos = v_subtotal - v_desc,
         troco_centavos = v_troco, chave_idempotencia = p_chave,
         finalizada_por = v_operador, finalizada_em = v_quando,
         sincronizada_em = now(), divergencias = v_div
   where id = v_id;

  -- pedido que estava em aberto no servidor e foi concluído offline
  if p_pedido_id is not null then
    update public.vendas
       set status = 'cancelada', cancelada_por = auth.uid(), cancelada_em = now(),
           motivo_cancelamento = 'Concluído sem internet como venda #' || v_id
     where id = p_pedido_id and status = 'aberta';
  end if;

  perform public.registrar_auditoria('venda_offline_sincronizada', 'vendas', v_id::text,
    jsonb_build_object('operador', v_operador, 'realizada_em', v_quando, 'total_centavos', v_subtotal - v_desc,
                       'pagamentos', p_pagamentos, 'divergencias', v_div, 'chave', p_chave));

  return jsonb_build_object('venda_id', v_id, 'repetida', false, 'divergencias', v_div);
end $$;

-- ---------------------------------------------------------------------------
-- Suprimento / sangria offline
-- ---------------------------------------------------------------------------
create or replace function public.registrar_movimento_caixa_offline(
  p_chave uuid, p_caixa_id bigint, p_tipo text, p_valor_centavos bigint, p_motivo text,
  p_realizado_em timestamptz default null, p_operador_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_operador uuid := public._operador_offline(p_operador_id);
  v_existente public.caixa_movimentos;
  v_caixa public.caixas;
  v_quando timestamptz := coalesce(p_realizado_em, now());
  v_div jsonb := '{}'::jsonb;
  v_dinheiro bigint;
  v_id bigint;
begin
  if p_chave is null then
    raise exception 'Chave da operação ausente.' using errcode = '22023';
  end if;
  select * into v_existente from public.caixa_movimentos where chave_idempotencia = p_chave;
  if v_existente.id is not null then
    return jsonb_build_object('movimento_id', v_existente.id, 'repetida', true, 'divergencias', v_existente.divergencias);
  end if;
  if p_tipo not in ('suprimento', 'sangria') then
    raise exception 'Tipo inválido.' using errcode = '22023';
  end if;
  if p_valor_centavos is null or p_valor_centavos <= 0 then
    raise exception 'Valor deve ser maior que zero.' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'Informe o motivo.' using errcode = '22023';
  end if;
  select * into v_caixa from public.caixas where id = p_caixa_id;
  if v_caixa.id is null then
    raise exception 'Caixa da operação offline não encontrado.' using errcode = 'P0002';
  end if;
  if v_caixa.status = 'fechado' then
    v_div := v_div || jsonb_build_object('caixa_ja_fechado', true);
  end if;
  if v_quando > now() + interval '10 minutes' or v_quando < v_caixa.aberto_em - interval '10 minutes' then
    v_div := v_div || jsonb_build_object('horario_informado', p_realizado_em);
    v_quando := now();
  end if;
  if p_tipo = 'sangria' then
    select esperado_centavos into v_dinheiro from public._esperado_caixa(v_caixa.id) where forma = 'dinheiro';
    if p_valor_centavos > v_dinheiro then
      v_div := v_div || jsonb_build_object('sangria_acima_do_esperado', v_dinheiro);
    end if;
  end if;

  insert into public.caixa_movimentos
    (caixa_id, tipo, valor_centavos, motivo, usuario_id, criado_em, origem, chave_idempotencia, sincronizada_em, divergencias)
  values
    (v_caixa.id, p_tipo, p_valor_centavos, trim(p_motivo), v_operador, v_quando, 'offline', p_chave, now(), v_div)
  returning id into v_id;

  perform public.registrar_auditoria('caixa_' || p_tipo || '_offline', 'caixas', v_caixa.id::text,
    jsonb_build_object('operador', v_operador, 'valor_centavos', p_valor_centavos, 'motivo', p_motivo,
                       'realizado_em', v_quando, 'divergencias', v_div, 'chave', p_chave));
  return jsonb_build_object('movimento_id', v_id, 'repetida', false, 'divergencias', v_div);
end $$;

-- ---------------------------------------------------------------------------
-- Descarte de operação offline com erro (gerente/admin) — fica na auditoria
-- ---------------------------------------------------------------------------
create or replace function public.registrar_descarte_offline(p_chave uuid, p_tipo text, p_dados jsonb, p_motivo text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.exigir_papel('admin', 'gerente');
  if length(trim(coalesce(p_motivo, ''))) < 3 then
    raise exception 'Informe o motivo do descarte.' using errcode = '22023';
  end if;
  perform public.registrar_auditoria('operacao_offline_descartada', p_tipo, p_chave::text,
    jsonb_build_object('motivo', p_motivo, 'dados', p_dados));
end $$;

-- ---------------------------------------------------------------------------
-- Relatório de operações offline
-- ---------------------------------------------------------------------------
create or replace function public.rel_operacoes_offline(p_de date, p_ate date)
returns table (tipo text, registro_id bigint, realizada_em timestamptz, sincronizada_em timestamptz,
               usuario text, valor_centavos bigint, com_divergencia boolean, divergencias jsonb)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform public.exigir_papel('admin', 'gerente');
  return query
  select * from (
    select 'venda'::text, v.id, v.finalizada_em, v.sincronizada_em, pf.nome, v.total_centavos,
           v.divergencias <> '{}'::jsonb, v.divergencias
      from public.vendas v join public.perfis pf on pf.id = v.finalizada_por
     where v.origem = 'offline'
    union all
    select m.tipo, m.id, m.criado_em, m.sincronizada_em, pf.nome, m.valor_centavos,
           m.divergencias <> '{}'::jsonb, m.divergencias
      from public.caixa_movimentos m join public.perfis pf on pf.id = m.usuario_id
     where m.origem = 'offline'
  ) x (tipo, registro_id, realizada_em, sincronizada_em, usuario, valor_centavos, com_divergencia, divergencias)
  where (x.realizada_em at time zone 'America/Sao_Paulo')::date between p_de and p_ate
  order by x.com_divergencia desc, x.realizada_em desc;
end $$;

revoke execute on function
  public.registrar_venda_offline(uuid, bigint, jsonb, jsonb, bigint, bigint, text, timestamptz, uuid, bigint),
  public.registrar_movimento_caixa_offline(uuid, bigint, text, bigint, text, timestamptz, uuid),
  public.registrar_descarte_offline(uuid, text, jsonb, text),
  public.rel_operacoes_offline(date, date)
from public, anon;

grant execute on function
  public.registrar_venda_offline(uuid, bigint, jsonb, jsonb, bigint, bigint, text, timestamptz, uuid, bigint),
  public.registrar_movimento_caixa_offline(uuid, bigint, text, bigint, text, timestamptz, uuid),
  public.registrar_descarte_offline(uuid, text, jsonb, text),
  public.rel_operacoes_offline(date, date)
to authenticated;

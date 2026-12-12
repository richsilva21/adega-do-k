-- =============================================================================
-- Abrir/fechar caixa, cancelar, devolver e cadastrar SEM INTERNET
--
-- - Cada operação tem uma chave gerada no computador. operacoes_offline guarda o
--   resultado por chave: reenviar devolve o mesmo resultado, nunca repete o efeito.
-- - O que o servidor não pode aplicar como foi feito vira divergência (relatório do
--   gerente) ou recusa (a operação fica no computador para conferência).
-- - Permissão: vale o perfil de quem FEZ a operação, não só o de quem a enviou.
-- - Com internet, o programa usa as MESMAS funções com p_online = true: valem as regras
--   estritas e o horário do servidor, e a chave impede que uma operação cuja resposta se
--   perdeu (internet caiu no meio) seja repetida pela fila.
-- - As regras online não mudam: as funções antigas passam a chamar o mesmo núcleo.
-- =============================================================================

create table public.operacoes_offline (
  chave           uuid primary key,
  tipo            text not null check (tipo in ('abertura_caixa', 'fechamento_caixa', 'cancelamento', 'devolucao', 'cadastro')),
  usuario_id      uuid not null references public.perfis (id),
  enviado_por     uuid not null references public.perfis (id),
  origem          text not null default 'offline' check (origem in ('online', 'offline')),
  realizada_em    timestamptz not null,
  sincronizada_em timestamptz not null default now(),
  registro_id     bigint,
  valor_centavos  bigint,
  resultado       jsonb not null,
  divergencias    jsonb not null default '{}'::jsonb
);
create index operacoes_offline_realizada_idx on public.operacoes_offline (realizada_em);
create trigger operacoes_offline_imutavel before update or delete on public.operacoes_offline
  for each row execute function public.tg_imutavel();
alter table public.operacoes_offline enable row level security;
-- só as funções do banco leem e gravam aqui; o gerente vê pelo relatório
revoke all on public.operacoes_offline from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Apoio
-- ---------------------------------------------------------------------------
-- Resultado já gravado desta chave (null = ainda não processada). Trava a chave até o
-- fim da transação para dois envios simultâneos não aplicarem a operação duas vezes.
create function public._offline_repetida(p_chave uuid, p_tipo text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v public.operacoes_offline;
begin
  if p_chave is null then
    raise exception 'Chave da operação ausente.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_chave::text, 0));
  select * into v from public.operacoes_offline where chave = p_chave;
  if v.chave is null then
    return null;
  end if;
  if v.tipo <> p_tipo then
    raise exception 'Chave já usada em outra operação.' using errcode = '22023';
  end if;
  return v.resultado || jsonb_build_object('repetida', true, 'divergencias', v.divergencias);
end $$;

create function public._offline_gravar(
  p_chave uuid, p_tipo text, p_operador uuid, p_quando timestamptz,
  p_registro bigint, p_valor bigint, p_resultado jsonb, p_div jsonb, p_online boolean
) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.operacoes_offline
    (chave, tipo, origem, usuario_id, enviado_por, realizada_em, registro_id, valor_centavos, resultado, divergencias)
  values (p_chave, p_tipo, case when p_online then 'online' else 'offline' end, p_operador, auth.uid(), p_quando, p_registro, p_valor, p_resultado, p_div);
  -- online, o próprio registro já é auditado
  if not p_online then
    perform public.registrar_auditoria('offline_' || p_tipo, 'operacoes_offline', p_chave::text,
      jsonb_build_object('operador', p_operador, 'realizada_em', p_quando, 'registro_id', p_registro,
                         'resultado', p_resultado, 'divergencias', p_div));
  end if;
  return p_resultado || jsonb_build_object('repetida', false, 'divergencias', p_div);
end $$;

-- Horário do computador: aceito se plausível; senão vale o horário do envio.
create function public._quando_offline(p_quando timestamptz) returns timestamptz
language sql stable set search_path = '' as $$
  select case when p_quando is null or p_quando > now() + interval '10 minutes' or p_quando < now() - interval '60 days'
              then now() else p_quando end
$$;

create function public._div_horario(p_quando timestamptz) returns jsonb
language sql stable set search_path = '' as $$
  select case when p_quando is not null and public._quando_offline(p_quando) <> p_quando
              then jsonb_build_object('horario_informado', p_quando) else '{}'::jsonb end
$$;

create function public._eh_gestor(p_usuario uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.perfis where id = p_usuario and papel in ('admin', 'gerente'))
$$;

-- ---------------------------------------------------------------------------
-- Núcleos compartilhados entre o uso online e o offline
-- ---------------------------------------------------------------------------
create function public._fechar_caixa(
  p_caixa_id bigint, p_contados jsonb, p_observacao text, p_usuario uuid, p_quando timestamptz
) returns void
language plpgsql security definer set search_path = '' as $$
declare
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
     set status = 'fechado', fechado_por = p_usuario, fechado_em = greatest(p_quando, aberto_em),
         observacao_fechamento = nullif(trim(p_observacao), '')
   where id = p_caixa_id;

  perform public.registrar_auditoria('caixa_fechamento', 'caixas', p_caixa_id::text,
    jsonb_build_object('contados', p_contados));
end $$;

create or replace function public.fechar_caixa(p_caixa_id bigint, p_contados jsonb, p_observacao text default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform public._fechar_caixa(p_caixa_id, p_contados, p_observacao,
    public.exigir_papel('admin', 'gerente', 'operador'), now());
  return public.resumo_caixa(p_caixa_id);
end $$;

create function public._cancelar_venda(
  p_venda_id bigint, p_motivo text, p_usuario uuid, p_gestor boolean, p_quando timestamptz
) returns void
language plpgsql security definer set search_path = '' as $$
declare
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
    if not p_gestor then
      raise exception 'Permissão insuficiente para esta operação.' using errcode = '42501';
    end if;
    if (select status from public.caixas where id = v_venda.caixa_id) <> 'aberto' then
      raise exception 'O caixa desta venda já foi fechado. Registre uma devolução.' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.devolucoes where venda_id = v_venda.id) then
      raise exception 'Venda com devolução registrada não pode ser cancelada.' using errcode = 'P0001';
    end if;
    for r in select produto_id, sum(quantidade)::integer as qtd from public.venda_itens
              where venda_id = v_venda.id group by produto_id order by produto_id loop
      perform public._aplicar_movimento_estoque(r.produto_id, 'cancelamento_venda', r.qtd, p_usuario,
        'Cancelamento da venda #' || v_venda.id, null, null, v_venda.id, null);
    end loop;
  end if;

  update public.vendas
     set status = 'cancelada', cancelada_por = p_usuario, cancelada_em = greatest(p_quando, coalesce(finalizada_em, criado_em)),
         motivo_cancelamento = trim(p_motivo)
   where id = v_venda.id;

  perform public.registrar_auditoria('venda_cancelada', 'vendas', v_venda.id::text,
    jsonb_build_object('status_anterior', v_venda.status, 'motivo', p_motivo,
                       'total_centavos', v_venda.total_centavos));
end $$;

create or replace function public.cancelar_venda(p_venda_id bigint, p_motivo text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_usuario uuid := public.exigir_papel('admin', 'gerente', 'operador');
begin
  perform public._cancelar_venda(p_venda_id, p_motivo, v_usuario, public._eh_gestor(v_usuario), now());
end $$;

create function public._registrar_devolucao(
  p_venda_id bigint, p_itens jsonb, p_forma_reembolso text, p_motivo text,
  p_usuario uuid, p_quando timestamptz, p_caixa_id bigint, p_exigir_dinheiro boolean
) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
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
  select id into v_caixa from public.caixas where status = 'aberto' and (p_caixa_id is null or id = p_caixa_id) for share;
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

  if p_exigir_dinheiro and p_forma_reembolso = 'dinheiro'
     and v_total > (select esperado_centavos from public._esperado_caixa(v_caixa) where forma = 'dinheiro') then
    raise exception 'Não há dinheiro suficiente no caixa para este reembolso.' using errcode = 'P0001';
  end if;

  -- 2ª passada: grava
  insert into public.devolucoes (venda_id, caixa_id, valor_centavos, forma_reembolso, motivo, usuario_id, criado_em)
  values (v_venda.id, v_caixa, v_total, p_forma_reembolso, trim(p_motivo), p_usuario, p_quando)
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
        (v_l ->> 'quantidade')::integer, p_usuario,
        'Devolução #' || v_dev || ' da venda #' || v_venda.id, null, null, v_venda.id, v_dev);
    end if;
  end loop;

  perform public.registrar_auditoria('devolucao', 'vendas', v_venda.id::text,
    jsonb_build_object('devolucao_id', v_dev, 'valor_centavos', v_total, 'forma', p_forma_reembolso,
                       'itens', p_itens, 'motivo', p_motivo));
  return v_dev;
end $$;

create or replace function public.registrar_devolucao(
  p_venda_id bigint, p_itens jsonb, p_forma_reembolso text, p_motivo text
) returns bigint
language plpgsql security definer set search_path = '' as $$
begin
  return public._registrar_devolucao(p_venda_id, p_itens, p_forma_reembolso, p_motivo,
    public.exigir_papel('admin', 'gerente'), now(), null, true);
end $$;

-- ---------------------------------------------------------------------------
-- Abertura de caixa offline
-- Se outro computador já abriu o caixa da loja, as operações deste entram nele: só
-- pode haver um aberto. O valor inicial contado aqui fica registrado para conferência.
-- ---------------------------------------------------------------------------
create function public.registrar_abertura_caixa_offline(
  p_chave uuid, p_valor_inicial_centavos bigint, p_observacao text default null,
  p_realizada_em timestamptz default null, p_operador_id uuid default null, p_online boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_operador uuid := public._operador_offline(p_operador_id);
  v_rep      jsonb := public._offline_repetida(p_chave, 'abertura_caixa');
  v_quando   timestamptz := case when p_online then now() else public._quando_offline(p_realizada_em) end;
  v_div      jsonb := case when p_online then '{}'::jsonb else public._div_horario(p_realizada_em) end;
  v_aberto   public.caixas;
  v_id       bigint;
begin
  if v_rep is not null then return v_rep; end if;
  if p_valor_inicial_centavos is null or p_valor_inicial_centavos < 0 then
    raise exception 'Valor inicial inválido.' using errcode = '22023';
  end if;
  select * into v_aberto from public.caixas where status = 'aberto' for share;
  if v_aberto.id is not null and p_online then
    raise exception 'Já existe um caixa aberto.' using errcode = 'P0001';
  elsif v_aberto.id is not null then
    v_id := v_aberto.id;
    v_div := v_div || jsonb_build_object('caixa_ja_aberto', jsonb_build_object(
      'caixa_id', v_aberto.id, 'valor_inicial_registrado', v_aberto.valor_inicial_centavos,
      'valor_inicial_contado', p_valor_inicial_centavos));
  else
    insert into public.caixas (valor_inicial_centavos, aberto_por, aberto_em, observacao_abertura)
    values (p_valor_inicial_centavos, v_operador, v_quando, nullif(trim(p_observacao), ''))
    returning id into v_id;
    perform public.registrar_auditoria('caixa_abertura', 'caixas', v_id::text,
      jsonb_build_object('valor_inicial_centavos', p_valor_inicial_centavos));
  end if;
  return public._offline_gravar(p_chave, 'abertura_caixa', v_operador, v_quando, v_id, p_valor_inicial_centavos,
    jsonb_build_object('caixa_id', v_id), v_div, p_online);
end $$;

-- ---------------------------------------------------------------------------
-- Fechamento de caixa offline
-- O caixa é da loja toda. Se outro computador também o usou (abriu antes ou continuou
-- vendendo depois da contagem), a contagem não fecha a loja: fica registrada e o
-- gerente fecha o caixa com os valores somados.
-- ---------------------------------------------------------------------------
create function public.registrar_fechamento_caixa_offline(
  p_chave uuid, p_caixa_id bigint, p_contados jsonb, p_observacao text default null,
  p_realizada_em timestamptz default null, p_operador_id uuid default null, p_online boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_operador uuid := public._operador_offline(p_operador_id);
  v_rep      jsonb := public._offline_repetida(p_chave, 'fechamento_caixa');
  v_quando   timestamptz := case when p_online then now() else public._quando_offline(p_realizada_em) end;
  v_div      jsonb := case when p_online then '{}'::jsonb else public._div_horario(p_realizada_em) end;
  v_caixa    public.caixas;
  v_motivo   text;
  v_dif      bigint;
begin
  if v_rep is not null then return v_rep; end if;
  select * into v_caixa from public.caixas where id = p_caixa_id for update;
  if v_caixa.id is null then
    raise exception 'Caixa da operação offline não encontrado.' using errcode = 'P0002';
  end if;

  if p_online then
    v_motivo := null; -- _fechar_caixa aplica as regras normais
  elsif v_caixa.status = 'fechado' then
    v_motivo := 'caixa_ja_fechado';
  elsif exists (select 1 from public.operacoes_offline o
                 where o.tipo = 'abertura_caixa' and o.registro_id = v_caixa.id and o.divergencias ? 'caixa_ja_aberto') then
    v_motivo := 'caixa_usado_por_outro_computador';
  elsif exists (select 1 from public.vendas where caixa_id = v_caixa.id and finalizada_em > v_quando)
     or exists (select 1 from public.caixa_movimentos where caixa_id = v_caixa.id and criado_em > v_quando)
     or exists (select 1 from public.devolucoes where caixa_id = v_caixa.id and criado_em > v_quando) then
    v_motivo := 'movimento_depois_da_contagem';
  end if;

  if v_motivo is null then
    perform public._fechar_caixa(v_caixa.id, p_contados, p_observacao, v_operador, v_quando);
    select sum(diferenca_centavos) into v_dif from public.caixa_conferencias where caixa_id = v_caixa.id;
  else
    v_div := v_div || jsonb_build_object('fechamento_nao_aplicado', jsonb_build_object(
      'motivo', v_motivo, 'contados', p_contados, 'observacao', p_observacao));
  end if;
  return public._offline_gravar(p_chave, 'fechamento_caixa', v_operador, v_quando, v_caixa.id, v_dif,
    jsonb_build_object('caixa_id', v_caixa.id, 'aplicado', v_motivo is null), v_div, p_online);
end $$;

-- ---------------------------------------------------------------------------
-- Cancelamento offline (pedido em aberto: qualquer perfil; venda: gerente/admin)
-- ---------------------------------------------------------------------------
create function public.registrar_cancelamento_offline(
  p_chave uuid, p_venda_id bigint, p_motivo text,
  p_realizada_em timestamptz default null, p_operador_id uuid default null, p_online boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_operador uuid := public._operador_offline(p_operador_id);
  v_rep      jsonb := public._offline_repetida(p_chave, 'cancelamento');
  v_quando   timestamptz := case when p_online then now() else public._quando_offline(p_realizada_em) end;
  v_div      jsonb := case when p_online then '{}'::jsonb else public._div_horario(p_realizada_em) end;
  v_venda    public.vendas;
begin
  if v_rep is not null then return v_rep; end if;
  select * into v_venda from public.vendas where id = p_venda_id for update;
  if v_venda.id is null then
    raise exception 'Venda não encontrada.' using errcode = 'P0002';
  end if;
  if v_venda.status = 'cancelada' and not p_online then
    v_div := v_div || jsonb_build_object('venda_ja_cancelada', true);
  else
    perform public._cancelar_venda(p_venda_id, p_motivo, v_operador, public._eh_gestor(v_operador), v_quando);
  end if;
  return public._offline_gravar(p_chave, 'cancelamento', v_operador, v_quando, v_venda.id, v_venda.total_centavos,
    jsonb_build_object('venda_id', v_venda.id), v_div, p_online);
end $$;

-- ---------------------------------------------------------------------------
-- Devolução offline
-- p_itens: [{"venda_item_id": 1 | "indice": 0, "quantidade": 1, "retorna_estoque": true}]
--   indice = posição do item na venda (a venda offline ainda não tinha ids)
-- O reembolso já saiu da gaveta: falta de dinheiro no caixa vira divergência.
-- ---------------------------------------------------------------------------
create function public.registrar_devolucao_offline(
  p_chave uuid, p_venda_id bigint, p_caixa_id bigint, p_itens jsonb, p_forma_reembolso text, p_motivo text,
  p_valor_informado bigint default null, p_realizada_em timestamptz default null, p_operador_id uuid default null, p_online boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_operador uuid := public._operador_offline(p_operador_id);
  v_rep      jsonb := public._offline_repetida(p_chave, 'devolucao');
  v_quando   timestamptz := case when p_online then now() else public._quando_offline(p_realizada_em) end;
  v_div      jsonb := case when p_online then '{}'::jsonb else public._div_horario(p_realizada_em) end;
  v_itens    jsonb := '[]'::jsonb;
  v_it       jsonb;
  v_item_id  bigint;
  v_caixa    bigint;
  v_dinheiro bigint;
  v_dev      bigint;
  v_valor    bigint;
begin
  if v_rep is not null then return v_rep; end if;
  if not public._eh_gestor(v_operador) then
    raise exception 'Permissão insuficiente para esta operação.' using errcode = '42501';
  end if;
  if p_itens is null or jsonb_typeof(p_itens) <> 'array' then
    raise exception 'Selecione os itens devolvidos.' using errcode = '22023';
  end if;
  for v_it in select * from jsonb_array_elements(p_itens) loop
    v_item_id := (v_it ->> 'venda_item_id')::bigint;
    if v_item_id is null and (v_it ->> 'indice')::integer >= 0 then
      select id into v_item_id from public.venda_itens where venda_id = p_venda_id
       order by id offset (v_it ->> 'indice')::integer limit 1;
    end if;
    v_itens := v_itens || jsonb_build_array((v_it - 'indice') || jsonb_build_object('venda_item_id', v_item_id));
  end loop;

  select id into v_caixa from public.caixas where id = p_caixa_id and status = 'aberto';
  if v_caixa is null or p_online then
    select id into v_caixa from public.caixas where status = 'aberto';
    if v_caixa is null then
      raise exception 'Abra o caixa para registrar o reembolso.' using errcode = 'P0001';
    end if;
    if not p_online then
      v_div := v_div || jsonb_build_object('reembolso_em_outro_caixa', v_caixa);
    end if;
    v_quando := now(); -- o caixa atual não pode ter movimento anterior à sua abertura
  end if;
  select esperado_centavos into v_dinheiro from public._esperado_caixa(v_caixa) where forma = 'dinheiro';

  v_dev := public._registrar_devolucao(p_venda_id, v_itens, p_forma_reembolso, p_motivo,
    v_operador, v_quando, v_caixa, p_online);
  select valor_centavos into v_valor from public.devolucoes where id = v_dev;
  if p_forma_reembolso = 'dinheiro' and v_valor > v_dinheiro then
    v_div := v_div || jsonb_build_object('reembolso_acima_do_esperado', v_dinheiro);
  end if;
  if p_valor_informado is not null and p_valor_informado <> v_valor and not p_online then
    v_div := v_div || jsonb_build_object('valor_devolvido',
      jsonb_build_object('entregue', p_valor_informado, 'calculado', v_valor));
  end if;
  return public._offline_gravar(p_chave, 'devolucao', v_operador, v_quando, p_venda_id, v_valor,
    jsonb_build_object('devolucao_id', v_dev, 'venda_id', p_venda_id), v_div, p_online);
end $$;

-- ---------------------------------------------------------------------------
-- Cadastros offline (clientes: todos; produtos, categorias, fornecedores: gerente/admin)
-- p_id null = cadastro novo. Na edição, p_dados traz só os campos alterados e p_base o
-- valor que eles tinham no computador: se alguém mudou o campo no servidor nesse meio
-- tempo, o valor do servidor é mantido e a diferença vira divergência.
-- ---------------------------------------------------------------------------
create function public.registrar_cadastro_offline(
  p_chave uuid, p_tabela text, p_id bigint, p_dados jsonb, p_base jsonb default '{}'::jsonb,
  p_estoque_inicial integer default 0, p_realizada_em timestamptz default null, p_operador_id uuid default null, p_online boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_operador uuid := public._operador_offline(p_operador_id);
  v_rep      jsonb := public._offline_repetida(p_chave, 'cadastro');
  v_quando   timestamptz := case when p_online then now() else public._quando_offline(p_realizada_em) end;
  v_div      jsonb := case when p_online then '{}'::jsonb else public._div_horario(p_realizada_em) end;
  v_campos   text[];
  v_dados    jsonb;
  v_atual    jsonb;
  v_mantidos jsonb := '{}'::jsonb;
  v_campo    text;
  v_lista    text;
  v_id       bigint := p_id;
begin
  if v_rep is not null then return v_rep; end if;
  v_campos := case p_tabela
    when 'clientes' then array['nome', 'documento', 'telefone', 'email', 'observacoes', 'ativo']
    when 'fornecedores' then array['nome', 'documento', 'telefone', 'email', 'contato', 'observacoes', 'ativo']
    when 'categorias' then array['nome', 'ativo']
    when 'produtos' then array['nome', 'categoria_id', 'marca', 'codigo_barras', 'custo_centavos', 'preco_centavos',
                               'estoque_minimo', 'fornecedor_id', 'ativo']
  end;
  if v_campos is null then
    raise exception 'Cadastro desconhecido.' using errcode = '22023';
  end if;
  if p_tabela <> 'clientes' and not public._eh_gestor(v_operador) then
    raise exception 'Permissão insuficiente para esta operação.' using errcode = '42501';
  end if;
  if p_dados is null or jsonb_typeof(p_dados) <> 'object' then
    raise exception 'Dados do cadastro inválidos.' using errcode = '22023';
  end if;
  -- só colunas conhecidas (nunca estoque, id ou datas)
  select coalesce(jsonb_object_agg(e.key, e.value), '{}'::jsonb) into v_dados
    from jsonb_each(p_dados) e where e.key = any (v_campos);

  if v_id is null then
    -- o mesmo produto/categoria pode ter sido cadastrado em outro computador
    if p_online then
      null; -- duplicado: o índice único recusa e a tela avisa
    elsif p_tabela = 'produtos' and nullif(v_dados ->> 'codigo_barras', '') is not null then
      select id into v_id from public.produtos where codigo_barras = v_dados ->> 'codigo_barras';
    elsif p_tabela = 'categorias' then
      select id into v_id from public.categorias where lower(nome) = lower(v_dados ->> 'nome');
    end if;
    if v_id is not null then
      v_div := v_div || jsonb_build_object('cadastro_ja_existia', jsonb_build_object('id', v_id, 'dados_informados', v_dados));
      if coalesce(p_estoque_inicial, 0) > 0 then
        v_div := v_div || jsonb_build_object('estoque_inicial_nao_lancado', p_estoque_inicial);
      end if;
    else
      select string_agg(quote_ident(k.key), ', ') into v_lista from jsonb_object_keys(v_dados) as k(key);
      if v_lista is null then
        raise exception 'Dados do cadastro inválidos.' using errcode = '22023';
      end if;
      execute format('insert into public.%1$I (%2$s) select %2$s from jsonb_populate_record(null::public.%1$I, $1) returning id',
                     p_tabela, v_lista) into v_id using v_dados;
      if p_tabela = 'produtos' and coalesce(p_estoque_inicial, 0) > 0 then
        perform public._aplicar_movimento_estoque(v_id, 'entrada', p_estoque_inicial, v_operador, 'Estoque inicial',
          (v_dados ->> 'custo_centavos')::bigint, (v_dados ->> 'fornecedor_id')::bigint);
      end if;
    end if;
  else
    execute format('select to_jsonb(t) from public.%I t where id = $1 for update', p_tabela) into v_atual using v_id;
    if v_atual is null then
      raise exception 'Cadastro não encontrado.' using errcode = 'P0002';
    end if;
    for v_campo in select k.key from jsonb_object_keys(v_dados) as k(key) loop
      if not p_online and coalesce(p_base, '{}'::jsonb) ? v_campo
         and v_atual -> v_campo is distinct from p_base -> v_campo
         and v_atual -> v_campo is distinct from v_dados -> v_campo then
        v_mantidos := v_mantidos || jsonb_build_object(v_campo, jsonb_build_object(
          'mantido', v_atual -> v_campo, 'informado_offline', v_dados -> v_campo));
        v_dados := v_dados - v_campo;
      end if;
    end loop;
    if v_mantidos <> '{}'::jsonb then
      v_div := v_div || jsonb_build_object('alterado_em_outro_computador', v_mantidos);
    end if;
    select string_agg(format('%1$I = r.%1$I', k.key), ', ') into v_lista from jsonb_object_keys(v_dados) as k(key);
    if v_lista is not null then
      execute format('update public.%1$I t set %2$s from jsonb_populate_record(null::public.%1$I, $1) r where t.id = $2',
                     p_tabela, v_lista) using v_dados, v_id;
    end if;
  end if;

  return public._offline_gravar(p_chave, 'cadastro', v_operador, v_quando, v_id, null,
    jsonb_build_object('id', v_id, 'tabela', p_tabela), v_div, p_online);
end $$;

-- ---------------------------------------------------------------------------
-- Descarte e relatório passam a conhecer os novos tipos
-- ---------------------------------------------------------------------------
create or replace function public.registrar_descarte_offline(p_chave uuid, p_tipo text, p_dados jsonb, p_motivo text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.exigir_papel('admin', 'gerente');
  if length(trim(coalesce(p_motivo, ''))) < 3 or char_length(p_motivo) > 500 then
    raise exception 'Informe o motivo do descarte (até 500 caracteres).' using errcode = '22023';
  end if;
  if p_tipo is null or p_tipo not in ('venda', 'movimento_caixa', 'abertura_caixa', 'fechamento_caixa', 'cancelamento',
                                      'devolucao', 'cadastro') then
    raise exception 'Tipo de operação inválido.' using errcode = '22023';
  end if;
  if octet_length(coalesce(p_dados, '{}'::jsonb)::text) > 200000 then
    raise exception 'Dados da operação grandes demais.' using errcode = '22023';
  end if;
  perform public.registrar_auditoria('operacao_offline_descartada', p_tipo, p_chave::text,
    jsonb_build_object('motivo', p_motivo, 'dados', p_dados));
end $$;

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
    union all
    select o.tipo, o.registro_id, o.realizada_em, o.sincronizada_em, pf.nome, o.valor_centavos,
           o.divergencias <> '{}'::jsonb, o.divergencias
      from public.operacoes_offline o join public.perfis pf on pf.id = o.usuario_id
     where o.origem = 'offline'
  ) x (tipo, registro_id, realizada_em, sincronizada_em, usuario, valor_centavos, com_divergencia, divergencias)
  where (x.realizada_em at time zone 'America/Sao_Paulo')::date between p_de and p_ate
  order by x.com_divergencia desc, x.realizada_em desc;
end $$;

-- ---------------------------------------------------------------------------
-- Permissões: internas fechadas; as da fila só para usuário logado
-- ---------------------------------------------------------------------------
revoke execute on function
  public._offline_repetida(uuid, text),
  public._offline_gravar(uuid, text, uuid, timestamptz, bigint, bigint, jsonb, jsonb, boolean),
  public._quando_offline(timestamptz),
  public._div_horario(timestamptz),
  public._eh_gestor(uuid),
  public._fechar_caixa(bigint, jsonb, text, uuid, timestamptz),
  public._cancelar_venda(bigint, text, uuid, boolean, timestamptz),
  public._registrar_devolucao(bigint, jsonb, text, text, uuid, timestamptz, bigint, boolean)
from public, anon, authenticated;

revoke execute on function
  public.registrar_abertura_caixa_offline(uuid, bigint, text, timestamptz, uuid, boolean),
  public.registrar_fechamento_caixa_offline(uuid, bigint, jsonb, text, timestamptz, uuid, boolean),
  public.registrar_cancelamento_offline(uuid, bigint, text, timestamptz, uuid, boolean),
  public.registrar_devolucao_offline(uuid, bigint, bigint, jsonb, text, text, bigint, timestamptz, uuid, boolean),
  public.registrar_cadastro_offline(uuid, text, bigint, jsonb, jsonb, integer, timestamptz, uuid, boolean)
from public, anon;

grant execute on function
  public.registrar_abertura_caixa_offline(uuid, bigint, text, timestamptz, uuid, boolean),
  public.registrar_fechamento_caixa_offline(uuid, bigint, jsonb, text, timestamptz, uuid, boolean),
  public.registrar_cancelamento_offline(uuid, bigint, text, timestamptz, uuid, boolean),
  public.registrar_devolucao_offline(uuid, bigint, bigint, jsonb, text, text, bigint, timestamptz, uuid, boolean),
  public.registrar_cadastro_offline(uuid, text, bigint, jsonb, jsonb, integer, timestamptz, uuid, boolean)
to authenticated;

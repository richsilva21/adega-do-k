-- =============================================================================
-- Adega Caixa — esquema base
-- Regras permanentes:
--   * dinheiro em centavos inteiros (bigint), nunca float;
--   * vendas, pagamentos, movimentações e auditoria nunca são apagados nem
--     alterados fora das transições permitidas (imposto por triggers);
--   * toda escrita sensível passa por funções SECURITY DEFINER que validam o papel.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Utilitários
-- ---------------------------------------------------------------------------
create or replace function public.tg_atualizado_em() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.atualizado_em := now();
  return new;
end $$;

create or replace function public.tg_imutavel() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Registro imutável: % não pode ser alterado nem excluído.', tg_table_name
    using errcode = '42501';
end $$;

-- ---------------------------------------------------------------------------
-- Perfis de usuário (1:1 com auth.users)
-- ---------------------------------------------------------------------------
create table public.perfis (
  id            uuid primary key references auth.users (id) on delete restrict,
  nome          text not null check (length(trim(nome)) between 1 and 120),
  login         text not null unique,
  papel         text not null default 'operador' check (papel in ('admin', 'gerente', 'operador')),
  ativo         boolean not null default false,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create trigger perfis_atualizado_em before update on public.perfis
  for each row execute function public.tg_atualizado_em();

-- Cria o perfil quando um usuário é criado no Supabase Auth.
-- Papel e status vêm de raw_app_meta_data, que SÓ pode ser definido com a
-- chave de serviço (função admin-usuarios). Um cadastro público (se alguém
-- esquecer de desativar signups) gera um perfil INATIVO e sem acesso.
create or replace function public.tg_novo_usuario() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_papel text := new.raw_app_meta_data ->> 'papel';
  v_valido boolean := coalesce(v_papel in ('admin', 'gerente', 'operador'), false);
begin
  insert into public.perfis (id, nome, login, papel, ativo)
  values (
    new.id,
    coalesce(nullif(trim(new.raw_app_meta_data ->> 'nome'), ''), split_part(new.email, '@', 1)),
    coalesce(nullif(lower(trim(new.raw_app_meta_data ->> 'login')), ''), lower(new.email)),
    case when v_valido then v_papel else 'operador' end,
    v_valido
  );
  return new;
end $$;

create trigger ao_criar_usuario after insert on auth.users
  for each row execute function public.tg_novo_usuario();

-- Papel do usuário autenticado (null se inativo/inexistente).
create or replace function public.papel_atual() returns text
language sql stable security definer set search_path = '' as $$
  select p.papel from public.perfis p where p.id = auth.uid() and p.ativo
$$;

-- Lança erro se o usuário atual não tiver um dos papéis; devolve o id.
create or replace function public.exigir_papel(variadic p_papeis text[]) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_papel text;
begin
  select p.papel into v_papel from public.perfis p where p.id = auth.uid() and p.ativo;
  if v_papel is null then
    raise exception 'Usuário sem acesso ou inativo.' using errcode = '42501';
  end if;
  if not (v_papel = any (p_papeis)) then
    raise exception 'Permissão insuficiente para esta operação.' using errcode = '42501';
  end if;
  return auth.uid();
end $$;

-- Recuperação/instalação: promove o primeiro administrador.
-- Execute SOMENTE no SQL Editor do Supabase (não é exposta à API).
create or replace function public.promover_primeiro_admin(p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  if exists (select 1 from public.perfis where papel = 'admin' and ativo) then
    raise exception 'Já existe um administrador ativo. Use a tela Usuários.';
  end if;
  select id into v_id from auth.users where lower(email) = lower(trim(p_email));
  if v_id is null then
    raise exception 'Usuário % não encontrado em Authentication > Users.', p_email;
  end if;
  update public.perfis set papel = 'admin', ativo = true where id = v_id;
  update auth.users
     set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"papel":"admin"}'::jsonb
   where id = v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Auditoria (somente inserção)
-- ---------------------------------------------------------------------------
create table public.auditoria (
  id          bigint generated always as identity primary key,
  criado_em   timestamptz not null default now(),
  usuario_id  uuid,
  acao        text not null,
  entidade    text,
  entidade_id text,
  detalhes    jsonb not null default '{}'::jsonb
);
create index auditoria_criado_em_idx on public.auditoria (criado_em desc);
create trigger auditoria_imutavel before update or delete on public.auditoria
  for each row execute function public.tg_imutavel();

create or replace function public.registrar_auditoria(
  p_acao text, p_entidade text, p_entidade_id text, p_detalhes jsonb default '{}'::jsonb
) returns void
language sql security definer set search_path = '' as $$
  insert into public.auditoria (usuario_id, acao, entidade, entidade_id, detalhes)
  values (auth.uid(), p_acao, p_entidade, p_entidade_id, coalesce(p_detalhes, '{}'::jsonb));
$$;

-- Trigger genérico para cadastros (insert/update).
create or replace function public.tg_auditar() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.auditoria (usuario_id, acao, entidade, entidade_id, detalhes)
  values (
    auth.uid(),
    lower(tg_op),
    tg_table_name,
    (case when tg_op = 'DELETE' then to_jsonb(old) ->> 'id' else to_jsonb(new) ->> 'id' end),
    case
      when tg_op = 'INSERT' then jsonb_build_object('novo', to_jsonb(new))
      when tg_op = 'UPDATE' then jsonb_build_object('antes', to_jsonb(old), 'depois', to_jsonb(new))
      else jsonb_build_object('antes', to_jsonb(old))
    end
  );
  return coalesce(new, old);
end $$;

create trigger perfis_auditoria after insert or update on public.perfis
  for each row execute function public.tg_auditar();

-- ---------------------------------------------------------------------------
-- Configurações
-- ---------------------------------------------------------------------------
create table public.configuracoes (
  chave         text primary key,
  valor         jsonb not null,
  atualizado_em timestamptz not null default now()
);
insert into public.configuracoes (chave, valor) values
  ('desconto_maximo_operador_pct', '10'::jsonb),
  ('nome_estabelecimento', '"Adega"'::jsonb),
  ('rodape_comprovante', '"Obrigado pela preferência! Documento sem valor fiscal."'::jsonb);
create trigger configuracoes_auditoria after insert or update on public.configuracoes
  for each row execute function public.tg_auditar();

-- ---------------------------------------------------------------------------
-- Cadastros
-- ---------------------------------------------------------------------------
create table public.categorias (
  id            bigint generated always as identity primary key,
  nome          text not null check (length(trim(nome)) between 1 and 80),
  ativo         boolean not null default true,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create unique index categorias_nome_uq on public.categorias (lower(nome));

create table public.fornecedores (
  id            bigint generated always as identity primary key,
  nome          text not null check (length(trim(nome)) between 1 and 160),
  documento     text,
  telefone      text,
  email         text,
  contato       text,
  observacoes   text,
  ativo         boolean not null default true,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create table public.clientes (
  id            bigint generated always as identity primary key,
  nome          text not null check (length(trim(nome)) between 1 and 160),
  documento     text,
  telefone      text,
  email         text,
  observacoes   text,
  ativo         boolean not null default true,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index clientes_nome_idx on public.clientes (lower(nome));

create table public.produtos (
  id              bigint generated always as identity primary key,
  nome            text not null check (length(trim(nome)) between 1 and 160),
  categoria_id    bigint references public.categorias (id),
  marca           text,
  codigo_barras   text unique check (codigo_barras is null or length(trim(codigo_barras)) between 1 and 64),
  custo_centavos  bigint not null default 0 check (custo_centavos >= 0),
  preco_centavos  bigint not null check (preco_centavos >= 0),
  estoque         integer not null default 0 check (estoque >= 0),
  estoque_minimo  integer not null default 0 check (estoque_minimo >= 0),
  fornecedor_id   bigint references public.fornecedores (id),
  ativo           boolean not null default true,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now()
);
create index produtos_nome_idx on public.produtos (lower(nome));

do $$
declare t text;
begin
  foreach t in array array['categorias', 'fornecedores', 'clientes', 'produtos'] loop
    execute format('create trigger %1$s_atualizado_em before update on public.%1$s
                    for each row execute function public.tg_atualizado_em()', t);
    execute format('create trigger %1$s_auditoria after insert or update on public.%1$s
                    for each row execute function public.tg_auditar()', t);
    execute format('create trigger %1$s_sem_exclusao before delete on public.%1$s
                    for each row execute function public.tg_imutavel()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Estoque
-- ---------------------------------------------------------------------------
create table public.movimentos_estoque (
  id                      bigint generated always as identity primary key,
  produto_id              bigint not null references public.produtos (id),
  tipo                    text not null check (tipo in ('entrada', 'perda', 'ajuste', 'venda', 'cancelamento_venda', 'devolucao')),
  quantidade              integer not null check (quantidade <> 0),
  estoque_anterior        integer not null,
  estoque_resultante      integer not null,
  custo_unitario_centavos bigint check (custo_unitario_centavos is null or custo_unitario_centavos >= 0),
  fornecedor_id           bigint references public.fornecedores (id),
  venda_id                bigint,
  devolucao_id            bigint,
  motivo                  text,
  usuario_id              uuid not null references public.perfis (id),
  criado_em               timestamptz not null default now()
);
create index movimentos_estoque_produto_idx on public.movimentos_estoque (produto_id, criado_em desc);
create index movimentos_estoque_fornecedor_idx on public.movimentos_estoque (fornecedor_id);
create trigger movimentos_estoque_imutavel before update or delete on public.movimentos_estoque
  for each row execute function public.tg_imutavel();

-- ---------------------------------------------------------------------------
-- Caixa
-- ---------------------------------------------------------------------------
create table public.caixas (
  id                     bigint generated always as identity primary key,
  status                 text not null default 'aberto' check (status in ('aberto', 'fechado')),
  valor_inicial_centavos bigint not null check (valor_inicial_centavos >= 0),
  aberto_por             uuid not null references public.perfis (id),
  aberto_em              timestamptz not null default now(),
  observacao_abertura    text,
  fechado_por            uuid references public.perfis (id),
  fechado_em             timestamptz,
  observacao_fechamento  text
);
-- Um único caixa aberto por vez (um balcão).
create unique index caixas_um_aberto_uq on public.caixas (status) where status = 'aberto';

create or replace function public.tg_caixa_transicao() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' or old.status = 'fechado' then
    raise exception 'Caixa fechado não pode ser alterado.' using errcode = '42501';
  end if;
  if new.valor_inicial_centavos <> old.valor_inicial_centavos
     or new.aberto_por <> old.aberto_por or new.aberto_em <> old.aberto_em then
    raise exception 'Dados de abertura do caixa não podem ser alterados.' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger caixas_transicao before update or delete on public.caixas
  for each row execute function public.tg_caixa_transicao();

create table public.caixa_movimentos (
  id             bigint generated always as identity primary key,
  caixa_id       bigint not null references public.caixas (id),
  tipo           text not null check (tipo in ('suprimento', 'sangria')),
  valor_centavos bigint not null check (valor_centavos > 0),
  motivo         text not null check (length(trim(motivo)) >= 3),
  usuario_id     uuid not null references public.perfis (id),
  criado_em      timestamptz not null default now()
);
create index caixa_movimentos_caixa_idx on public.caixa_movimentos (caixa_id);
create trigger caixa_movimentos_imutavel before update or delete on public.caixa_movimentos
  for each row execute function public.tg_imutavel();

create table public.caixa_conferencias (
  id                 bigint generated always as identity primary key,
  caixa_id           bigint not null references public.caixas (id),
  forma              text not null check (forma in ('dinheiro', 'debito', 'credito', 'pix')),
  esperado_centavos  bigint not null,
  contado_centavos   bigint not null check (contado_centavos >= 0),
  diferenca_centavos bigint generated always as (contado_centavos - esperado_centavos) stored,
  unique (caixa_id, forma)
);
create trigger caixa_conferencias_imutavel before update or delete on public.caixa_conferencias
  for each row execute function public.tg_imutavel();

-- ---------------------------------------------------------------------------
-- Vendas / pedidos
-- ---------------------------------------------------------------------------
create table public.vendas (
  id                  bigint generated always as identity primary key,
  status              text not null default 'aberta' check (status in ('aberta', 'finalizada', 'cancelada')),
  cliente_id          bigint references public.clientes (id),
  caixa_id            bigint references public.caixas (id),
  subtotal_centavos   bigint not null default 0 check (subtotal_centavos >= 0),
  desconto_centavos   bigint not null default 0 check (desconto_centavos >= 0),
  total_centavos      bigint not null default 0 check (total_centavos >= 0),
  troco_centavos      bigint not null default 0 check (troco_centavos >= 0),
  observacao          text,
  chave_idempotencia  uuid unique,
  criado_por          uuid not null references public.perfis (id),
  criado_em           timestamptz not null default now(),
  atualizado_em       timestamptz not null default now(),
  finalizada_por      uuid references public.perfis (id),
  finalizada_em       timestamptz,
  cancelada_por       uuid references public.perfis (id),
  cancelada_em        timestamptz,
  motivo_cancelamento text,
  check (desconto_centavos <= subtotal_centavos),
  check (status <> 'finalizada' or (caixa_id is not null and finalizada_em is not null))
);
create index vendas_finalizada_em_idx on public.vendas (finalizada_em);
create index vendas_caixa_idx on public.vendas (caixa_id);
create index vendas_cliente_idx on public.vendas (cliente_id);
create index vendas_status_idx on public.vendas (status);

create or replace function public.tg_venda_transicao() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Vendas não podem ser excluídas; use o cancelamento.' using errcode = '42501';
  end if;
  new.atualizado_em := now();
  if old.status = 'cancelada' then
    raise exception 'Venda cancelada não pode ser alterada.' using errcode = '42501';
  end if;
  if old.status = 'finalizada' then
    if new.status <> 'cancelada'
       or (to_jsonb(new) - array['status', 'cancelada_por', 'cancelada_em', 'motivo_cancelamento', 'atualizado_em'])
          <> (to_jsonb(old) - array['status', 'cancelada_por', 'cancelada_em', 'motivo_cancelamento', 'atualizado_em']) then
      raise exception 'Venda finalizada só pode ser cancelada.' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger vendas_transicao before update or delete on public.vendas
  for each row execute function public.tg_venda_transicao();

create table public.venda_itens (
  id                      bigint generated always as identity primary key,
  venda_id                bigint not null references public.vendas (id),
  produto_id              bigint not null references public.produtos (id),
  descricao               text not null,
  quantidade              integer not null check (quantidade > 0),
  preco_unitario_centavos bigint not null check (preco_unitario_centavos >= 0),
  desconto_centavos       bigint not null default 0 check (desconto_centavos >= 0),
  total_centavos          bigint not null check (total_centavos >= 0),
  quantidade_devolvida    integer not null default 0 check (quantidade_devolvida >= 0),
  check (quantidade_devolvida <= quantidade),
  check (total_centavos = quantidade * preco_unitario_centavos - desconto_centavos)
);
create index venda_itens_venda_idx on public.venda_itens (venda_id);
create index venda_itens_produto_idx on public.venda_itens (produto_id);

create or replace function public.tg_venda_item_protecao() returns trigger
language plpgsql set search_path = '' as $$
declare
  v_status text;
begin
  select status into v_status from public.vendas
   where id = case when tg_op = 'INSERT' then new.venda_id else old.venda_id end;
  if v_status = 'aberta' then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE'
     and (to_jsonb(new) - 'quantidade_devolvida') = (to_jsonb(old) - 'quantidade_devolvida') then
    return new; -- só a quantidade devolvida pode mudar após finalizar
  end if;
  raise exception 'Itens de venda % não podem ser alterados.', coalesce(v_status, '?') using errcode = '42501';
end $$;
create trigger venda_itens_protecao before insert or update or delete on public.venda_itens
  for each row execute function public.tg_venda_item_protecao();

create table public.venda_pagamentos (
  id             bigint generated always as identity primary key,
  venda_id       bigint not null references public.vendas (id),
  forma          text not null check (forma in ('dinheiro', 'debito', 'credito', 'pix')),
  valor_centavos bigint not null check (valor_centavos > 0),
  criado_em      timestamptz not null default now()
);
create index venda_pagamentos_venda_idx on public.venda_pagamentos (venda_id);
create trigger venda_pagamentos_imutavel before update or delete on public.venda_pagamentos
  for each row execute function public.tg_imutavel();

create table public.devolucoes (
  id              bigint generated always as identity primary key,
  venda_id        bigint not null references public.vendas (id),
  caixa_id        bigint not null references public.caixas (id),
  valor_centavos  bigint not null check (valor_centavos >= 0),
  forma_reembolso text not null check (forma_reembolso in ('dinheiro', 'debito', 'credito', 'pix')),
  motivo          text not null check (length(trim(motivo)) >= 3),
  usuario_id      uuid not null references public.perfis (id),
  criado_em       timestamptz not null default now()
);
create index devolucoes_venda_idx on public.devolucoes (venda_id);
create index devolucoes_caixa_idx on public.devolucoes (caixa_id);
create trigger devolucoes_imutavel before update or delete on public.devolucoes
  for each row execute function public.tg_imutavel();

create table public.devolucao_itens (
  id              bigint generated always as identity primary key,
  devolucao_id    bigint not null references public.devolucoes (id),
  venda_item_id   bigint not null references public.venda_itens (id),
  produto_id      bigint not null references public.produtos (id),
  quantidade      integer not null check (quantidade > 0),
  valor_centavos  bigint not null check (valor_centavos >= 0),
  retorna_estoque boolean not null
);
create trigger devolucao_itens_imutavel before update or delete on public.devolucao_itens
  for each row execute function public.tg_imutavel();

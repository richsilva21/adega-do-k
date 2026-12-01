-- =============================================================================
-- Endurecimento: limites de tamanho em textos livres e validação de configurações.
-- Os limites batem com os campos das telas; impedem gravar textos enormes pela API.
-- =============================================================================

alter table public.clientes
  add constraint clientes_documento_tam check (documento is null or char_length(documento) <= 32),
  add constraint clientes_telefone_tam check (telefone is null or char_length(telefone) <= 32),
  add constraint clientes_email_tam check (email is null or char_length(email) <= 160),
  add constraint clientes_observacoes_tam check (observacoes is null or char_length(observacoes) <= 1000);

alter table public.fornecedores
  add constraint fornecedores_documento_tam check (documento is null or char_length(documento) <= 32),
  add constraint fornecedores_telefone_tam check (telefone is null or char_length(telefone) <= 32),
  add constraint fornecedores_email_tam check (email is null or char_length(email) <= 160),
  add constraint fornecedores_contato_tam check (contato is null or char_length(contato) <= 120),
  add constraint fornecedores_observacoes_tam check (observacoes is null or char_length(observacoes) <= 1000);

alter table public.produtos
  add constraint produtos_marca_tam check (marca is null or char_length(marca) <= 120);

alter table public.vendas
  add constraint vendas_observacao_tam check (observacao is null or char_length(observacao) <= 300),
  add constraint vendas_motivo_tam check (motivo_cancelamento is null or char_length(motivo_cancelamento) <= 500);

alter table public.caixas
  add constraint caixas_obs_abertura_tam check (observacao_abertura is null or char_length(observacao_abertura) <= 500),
  add constraint caixas_obs_fechamento_tam check (observacao_fechamento is null or char_length(observacao_fechamento) <= 500);

alter table public.caixa_movimentos
  add constraint caixa_movimentos_motivo_tam check (char_length(motivo) <= 500);

alter table public.devolucoes
  add constraint devolucoes_motivo_tam check (char_length(motivo) <= 500);

alter table public.movimentos_estoque
  add constraint movimentos_estoque_motivo_tam check (motivo is null or char_length(motivo) <= 500);

-- ---------------------------------------------------------------------------
-- Configurações: só chaves conhecidas e valores do tipo certo. Um valor inválido
-- em desconto_maximo_operador_pct, por exemplo, travaria as vendas dos operadores.
-- ---------------------------------------------------------------------------
create or replace function public.tg_validar_configuracao() returns trigger
language plpgsql set search_path = '' as $$
begin
  case new.chave
    when 'desconto_maximo_operador_pct' then
      if jsonb_typeof(new.valor) <> 'number' or (new.valor #>> '{}')::numeric not between 0 and 100 then
        raise exception 'O desconto máximo deve ser um número entre 0 e 100.' using errcode = '22023';
      end if;
    when 'nome_estabelecimento' then
      if jsonb_typeof(new.valor) <> 'string' or char_length(trim(new.valor #>> '{}')) not between 1 and 80 then
        raise exception 'O nome da loja deve ter entre 1 e 80 caracteres.' using errcode = '22023';
      end if;
    when 'rodape_comprovante' then
      if jsonb_typeof(new.valor) <> 'string' or char_length(new.valor #>> '{}') > 200 then
        raise exception 'O rodapé do comprovante deve ter até 200 caracteres.' using errcode = '22023';
      end if;
    else
      raise exception 'Configuração desconhecida: %.', new.chave using errcode = '22023';
  end case;
  new.atualizado_em := now();
  return new;
end $$;

create trigger configuracoes_validacao before insert or update on public.configuracoes
  for each row execute function public.tg_validar_configuracao();

revoke execute on function public.tg_validar_configuracao() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Descarte offline: teto de tamanho para o que vai à auditoria
-- ---------------------------------------------------------------------------
create or replace function public.registrar_descarte_offline(p_chave uuid, p_tipo text, p_dados jsonb, p_motivo text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform public.exigir_papel('admin', 'gerente');
  if length(trim(coalesce(p_motivo, ''))) < 3 or char_length(p_motivo) > 500 then
    raise exception 'Informe o motivo do descarte (até 500 caracteres).' using errcode = '22023';
  end if;
  if p_tipo not in ('venda', 'movimento_caixa') then
    raise exception 'Tipo de operação inválido.' using errcode = '22023';
  end if;
  if octet_length(coalesce(p_dados, '{}'::jsonb)::text) > 200000 then
    raise exception 'Dados da operação grandes demais.' using errcode = '22023';
  end if;
  perform public.registrar_auditoria('operacao_offline_descartada', p_tipo, p_chave::text,
    jsonb_build_object('motivo', p_motivo, 'dados', p_dados));
end $$;

import { beforeAll, describe, expect, it } from 'vitest'
import { Banco } from './ambiente'

/**
 * Trava de segurança para migrações futuras: o Postgres concede EXECUTE a PUBLIC em toda
 * função nova, então um "revoke" esquecido exporia a função a quem não tem login.
 */
let b: Banco

/** Únicas funções que o app pode chamar. Ao criar uma nova, confira exigir_papel() e inclua aqui. */
const PERMITIDAS = [
  'abrir_caixa',
  'ajustar_garrafa_aberta',
  'cancelar_venda',
  'fechar_caixa',
  'finalizar_venda',
  'movimentar_caixa',
  'movimentar_estoque',
  'papel_atual',
  'registrar_abertura_caixa_offline',
  'registrar_cadastro_offline',
  'registrar_cancelamento_offline',
  'registrar_descarte_offline',
  'registrar_devolucao',
  'registrar_devolucao_offline',
  'registrar_fechamento_caixa_offline',
  'registrar_movimento_caixa_offline',
  'registrar_venda_offline',
  'rel_estoque_baixo',
  'rel_fechamentos',
  'rel_formas_pagamento',
  'rel_movimentos_caixa',
  'rel_operacoes_offline',
  'rel_produtos_mais_vendidos',
  'rel_resultado',
  'rel_vendas_periodo',
  'resumo_caixa',
  'salvar_composicao',
  'salvar_pedido'
]

beforeAll(async () => {
  b = await Banco.criar()
})

const funcoes = async (filtro: string) =>
  (
    await b.admin<{ nome: string }>(
      `select p.proname::text as nome from pg_proc p
        where p.pronamespace = 'public'::regnamespace and ${filtro} order by 1`
    )
  ).map((l) => l.nome)

const relacoes = async (filtro: string) =>
  (
    await b.admin<{ nome: string }>(
      `select c.relname::text as nome from pg_class c
        where c.relnamespace = 'public'::regnamespace and ${filtro} order by 1`
    )
  ).map((l) => l.nome)

describe('permissões do banco', () => {
  it('nenhuma função é executável sem login', async () => {
    expect(await funcoes(`has_function_privilege('anon', p.oid, 'execute')`)).toEqual([])
  })

  it('usuário logado só executa as funções previstas', async () => {
    expect(await funcoes(`has_function_privilege('authenticated', p.oid, 'execute')`)).toEqual(PERMITIDAS)
  })

  it('funções com privilégio de dono fixam o search_path', async () => {
    expect(
      await funcoes(`p.prosecdef and not coalesce(array_to_string(p.proconfig, ',') like '%search_path=%', false)`)
    ).toEqual([])
  })

  it('toda tabela tem RLS e toda view respeita o RLS de quem consulta', async () => {
    expect(await relacoes(`c.relkind in ('r', 'p') and not c.relrowsecurity`)).toEqual([])
    expect(
      await relacoes(
        `c.relkind in ('v', 'm') and not coalesce(array_to_string(c.reloptions, ',') like '%security_invoker=true%', false)`
      )
    ).toEqual([])
  })

  it('sem login não há acesso a tabelas, e ninguém logado apaga registros', async () => {
    expect(
      await relacoes(
        `c.relkind in ('r', 'p', 'v', 'm') and has_table_privilege('anon', c.oid, 'select, insert, update, delete, truncate')`
      )
    ).toEqual([])
    expect(
      await relacoes(`c.relkind in ('r', 'p', 'v', 'm') and has_table_privilege('authenticated', c.oid, 'delete, truncate')`)
    ).toEqual([])
  })
})

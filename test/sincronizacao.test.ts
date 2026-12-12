import { describe, expect, it } from 'vitest'
import { dependentes, ehErroDeRede, ERRO_ORFA, sincronizarFila, type DependenciasSincronizacao, type RespostaEnvio } from '../src/renderer/src/lib/sincronizacao'
import type { OperacaoOffline } from '../src/shared/tipos-ipc'

function op(id: string, extra: object = {}): OperacaoOffline {
  return {
    id,
    tipo: 'movimento_caixa',
    criadaEm: '2026-12-01T10:00:00Z',
    operadorId: 'u1',
    operadorNome: 'Maria',
    status: 'pendente',
    tentativas: 0,
    dados: { caixaId: 1, tipo: 'suprimento', valorCentavos: 100, motivo: 'troco' },
    ...extra
  } as OperacaoOffline
}
const abertura = (id: string, caixaLocalId: number, extra = {}) =>
  op(id, { tipo: 'abertura_caixa', dados: { caixaLocalId, valorInicialCentavos: 0, observacao: null }, ...extra })
const fechamento = (id: string, caixaId: number, extra = {}) => op(id, { tipo: 'fechamento_caixa', dados: { caixaId }, ...extra })
const movimento = (id: string, caixaId: number, extra = {}) =>
  op(id, { dados: { caixaId, tipo: 'suprimento', valorCentavos: 1, motivo: 'x' }, ...extra })

function montar(
  ops: OperacaoOffline[],
  enviar: (o: OperacaoOffline) => Promise<RespostaEnvio | void>,
  extra: Partial<DependenciasSincronizacao> = {}
) {
  const fila = ops.map((o) => ({ ...o }))
  const enviadas: string[] = []
  const ids = new Map<number, number>()
  const deps: DependenciasSincronizacao = {
    listar: async () => fila,
    enviar: async (o) => {
      const r = await enviar(o)
      enviadas.push(o.id)
      return r ?? {}
    },
    confirmar: async (o, r) => {
      // o id definitivo é guardado antes de a operação sair da fila
      expect(fila.some((x) => x.id === o.id)).toBe(true)
      if (o.tipo === 'abertura_caixa') ids.set(o.dados.caixaLocalId, Number(r.caixa_id))
    },
    remover: async (id) => {
      fila.splice(fila.findIndex((o) => o.id === id), 1)
    },
    marcarErro: async (id, erro, tentativas) => {
      Object.assign(fila.find((o) => o.id === id)!, { status: 'erro', erro, tentativas })
    },
    resolver: (id) => ids.get(id) ?? id,
    usuarioId: 'u1',
    podeEnviarDeOutros: false,
    ehErroDeRede,
    mensagem: (e) => (e as Error).message,
    ...extra
  }
  return { deps, fila, enviadas }
}

describe('sincronização da fila offline', () => {
  it('envia na ordem da fila, mesmo se o relógio do Windows foi atrasado, e remove só após confirmação', async () => {
    const { deps, fila, enviadas } = montar(
      [op('a', { criadaEm: '2026-12-01T10:05:00Z' }), op('b', { criadaEm: '2026-12-01T09:00:00Z' })],
      async () => undefined
    )
    const r = await sincronizarFila(deps)
    expect(enviadas).toEqual(['a', 'b'])
    expect(fila).toEqual([])
    expect(r).toMatchObject({ comErro: 0, aguardando: 0, interrompidaPorRede: false })
    expect(r.enviadas.map((o) => o.id)).toEqual(['a', 'b'])
  })

  it('para no primeiro erro de rede sem marcar nada como erro', async () => {
    const { deps, fila } = montar([op('a'), op('b')], async (o) => {
      if (o.id === 'a') throw new TypeError('Failed to fetch')
    })
    const r = await sincronizarFila(deps)
    expect(r.interrompidaPorRede).toBe(true)
    expect(fila.map((o) => [o.id, o.status])).toEqual([
      ['a', 'pendente'],
      ['b', 'pendente']
    ])
  })

  it('recusa do servidor marca erro e segue para a próxima', async () => {
    const { deps, fila } = montar([op('a'), op('b')], async (o) => {
      if (o.id === 'a') throw Object.assign(new Error('Pagamento inválido'), { code: '22023' })
    })
    const r = await sincronizarFila(deps)
    expect(r).toMatchObject({ comErro: 1 })
    expect(r.enviadas).toHaveLength(1)
    expect(fila).toEqual([expect.objectContaining({ id: 'a', status: 'erro', erro: 'Pagamento inválido', tentativas: 1 })])
  })

  it('não reenvia operações com erro nem as de outro usuário (exceto gerente)', async () => {
    const ops = [op('a', { status: 'erro' }), op('b', { operadorId: 'u2' })]
    const operador = montar(ops, async () => undefined)
    expect(await sincronizarFila(operador.deps)).toMatchObject({ enviadas: [], comErro: 1, deOutrosUsuarios: 1 })
    const gerente = montar(ops, async () => undefined, { podeEnviarDeOutros: true })
    expect(await sincronizarFila(gerente.deps)).toMatchObject({ comErro: 1, deOutrosUsuarios: 0, enviadas: [{ id: 'b' }] })
  })

  it('caixa aberto sem internet: o id definitivo vale para as operações seguintes', async () => {
    const { deps, enviadas } = montar([abertura('a', -5), movimento('v', -5), fechamento('f', -5), abertura('a2', -6)], async (o) =>
      o.tipo === 'abertura_caixa' ? { caixa_id: 40, divergencias: o.id === 'a2' ? { caixa_ja_aberto: {} } : {} } : undefined
    )
    const r = await sincronizarFila(deps)
    expect(enviadas).toEqual(['a', 'v', 'f', 'a2'])
    expect(r.comDivergencia).toBe(1)
  })

  it('abertura recusada segura tudo o que depende dela, sem marcar erro', async () => {
    const { deps, fila, enviadas } = montar([abertura('a', -5), movimento('v', -5), fechamento('f', -5), abertura('a2', -6), movimento('o', 1)], async (o) => {
      if (o.id === 'a') throw new Error('recusada')
      return {}
    })
    const r = await sincronizarFila(deps)
    expect(enviadas).toEqual(['o'])
    expect(r).toMatchObject({ comErro: 1, aguardando: 3 })
    expect(fila.filter((o) => o.status === 'erro').map((o) => o.id)).toEqual(['a'])
  })

  it('o fechamento espera a venda de outro operador daquele caixa; outro caixa não interfere', async () => {
    const ops = [movimento('x', 1, { operadorId: 'u2' }), fechamento('f', 1), movimento('y', 2, { operadorId: 'u2' }), fechamento('g', 3)]
    const { deps, enviadas } = montar(ops, async () => undefined)
    expect(await sincronizarFila(deps)).toMatchObject({ aguardando: 1, deOutrosUsuarios: 2 })
    expect(enviadas).toEqual(['g'])
  })

  it('operação descartada: as que dependiam dela viram erro em vez de esperar para sempre', async () => {
    const ops = [abertura('a', -5), movimento('v', -5), movimento('o', 1)]
    expect(dependentes(ops[0], ops).map((o) => o.id)).toEqual(['v'])
    const { deps, fila } = montar(ops.slice(1), async () => undefined)
    expect(await sincronizarFila(deps)).toMatchObject({ comErro: 1, aguardando: 0 })
    expect(fila).toEqual([expect.objectContaining({ id: 'v', status: 'erro', erro: ERRO_ORFA })])
  })

  it('classifica erros de rede', () => {
    expect(ehErroDeRede(new TypeError('Failed to fetch'))).toBe(true)
    expect(ehErroDeRede({ message: 'TypeError: fetch failed', code: '' })).toBe(true)
    expect(ehErroDeRede({ name: 'AuthRetryableFetchError', message: 'x' })).toBe(true)
    expect(ehErroDeRede({ code: 'PGRST001', message: 'db' })).toBe(true)
    expect(ehErroDeRede({ status: 503, message: 'x' })).toBe(true)
    expect(ehErroDeRede({ code: '22023', message: 'Pagamento inválido' })).toBe(false)
    expect(ehErroDeRede({ code: '42501', message: 'Permissão insuficiente' })).toBe(false)
  })
})

import { describe, expect, it } from 'vitest'
import { ehErroDeRede, sincronizarFila, type DependenciasSincronizacao } from '../src/renderer/src/lib/sincronizacao'
import type { OperacaoOffline } from '../src/shared/tipos-ipc'

function op(id: string, criadaEm: string, extra: Partial<OperacaoOffline> = {}): OperacaoOffline {
  return {
    id,
    tipo: 'movimento_caixa',
    criadaEm,
    operadorId: 'u1',
    operadorNome: 'Maria',
    status: 'pendente',
    tentativas: 0,
    dados: { caixaId: 1, tipo: 'suprimento', valorCentavos: 100, motivo: 'troco' },
    ...extra
  } as OperacaoOffline
}

function montar(ops: OperacaoOffline[], enviar: (o: OperacaoOffline) => Promise<unknown>, extra: Partial<DependenciasSincronizacao> = {}) {
  const fila = [...ops]
  const enviadas: string[] = []
  const deps: DependenciasSincronizacao = {
    listar: async () => fila,
    enviar: async (o) => {
      await enviar(o)
      enviadas.push(o.id)
    },
    remover: async (id) => {
      fila.splice(fila.findIndex((o) => o.id === id), 1)
    },
    marcarErro: async (id, erro, tentativas) => {
      Object.assign(fila.find((o) => o.id === id)!, { status: 'erro', erro, tentativas })
    },
    usuarioId: 'u1',
    podeEnviarDeOutros: false,
    ehErroDeRede,
    mensagem: (e) => (e as Error).message,
    ...extra
  }
  return { deps, fila, enviadas }
}

describe('sincronização da fila offline', () => {
  it('envia em ordem de criação e remove só após confirmação', async () => {
    const { deps, fila, enviadas } = montar(
      [op('b', '2026-12-01T10:05:00Z'), op('a', '2026-12-01T10:00:00Z')],
      async () => undefined
    )
    const r = await sincronizarFila(deps)
    expect(enviadas).toEqual(['a', 'b'])
    expect(fila).toEqual([])
    expect(r).toMatchObject({ enviadas: 2, comErro: 0, interrompidaPorRede: false })
  })

  it('para no primeiro erro de rede sem marcar nada como erro', async () => {
    const { deps, fila } = montar([op('a', '1'), op('b', '2')], async (o) => {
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
    const { deps, fila } = montar([op('a', '1'), op('b', '2')], async (o) => {
      if (o.id === 'a') throw Object.assign(new Error('Pagamento inválido'), { code: '22023' })
    })
    const r = await sincronizarFila(deps)
    expect(r).toMatchObject({ enviadas: 1, comErro: 1 })
    expect(fila).toEqual([expect.objectContaining({ id: 'a', status: 'erro', erro: 'Pagamento inválido', tentativas: 1 })])
  })

  it('não reenvia operações com erro nem as de outro usuário (exceto gerente)', async () => {
    const ops = [op('a', '1', { status: 'erro' }), op('b', '2', { operadorId: 'u2' })]
    const operador = montar(ops.map((o) => ({ ...o })), async () => undefined)
    expect(await sincronizarFila(operador.deps)).toMatchObject({ enviadas: 0, comErro: 1, deOutrosUsuarios: 1 })
    const gerente = montar(ops.map((o) => ({ ...o })), async () => undefined, { podeEnviarDeOutros: true })
    expect(await sincronizarFila(gerente.deps)).toMatchObject({ enviadas: 1, comErro: 1, deOutrosUsuarios: 0 })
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

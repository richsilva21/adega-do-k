/**
 * Motor de envio da fila offline (sem dependência de janela/Electron para ser testável).
 *
 * Regras:
 * - Envia na ordem em que as operações foram feitas, uma por vez. A ordem é a da fila, não a
 *   do relógio: acertar a hora do Windows não pode trocar a venda de lugar com o fechamento.
 * - Erro de rede: para tudo e tenta mais tarde (nada é marcado como erro).
 * - Erro do servidor (dados recusados): marca a operação como "erro" com a mensagem e
 *   segue para a próxima — ela só volta a ser tentada quando alguém pedir.
 * - Operações de outro usuário só são enviadas por gerente/admin (o servidor também valida).
 * - Operação que depende de outra ainda retida (ex.: venda num caixa aberto sem internet
 *   cuja abertura foi recusada) espera, sem virar erro.
 * - Uma operação só sai da fila depois que o servidor confirmou o recebimento.
 */
import type { OperacaoOffline } from '../../../shared/tipos-ipc'
import type { Resolver } from './projecao'

export interface RespostaEnvio {
  divergencias?: Record<string, unknown>
  [k: string]: unknown
}

export interface DependenciasSincronizacao {
  listar(): Promise<OperacaoOffline[]>
  enviar(op: OperacaoOffline): Promise<RespostaEnvio>
  /** Guarda o que o servidor respondeu (ids definitivos). Roda antes de a operação sair da fila. */
  confirmar(op: OperacaoOffline, resposta: RespostaEnvio): Promise<void>
  remover(id: string): Promise<void>
  marcarErro(id: string, mensagem: string, tentativas: number): Promise<void>
  resolver: Resolver
  usuarioId: string
  podeEnviarDeOutros: boolean
  ehErroDeRede(e: unknown): boolean
  mensagem(e: unknown): string
}

export interface ResultadoSincronizacao {
  enviadas: OperacaoOffline[]
  comErro: number
  comDivergencia: number
  deOutrosUsuarios: number
  aguardando: number
  interrompidaPorRede: boolean
}

/** Ids que precisam ser definitivos para a operação poder ser enviada. */
export function referencias(op: OperacaoOffline): number[] {
  const ids: unknown[] = []
  switch (op.tipo) {
    case 'venda':
      ids.push(op.dados.caixaId, op.dados.pedidoId, op.dados.clienteId, ...op.dados.itens.map((i) => i.produto_id))
      break
    case 'movimento_caixa':
    case 'fechamento_caixa':
      ids.push(op.dados.caixaId)
      break
    case 'cancelamento':
      ids.push(op.dados.vendaId)
      break
    case 'devolucao':
      ids.push(op.dados.vendaId, op.dados.caixaId)
      break
    case 'cadastro':
      ids.push(op.dados.campos.categoria_id, op.dados.campos.fornecedor_id)
      if (!op.dados.novo) ids.push(op.dados.registroId)
      break
    case 'abertura_caixa':
      break
  }
  return ids.filter((i): i is number => typeof i === 'number')
}

/** Id provisório criado pela operação, se houver. */
export function idCriado(op: OperacaoOffline): number | undefined {
  if (op.tipo === 'venda') return op.dados.vendaLocalId
  if (op.tipo === 'abertura_caixa') return op.dados.caixaLocalId
  if (op.tipo === 'cadastro' && op.dados.novo) return op.dados.registroId
  return undefined
}

/** Operações que só fazem sentido se esta for aceita (direta ou indiretamente). */
export function dependentes(op: OperacaoOffline, fila: OperacaoOffline[]): OperacaoOffline[] {
  const ids = new Set([idCriado(op)])
  return fila.filter((o) => {
    if (o.id === op.id || !referencias(o).some((id) => id < 0 && ids.has(id))) return false
    ids.add(idCriado(o))
    return true
  })
}

export const ERRO_ORFA = 'Depende de uma operação que foi descartada.'

/** A operação depende de alguma das anteriores que ficaram retidas? */
export function precisaEsperar(op: OperacaoOffline, retidas: OperacaoOffline[], resolver: Resolver): boolean {
  if (referencias(op).some((id) => resolver(id) < 0)) return true
  const mesmo = (a: number | null, b: number | null) => a !== null && b !== null && resolver(a) === resolver(b)
  return retidas.some((r) => {
    switch (op.tipo) {
      case 'abertura_caixa': // um caixa de cada vez
        return r.tipo === 'fechamento_caixa' || r.tipo === 'abertura_caixa'
      case 'fechamento_caixa': // a conferência precisa de tudo o que passou pelo caixa
        return 'caixaId' in r.dados && mesmo(r.dados.caixaId, op.dados.caixaId)
      case 'cancelamento':
      case 'devolucao':
        return (r.tipo === 'cancelamento' || r.tipo === 'devolucao') && mesmo(r.dados.vendaId, op.dados.vendaId)
      case 'cadastro':
        return r.tipo === 'cadastro' && r.dados.tabela === op.dados.tabela && mesmo(r.dados.registroId, op.dados.registroId)
      default:
        return false
    }
  })
}

export async function sincronizarFila(d: DependenciasSincronizacao): Promise<ResultadoSincronizacao> {
  const r: ResultadoSincronizacao = {
    enviadas: [],
    comErro: 0,
    comDivergencia: 0,
    deOutrosUsuarios: 0,
    aguardando: 0,
    interrompidaPorRede: false
  }
  const retidas: OperacaoOffline[] = []
  const fila = [...(await d.listar())]
  const criados = new Set(fila.map(idCriado))
  for (const op of fila) {
    if (op.status === 'erro') {
      r.comErro++
      retidas.push(op)
      continue
    }
    if (op.operadorId !== d.usuarioId && !d.podeEnviarDeOutros) {
      r.deOutrosUsuarios++
      retidas.push(op)
      continue
    }
    if (referencias(op).some((id) => d.resolver(id) < 0 && !criados.has(id))) {
      // quem criaria o registro não está mais na fila: nunca poderia ser enviada
      await d.marcarErro(op.id, ERRO_ORFA, op.tentativas)
      r.comErro++
      retidas.push(op)
      continue
    }
    if (precisaEsperar(op, retidas, d.resolver)) {
      r.aguardando++
      retidas.push(op)
      continue
    }
    let resposta: RespostaEnvio
    try {
      resposta = (await d.enviar(op)) ?? {}
    } catch (e) {
      if (d.ehErroDeRede(e)) {
        r.interrompidaPorRede = true
        return r
      }
      await d.marcarErro(op.id, d.mensagem(e), op.tentativas + 1)
      r.comErro++
      retidas.push(op)
      continue
    }
    await d.confirmar(op, resposta)
    await d.remover(op.id)
    r.enviadas.push(op)
    if (Object.keys(resposta.divergencias ?? {}).length) r.comDivergencia++
  }
  return r
}

/** Falhas de comunicação (temporárias), em oposição a recusas do servidor. */
export function ehErroDeRede(e: unknown): boolean {
  if (!e) return false
  const err = e as { message?: string; name?: string; code?: string; status?: number }
  const msg = `${err.name ?? ''} ${err.message ?? String(e)}`
  if (/Failed to fetch|NetworkError|fetch failed|ERR_INTERNET|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|Load failed|AbortError|timed? ?out|AuthRetryableFetchError|FunctionsFetchError/i.test(msg)) {
    return true
  }
  if (typeof err.code === 'string' && /^PGRST00[0-2]$/.test(err.code)) return true // API sem acesso ao banco
  if (typeof err.status === 'number' && [0, 502, 503, 504].includes(err.status)) return true
  return false
}

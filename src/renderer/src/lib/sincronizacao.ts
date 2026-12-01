/**
 * Motor de envio da fila offline (sem dependência de janela/Electron para ser testável).
 *
 * Regras:
 * - Envia em ordem de criação, uma operação por vez.
 * - Erro de rede: para tudo e tenta mais tarde (nada é marcado como erro).
 * - Erro do servidor (dados recusados): marca a operação como "erro" com a mensagem e
 *   segue para a próxima — ela só volta a ser tentada quando alguém pedir.
 * - Operações de outro usuário só são enviadas por gerente/admin (o servidor também valida).
 * - Uma operação só sai da fila depois que o servidor confirmou o recebimento.
 */
import type { OperacaoOffline } from '../../../shared/tipos-ipc'

export interface DependenciasSincronizacao {
  listar(): Promise<OperacaoOffline[]>
  enviar(op: OperacaoOffline): Promise<unknown>
  remover(id: string): Promise<void>
  marcarErro(id: string, mensagem: string, tentativas: number): Promise<void>
  usuarioId: string
  podeEnviarDeOutros: boolean
  ehErroDeRede(e: unknown): boolean
  mensagem(e: unknown): string
}

export interface ResultadoSincronizacao {
  enviadas: number
  comErro: number
  deOutrosUsuarios: number
  interrompidaPorRede: boolean
}

export async function sincronizarFila(d: DependenciasSincronizacao): Promise<ResultadoSincronizacao> {
  const r: ResultadoSincronizacao = { enviadas: 0, comErro: 0, deOutrosUsuarios: 0, interrompidaPorRede: false }
  const ops = [...(await d.listar())].sort((a, b) => a.criadaEm.localeCompare(b.criadaEm))
  for (const op of ops) {
    if (op.status === 'erro') {
      r.comErro++
      continue
    }
    if (op.operadorId !== d.usuarioId && !d.podeEnviarDeOutros) {
      r.deOutrosUsuarios++
      continue
    }
    try {
      await d.enviar(op)
    } catch (e) {
      if (d.ehErroDeRede(e)) {
        r.interrompidaPorRede = true
        return r
      }
      await d.marcarErro(op.id, d.mensagem(e), op.tentativas + 1)
      r.comErro++
      continue
    }
    await d.remover(op.id)
    r.enviadas++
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

/**
 * Estado da conexão com o servidor. navigator.onLine não basta (a rede local pode
 * estar ok sem internet), então o app consulta periodicamente o servidor.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { configAtual } from './supabase'

interface EstadoConexao {
  online: boolean
  /** Verifica agora; devolve o novo estado. */
  verificar(): Promise<boolean>
  /** Chamado quando uma operação falha por rede, para refletir na hora. */
  marcarOffline(): void
}

const Ctx = createContext<EstadoConexao | null>(null)

// Estado atual também acessível fora de componentes (ex.: configLoja), sem closures antigas.
let onlineAtual = true
let sessaoPronta = false
/** Há internet E o servidor já confirmou quem está logado (quem entrou sem internet ainda não). */
export function estaOnline(): boolean {
  return onlineAtual && sessaoPronta
}
export function definirSessaoPronta(v: boolean): void {
  sessaoPronta = v
}

/**
 * Limita o tempo de uma operação de rede. Estourado o prazo, a operação é tratada como
 * falha de rede — seguro porque todas as gravações usam chave de idempotência.
 */
export function comLimiteDeTempo<T>(p: PromiseLike<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Tempo esgotado (timeout) aguardando o servidor.')), ms)
    Promise.resolve(p).then(
      (v) => {
        clearTimeout(t)
        resolve(v)
      },
      (e) => {
        clearTimeout(t)
        reject(e)
      }
    )
  })
}

async function servidorResponde(): Promise<boolean> {
  const cfg = configAtual()
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), 6000)
  try {
    const r = await fetch(`${cfg.supabaseUrl}/auth/v1/health`, {
      headers: { apikey: cfg.supabaseAnonKey },
      signal: ctrl.signal,
      cache: 'no-store'
    })
    return r.status < 500
  } catch {
    return false
  } finally {
    clearTimeout(t)
  }
}

export function ProvedorConexao({ children }: { children: ReactNode }) {
  const [online, setOnlineEstado] = useState(true)
  const setOnline = useCallback((v: boolean) => {
    onlineAtual = v
    setOnlineEstado(v)
  }, [])
  const emAndamento = useRef<Promise<boolean> | null>(null)

  const verificar = useCallback(() => {
    if (!emAndamento.current) {
      emAndamento.current = servidorResponde()
        .then((ok) => {
          setOnline(ok)
          return ok
        })
        .finally(() => {
          emAndamento.current = null
        })
    }
    return emAndamento.current
  }, [setOnline])

  const marcarOffline = useCallback(() => {
    setOnline(false)
  }, [setOnline])

  useEffect(() => {
    void verificar()
    const aoMudarRede = () => void verificar()
    window.addEventListener('online', aoMudarRede)
    window.addEventListener('offline', aoMudarRede)
    return () => {
      window.removeEventListener('online', aoMudarRede)
      window.removeEventListener('offline', aoMudarRede)
    }
  }, [verificar])

  // Offline: tenta a cada 10 s. Online: confirma a cada 30 s.
  useEffect(() => {
    const t = setInterval(() => void verificar(), online ? 30_000 : 10_000)
    return () => clearInterval(t)
  }, [online, verificar])

  return <Ctx.Provider value={{ online, verificar, marcarOffline }}>{children}</Ctx.Provider>
}

export function useConexao(): EstadoConexao {
  const c = useContext(Ctx)
  if (!c) throw new Error('useConexao fora do ProvedorConexao')
  return c
}

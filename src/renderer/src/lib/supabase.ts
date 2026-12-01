import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { ConfigServidor } from '../../../shared/tipos-ipc'

let cliente: SupabaseClient | null = null
let config: ConfigServidor | null = null

/**
 * Configuração efetiva: a gravada nesta máquina (tela "Servidor") tem prioridade;
 * senão, a embutida no build via variáveis VITE_* (arquivo .env, nunca versionado).
 */
export async function carregarConfig(): Promise<ConfigServidor | null> {
  const local = await window.adega.config.obter()
  const cfg = {
    supabaseUrl: local.supabaseUrl || import.meta.env.VITE_SUPABASE_URL || '',
    supabaseAnonKey: local.supabaseAnonKey || import.meta.env.VITE_SUPABASE_ANON_KEY || '',
    dominioLogin: local.dominioLogin || import.meta.env.VITE_DOMINIO_LOGIN || 'adega.local'
  }
  return cfg.supabaseUrl && cfg.supabaseAnonKey ? cfg : null
}

export function iniciarCliente(cfg: ConfigServidor): SupabaseClient {
  config = cfg
  cliente = createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storageKey: 'adega-caixa-auth',
      storage: {
        getItem: (k) => window.adega.sessao.obter(k),
        setItem: (k, v) => window.adega.sessao.gravar(k, v),
        removeItem: (k) => window.adega.sessao.remover(k)
      }
    }
  })
  return cliente
}

export function sb(): SupabaseClient {
  if (!cliente) throw new Error('Servidor não configurado.')
  return cliente
}

export function configAtual(): ConfigServidor {
  if (!config) throw new Error('Servidor não configurado.')
  return config
}

/** "maria" -> "maria@adega.local"; e-mails completos são usados como estão. */
export function loginParaEmail(login: string): string {
  const l = login.trim().toLowerCase()
  return l.includes('@') ? l : `${l}@${configAtual().dominioLogin}`
}

/** Executa uma consulta e lança o erro, se houver. */
export async function q<T>(p: PromiseLike<{ data: T | null; error: unknown }>): Promise<T> {
  const { data, error } = await p
  if (error) throw error
  return data as T
}

/** Chama uma função do banco (RPC). */
export async function rpc<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  return q<T>(sb().rpc(fn, args))
}

/** Busca todas as linhas, em páginas de 1000 (limite padrão da API). */
export async function buscarTodos<T>(
  montar: (de: number, ate: number) => PromiseLike<{ data: T[] | null; error: unknown }>
): Promise<T[]> {
  const tamanho = 1000
  const todos: T[] = []
  for (let de = 0; ; de += tamanho) {
    const pagina = await q(montar(de, de + tamanho - 1))
    todos.push(...pagina)
    if (pagina.length < tamanho) return todos
  }
}

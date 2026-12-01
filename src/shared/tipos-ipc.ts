/** Contrato da ponte segura entre a interface (renderer) e o processo principal. */
export interface ConfigServidor {
  supabaseUrl: string
  supabaseAnonKey: string
  /** Domínio usado para transformar "login" em e-mail no Supabase Auth. */
  dominioLogin: string
}

export type EstadoAtualizacao =
  | { tipo: 'verificando' }
  | { tipo: 'disponivel'; versao: string }
  | { tipo: 'nenhuma' }
  | { tipo: 'baixando'; percentual: number }
  | { tipo: 'pronta'; versao: string }
  | { tipo: 'erro'; mensagem: string }

export interface AdegaApi {
  versao(): Promise<string>
  /** Armazenamento da sessão de login, criptografado pelo sistema operacional (DPAPI no Windows). */
  sessao: {
    obter(chave: string): Promise<string | null>
    gravar(chave: string, valor: string): Promise<void>
    remover(chave: string): Promise<void>
    criptografiaDisponivel(): Promise<boolean>
  }
  config: {
    obter(): Promise<Partial<ConfigServidor>>
    gravar(cfg: ConfigServidor): Promise<void>
  }
  imprimir(html: string): Promise<{ ok: boolean; erro?: string }>
  atualizacao: {
    verificar(): Promise<void>
    instalar(): Promise<void>
    aoMudar(cb: (e: EstadoAtualizacao) => void): () => void
  }
}

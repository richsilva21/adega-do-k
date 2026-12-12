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

// ---------------------------------------------------------------------------
// Operações feitas sem internet, guardadas na fila local até serem enviadas
// ---------------------------------------------------------------------------
export interface ItemVendaOffline {
  produto_id: number
  descricao: string
  quantidade: number
  preco_unitario_centavos: number
}

export interface PagamentoOffline {
  forma: 'dinheiro' | 'debito' | 'credito' | 'pix'
  valor_centavos: number
}

export interface DadosVendaOffline {
  caixaId: number
  pedidoId: number | null
  itens: ItemVendaOffline[]
  descontoCentavos: number
  pagamentos: PagamentoOffline[]
  clienteId: number | null
  clienteNome: string | null
  observacao: string | null
  subtotalCentavos: number
  totalCentavos: number
  trocoCentavos: number
}

export interface DadosMovimentoCaixaOffline {
  caixaId: number
  tipo: 'suprimento' | 'sangria'
  valorCentavos: number
  motivo: string
}

interface OperacaoBase {
  /** UUID; é também a chave de idempotência no servidor. */
  id: string
  criadaEm: string
  operadorId: string
  operadorNome: string
  status: 'pendente' | 'erro'
  erro?: string
  tentativas: number
}

export type OperacaoOffline =
  | (OperacaoBase & { tipo: 'venda'; dados: DadosVendaOffline })
  | (OperacaoBase & { tipo: 'movimento_caixa'; dados: DadosMovimentoCaixaOffline })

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
  /** Fila de operações offline (criptografada pelo sistema operacional, gravada com fsync). */
  fila: {
    disponivel(): Promise<boolean>
    listar(): Promise<OperacaoOffline[]>
    adicionar(op: OperacaoOffline): Promise<void>
    atualizar(id: string, mudancas: Partial<Pick<OperacaoOffline, 'status' | 'erro' | 'tentativas'>>): Promise<void>
    remover(id: string): Promise<void>
  }
  /** Cópia local de dados para uso sem internet (produtos, clientes, caixa, perfil...). */
  cache: {
    obter<T = unknown>(chave: string): Promise<T | null>
    gravar(chave: string, valor: unknown): Promise<void>
  }
  imprimir(html: string): Promise<{ ok: boolean; erro?: string }>
  atualizacao: {
    verificar(): Promise<void>
    instalar(): Promise<void>
    /** Último estado conhecido (para telas abertas depois do evento). */
    estado(): Promise<EstadoAtualizacao | null>
    aoMudar(cb: (e: EstadoAtualizacao) => void): () => void
  }
}

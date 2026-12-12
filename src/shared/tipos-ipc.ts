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

/*
 * Registros criados sem internet recebem um id provisório NEGATIVO (ver novoIdLocal). Outras
 * operações podem apontar para ele; no envio, é trocado pelo id definitivo do servidor.
 */
export interface DadosVendaOffline {
  /** Ausente nas vendas guardadas por versões até a 0.4.x. */
  vendaLocalId?: number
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

export interface DadosAberturaCaixa {
  caixaLocalId: number
  valorInicialCentavos: number
  observacao: string | null
}

export interface DadosFechamentoCaixa {
  caixaId: number
  contados: Record<PagamentoOffline['forma'], number>
  observacao: string | null
}

export interface DadosCancelamento {
  vendaId: number
  motivo: string
  /** cópia da venda no momento do cancelamento, para o caixa e o estoque estimados */
  eraFinalizada: boolean
  caixaId: number | null
  totalCentavos: number
  trocoCentavos: number
  pagamentos: PagamentoOffline[]
  itens: { produto_id: number; quantidade: number }[]
}

export interface ItemDevolucaoOffline {
  /** posição do item na venda (a venda pode ainda não ter ids do servidor) */
  indice: number
  produto_id: number
  quantidade: number
  retornaEstoque: boolean
}

export interface DadosDevolucao {
  vendaId: number
  caixaId: number
  itens: ItemDevolucaoOffline[]
  forma: PagamentoOffline['forma']
  motivo: string
  valorCentavos: number
}

export type TabelaCadastro = 'produtos' | 'categorias' | 'clientes' | 'fornecedores'

export interface DadosCadastro {
  tabela: TabelaCadastro
  /** id do registro editado, ou id provisório de um cadastro novo */
  registroId: number
  novo: boolean
  nome: string
  /** cadastro novo: todos os campos; edição: só os alterados */
  campos: Record<string, unknown>
  /** edição: valor que os campos alterados tinham neste computador */
  base: Record<string, unknown>
  estoqueInicial: number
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
  | (OperacaoBase & { tipo: 'abertura_caixa'; dados: DadosAberturaCaixa })
  | (OperacaoBase & { tipo: 'fechamento_caixa'; dados: DadosFechamentoCaixa })
  | (OperacaoBase & { tipo: 'cancelamento'; dados: DadosCancelamento })
  | (OperacaoBase & { tipo: 'devolucao'; dados: DadosDevolucao })
  | (OperacaoBase & { tipo: 'cadastro'; dados: DadosCadastro })

export const TIPOS_OPERACAO: readonly OperacaoOffline['tipo'][] = [
  'venda',
  'movimento_caixa',
  'abertura_caixa',
  'fechamento_caixa',
  'cancelamento',
  'devolucao',
  'cadastro'
]

// ---------------------------------------------------------------------------
// Login sem internet
// ---------------------------------------------------------------------------
export interface PerfilLocal {
  id: string
  nome: string
  login: string
  papel: 'admin' | 'gerente' | 'operador'
  ativo: boolean
  criado_em: string
}

export type ResultadoAcessoOffline =
  | { ok: true; perfil: PerfilLocal }
  | { ok: false; motivo: 'desconhecido' | 'senha' | 'vencido' | 'relogio' }
  | { ok: false; motivo: 'bloqueado'; esperarSegundos: number }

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
  /** Login sem internet (o processo principal guarda só um verificador da senha). */
  acesso: {
    registrar(email: string, senha: string, perfil: PerfilLocal): Promise<void>
    entrar(email: string, senha: string): Promise<ResultadoAcessoOffline>
    usuarios(): Promise<string[]>
    atualizarPerfis(perfis: PerfilLocal[], confirmado: string): Promise<void>
    /** id do usuário ou e-mail de login */
    esquecer(quem: string): Promise<void>
  }
  /** Ids provisórios já trocados pelos definitivos do servidor. */
  ids: {
    listar(): Promise<Record<string, number>>
    gravar(local: number, definitivo: number): Promise<void>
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

export type Papel = 'admin' | 'gerente' | 'operador'
export type Forma = 'dinheiro' | 'debito' | 'credito' | 'pix'

export const FORMAS: Forma[] = ['dinheiro', 'debito', 'credito', 'pix']
export const NOME_FORMA: Record<Forma, string> = {
  dinheiro: 'Dinheiro',
  debito: 'Cartão de débito',
  credito: 'Cartão de crédito',
  pix: 'Pix'
}
export const NOME_PAPEL: Record<Papel, string> = { admin: 'Administrador', gerente: 'Gerente', operador: 'Operador' }

export interface Perfil {
  id: string
  nome: string
  login: string
  papel: Papel
  ativo: boolean
  criado_em: string
}

export interface Categoria {
  id: number
  nome: string
  ativo: boolean
}

export interface Componente {
  componente_id: number
  quantidade: number
  em_doses: boolean
}

export interface Produto {
  id: number
  nome: string
  categoria_id: number | null
  marca: string | null
  codigo_barras: string | null
  custo_centavos: number
  preco_centavos: number
  estoque: number
  estoque_minimo: number
  fornecedor_id: number | null
  ativo: boolean
  /** itens que formam um pack, combo ou dose; ausente em cópias locais de versões antigas */
  componentes?: Componente[]
  /** quantas doses a garrafa rende (null = não é vendida em doses) */
  doses_por_unidade?: number | null
  doses_abertas?: number
}

export interface Pessoa {
  id: number
  nome: string
  documento: string | null
  telefone: string | null
  email: string | null
  observacoes: string | null
  ativo: boolean
  contato?: string | null
  criado_em?: string
}

export interface Venda {
  id: number
  status: 'aberta' | 'finalizada' | 'cancelada'
  cliente_id: number | null
  caixa_id: number | null
  subtotal_centavos: number
  desconto_centavos: number
  total_centavos: number
  troco_centavos: number
  observacao: string | null
  criado_por: string
  criado_em: string
  finalizada_em: string | null
  cancelada_em: string | null
  motivo_cancelamento: string | null
}

export interface VendaItem {
  id: number
  venda_id: number
  produto_id: number
  descricao: string
  quantidade: number
  preco_unitario_centavos: number
  desconto_centavos: number
  total_centavos: number
  quantidade_devolvida: number
}

export interface Pagamento {
  id?: number
  forma: Forma
  valor_centavos: number
  taxa_centavos?: number
  taxa_percentual?: number
  taxa_fixa_centavos?: number
}

/** Resultado de uma venda finalizada (view vendas_resultado). */
export interface ResultadoVenda {
  venda_id: number
  total_centavos: number
  taxas_centavos: number
  devolvido_centavos: number
  liquido_centavos: number
  custo_centavos: number
  lucro_centavos: number
  custo_estimado: boolean
}

export interface ResumoCaixa {
  caixa: {
    id: number
    status: 'aberto' | 'fechado'
    valor_inicial_centavos: number
    aberto_em: string
    aberto_por_nome: string
    fechado_em: string | null
    fechado_por_nome: string | null
    observacao_abertura: string | null
    observacao_fechamento: string | null
  }
  esperado: Record<Forma, number>
  vendas: { quantidade: number; canceladas: number; total_centavos: number; troco_centavos: number }
  pagamentos: Partial<Record<Forma, number>>
  devolucoes: Partial<Record<Forma, number>>
  movimentos: { id: number; tipo: 'suprimento' | 'sangria'; valor_centavos: number; motivo: string; criado_em: string; usuario: string }[]
  conferencia: { forma: Forma; esperado_centavos: number; contado_centavos: number; diferenca_centavos: number }[]
}

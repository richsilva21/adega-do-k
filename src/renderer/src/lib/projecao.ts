/**
 * Projeção: última cópia do servidor + operações ainda não enviadas = situação deste
 * computador. Funções puras (sem janela nem rede); nunca alteram os dados recebidos.
 *
 * Operações recusadas pelo servidor também contam: elas aconteceram de verdade na loja e
 * continuam pendentes até um gerente resolver.
 */
import type { OperacaoOffline, TabelaCadastro } from '../../../shared/tipos-ipc'
import { FORMAS, type Forma, type Pagamento, type Produto, type ResumoCaixa, type Venda, type VendaItem } from './tipos'

/** Troca um id provisório pelo definitivo, se já houver. */
export type Resolver = (id: number) => number

export interface VendaLocal {
  venda: Venda
  itens: VendaItem[]
  pagamentos: Pagamento[]
  devolucoes: { id: number; valor_centavos: number; forma_reembolso: string; motivo: string; criado_em: string }[]
  cliente: string | null
  operador: string | null
  /** código impresso no comprovante da venda que ainda não tem número */
  codigo?: string
}

export const codigoOffline = (chave: string) => `OFFLINE ${chave.slice(0, 8).toUpperCase()}`

const zerado = (): Record<Forma, number> => ({ dinheiro: 0, debito: 0, credito: 0, pix: 0 })

// ---------------------------------------------------------------------------
// Caixa
// ---------------------------------------------------------------------------
export function projetarCaixa(base: ResumoCaixa | null, ops: OperacaoOffline[], resolver: Resolver): ResumoCaixa | null {
  let r: ResumoCaixa | null = base ? structuredClone(base) : null
  const ehDeste = (id: number | null) => r !== null && id !== null && resolver(id) === resolver(Number(r.caixa.id))
  for (const op of ops) {
    if (op.tipo === 'abertura_caixa') {
      const id = resolver(op.dados.caixaLocalId)
      // a cópia do servidor já pode conter este caixa (aberto agora há pouco, na mesma fila)
      if (r) continue
      r = {
        caixa: {
          id,
          status: 'aberto',
          valor_inicial_centavos: op.dados.valorInicialCentavos,
          aberto_em: op.criadaEm,
          aberto_por_nome: op.operadorNome,
          fechado_em: null,
          fechado_por_nome: null,
          observacao_abertura: op.dados.observacao,
          observacao_fechamento: null
        },
        esperado: { ...zerado(), dinheiro: op.dados.valorInicialCentavos },
        vendas: { quantidade: 0, canceladas: 0, total_centavos: 0, troco_centavos: 0 },
        pagamentos: {},
        devolucoes: {},
        movimentos: [],
        conferencia: []
      }
    } else if (op.tipo === 'venda' && ehDeste(op.dados.caixaId)) {
      somarVenda(r!, op.dados, 1)
    } else if (op.tipo === 'movimento_caixa' && ehDeste(op.dados.caixaId)) {
      const d = op.dados
      r!.esperado.dinheiro = Number(r!.esperado.dinheiro) + (d.tipo === 'suprimento' ? d.valorCentavos : -d.valorCentavos)
      r!.movimentos.push({
        id: -r!.movimentos.length - 1,
        tipo: d.tipo,
        valor_centavos: d.valorCentavos,
        motivo: d.motivo,
        criado_em: op.criadaEm,
        usuario: op.operadorNome
      })
    } else if (op.tipo === 'cancelamento' && op.dados.eraFinalizada && ehDeste(op.dados.caixaId)) {
      somarVenda(r!, op.dados, -1)
      r!.vendas.canceladas = Number(r!.vendas.canceladas) + 1
    } else if (op.tipo === 'devolucao' && ehDeste(op.dados.caixaId)) {
      const { forma, valorCentavos } = op.dados
      r!.devolucoes[forma] = Number(r!.devolucoes[forma] ?? 0) + valorCentavos
      r!.esperado[forma] = Number(r!.esperado[forma]) - valorCentavos
    } else if (op.tipo === 'fechamento_caixa' && ehDeste(op.dados.caixaId)) {
      r = null
    }
  }
  return r
}

function somarVenda(
  r: ResumoCaixa,
  d: { pagamentos: { forma: Forma; valor_centavos: number }[]; totalCentavos: number; trocoCentavos: number },
  sinal: 1 | -1
) {
  for (const p of d.pagamentos) {
    r.pagamentos[p.forma] = Number(r.pagamentos[p.forma] ?? 0) + sinal * Number(p.valor_centavos)
    r.esperado[p.forma] = Number(r.esperado[p.forma]) + sinal * Number(p.valor_centavos)
  }
  r.esperado.dinheiro -= sinal * d.trocoCentavos
  r.vendas.quantidade = Number(r.vendas.quantidade) + sinal
  r.vendas.total_centavos = Number(r.vendas.total_centavos) + sinal * d.totalCentavos
  r.vendas.troco_centavos = Number(r.vendas.troco_centavos) + sinal * d.trocoCentavos
}

/** Resultado do fechamento calculado neste computador (o servidor confere no envio). */
export function conferenciaLocal(
  r: ResumoCaixa,
  contados: Record<Forma, number>,
  quem: { nome: string; em: string; observacao: string | null }
): ResumoCaixa {
  return {
    ...structuredClone(r),
    caixa: {
      ...r.caixa,
      status: 'fechado',
      fechado_em: quem.em,
      fechado_por_nome: quem.nome,
      observacao_fechamento: quem.observacao
    },
    conferencia: FORMAS.map((forma) => ({
      forma,
      esperado_centavos: Number(r.esperado[forma]),
      contado_centavos: contados[forma],
      diferenca_centavos: contados[forma] - Number(r.esperado[forma])
    }))
  }
}

// ---------------------------------------------------------------------------
// Cadastros e estoque
// ---------------------------------------------------------------------------
function resolverCampos(campos: Record<string, unknown>, resolver: Resolver): Record<string, unknown> {
  const c = { ...campos }
  for (const k of ['categoria_id', 'fornecedor_id']) if (typeof c[k] === 'number') c[k] = resolver(c[k] as number)
  return c
}

export function projetarCadastro<T extends { id: number; nome: string }>(
  tabela: TabelaCadastro,
  base: T[],
  ops: OperacaoOffline[],
  resolver: Resolver
): T[] {
  const minhas = ops.flatMap((o) => (o.tipo === 'cadastro' && o.dados.tabela === tabela ? [o.dados] : []))
  if (!minhas.length) return base
  const lista = [...base]
  for (const d of minhas) {
    const id = resolver(d.registroId)
    const i = lista.findIndex((x) => Number(x.id) === id)
    const campos = resolverCampos(d.campos, resolver)
    if (i >= 0) {
      if (!d.novo) lista[i] = { ...lista[i], ...campos }
    } else if (d.novo) {
      const extra = tabela === 'produtos' ? { estoque: d.estoqueInicial } : {}
      lista.push({ ativo: true, ...extra, ...campos, id } as unknown as T)
    }
  }
  return lista.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
}

export function projetarProdutos(base: Produto[], ops: OperacaoOffline[], resolver: Resolver): Produto[] {
  const delta = new Map<number, number>()
  const somar = (id: number, q: number) => delta.set(resolver(id), (delta.get(resolver(id)) ?? 0) + q)
  for (const op of ops) {
    if (op.tipo === 'venda') op.dados.itens.forEach((i) => somar(i.produto_id, -i.quantidade))
    else if (op.tipo === 'cancelamento' && op.dados.eraFinalizada) op.dados.itens.forEach((i) => somar(i.produto_id, i.quantidade))
    else if (op.tipo === 'devolucao') op.dados.itens.forEach((i) => i.retornaEstoque && somar(i.produto_id, i.quantidade))
  }
  const lista = projetarCadastro('produtos', base, ops, resolver)
  if (!delta.size) return lista
  return lista.map((p) => {
    const d = delta.get(Number(p.id))
    return d ? { ...p, estoque: p.estoque + d } : p
  })
}

// ---------------------------------------------------------------------------
// Vendas
// ---------------------------------------------------------------------------
/** Da mais nova para a mais antiga. */
export function projetarVendas(base: VendaLocal[], ops: OperacaoOffline[], resolver: Resolver): VendaLocal[] {
  const lista = [...base]
  const achar = (id: number) => lista.findIndex((v) => resolver(Number(v.venda.id)) === resolver(id))
  for (const op of ops) {
    if (op.tipo === 'venda') {
      const d = op.dados
      const id = d.vendaLocalId === undefined ? null : resolver(d.vendaLocalId)
      const existente = id === null ? -1 : achar(id)
      if (existente >= 0 && lista[existente].venda.status !== 'aberta') continue
      const pedido = d.pedidoId === null ? -1 : achar(d.pedidoId)
      if (pedido >= 0) lista.splice(pedido, 1) // o pedido em aberto virou esta venda
      lista.unshift({
        codigo: codigoOffline(op.id),
        cliente: d.clienteNome,
        operador: op.operadorNome,
        devolucoes: [],
        pagamentos: d.pagamentos,
        venda: {
          id: id ?? 0, // 0: venda guardada por versão antiga, sem id provisório
          status: 'finalizada',
          cliente_id: d.clienteId,
          caixa_id: resolver(d.caixaId),
          subtotal_centavos: d.subtotalCentavos,
          desconto_centavos: d.descontoCentavos,
          total_centavos: d.totalCentavos,
          troco_centavos: d.trocoCentavos,
          observacao: d.observacao,
          criado_por: op.operadorId,
          criado_em: op.criadaEm,
          finalizada_em: op.criadaEm,
          cancelada_em: null,
          motivo_cancelamento: null
        },
        itens: d.itens.map((i, n) => ({
          id: n,
          venda_id: id ?? 0,
          produto_id: resolver(i.produto_id),
          descricao: i.descricao,
          quantidade: i.quantidade,
          preco_unitario_centavos: i.preco_unitario_centavos,
          desconto_centavos: 0,
          total_centavos: i.quantidade * i.preco_unitario_centavos,
          quantidade_devolvida: 0
        }))
      })
    } else if (op.tipo === 'cancelamento') {
      const i = achar(op.dados.vendaId)
      if (i < 0 || lista[i].venda.status === 'cancelada') continue
      lista[i] = {
        ...lista[i],
        venda: { ...lista[i].venda, status: 'cancelada', cancelada_em: op.criadaEm, motivo_cancelamento: op.dados.motivo }
      }
    } else if (op.tipo === 'devolucao') {
      const i = achar(op.dados.vendaId)
      if (i < 0) continue
      const d = op.dados
      lista[i] = {
        ...lista[i],
        itens: lista[i].itens.map((it, n) => {
          const q = d.itens.filter((x) => x.indice === n).reduce((s, x) => s + x.quantidade, 0)
          return q ? { ...it, quantidade_devolvida: it.quantidade_devolvida + q } : it
        }),
        devolucoes: [
          ...lista[i].devolucoes,
          {
            id: -lista[i].devolucoes.length - 1,
            valor_centavos: d.valorCentavos,
            forma_reembolso: d.forma,
            motivo: d.motivo,
            criado_em: op.criadaEm
          }
        ]
      }
    }
  }
  return lista
}

export interface FiltroVendas {
  status: 'todas' | Venda['status']
  /** início e fim do período (ISO) */
  de: string
  ate: string
  numero: string
}

/** Mesmos critérios da consulta ao servidor na tela Pedidos. */
export function filtrarVendas(lista: VendaLocal[], f: FiltroVendas): VendaLocal[] {
  const numero = f.numero.trim()
  if (numero) {
    const n = Number(numero.replace(/\D/g, '')) || 0
    return lista.filter((v) => (n > 0 && Number(v.venda.id) === n) || (v.codigo && v.codigo.endsWith(numero.toUpperCase())))
  }
  const [de, ate] = [Date.parse(f.de), Date.parse(f.ate)]
  return lista.filter(({ venda: v }) => {
    if (f.status !== 'todas' && v.status !== f.status) return false
    if (f.status === 'aberta') return true
    const quando = Date.parse(
      (f.status === 'cancelada' ? v.cancelada_em : (v.finalizada_em ?? v.cancelada_em)) ?? v.criado_em
    )
    return quando >= de && quando <= ate
  })
}

/** Mesma conta do servidor: proporcional ao item, com o desconto da venda, limitada ao que resta. */
export function valorDevolucao(v: VendaLocal, quantidades: Map<number, number>): number {
  const sub = Number(v.venda.subtotal_centavos)
  if (!sub) return 0
  const total = Number(v.venda.total_centavos)
  const soma = v.itens.reduce(
    (s, i, n) => s + Math.round((Number(i.total_centavos) * (quantidades.get(n) ?? 0) * total) / (i.quantidade * sub)),
    0
  )
  const devolvido = v.devolucoes.reduce((s, d) => s + Number(d.valor_centavos), 0)
  return Math.min(soma, Math.max(total - devolvido, 0))
}

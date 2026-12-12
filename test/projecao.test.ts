import { describe, expect, it } from 'vitest'
import {
  comDisponivel,
  conferenciaLocal,
  projetarCadastro,
  projetarCaixa,
  projetarProdutos,
  projetarVendas,
  valorDevolucao
} from '../src/renderer/src/lib/projecao'
import type { Categoria, Produto } from '../src/renderer/src/lib/tipos'
import type { OperacaoOffline } from '../src/shared/tipos-ipc'

const igual = (id: number) => id
let n = 0
const op = (tipo: OperacaoOffline['tipo'], dados: object) =>
  ({
    id: `abcdef1${n++}-0000`, tipo, dados, criadaEm: '2026-12-12T12:00:00Z', operadorId: 'u1', operadorNome: 'Maria', status: 'pendente', tentativas: 0
  }) as unknown as OperacaoOffline

const vinho = { id: 10, nome: 'Vinho', preco_centavos: 5000, estoque: 8, estoque_minimo: 0, ativo: true } as Produto
const pagDinheiro = [{ forma: 'dinheiro', valor_centavos: 10000 }]
const abertura = op('abertura_caixa', { caixaLocalId: -1, valorInicialCentavos: 10000, observacao: null })
// 2 vinhos (R$ 100,00) com R$ 10,00 de desconto, pagos com R$ 100,00: troco R$ 10,00
const venda = op('venda', {
  vendaLocalId: -2, caixaId: -1, pedidoId: null, clienteId: null, clienteNome: 'Ana', observacao: null,
  itens: [{ produto_id: 10, descricao: 'Vinho', quantidade: 2, preco_unitario_centavos: 5000 }],
  pagamentos: pagDinheiro, descontoCentavos: 1000, subtotalCentavos: 10000, totalCentavos: 9000, trocoCentavos: 1000
})
const sangria = op('movimento_caixa', { caixaId: -1, tipo: 'sangria', valorCentavos: 3000, motivo: 'Depósito' })
const devolucao = op('devolucao', {
  vendaId: -2, caixaId: -1, forma: 'dinheiro', motivo: 'Avaria', valorCentavos: 4500,
  itens: [{ indice: 0, produto_id: 10, quantidade: 1, retornaEstoque: true }]
})
const cancelamento = op('cancelamento', {
  vendaId: -2, motivo: 'Desistiu', eraFinalizada: true, caixaId: -1, totalCentavos: 9000, trocoCentavos: 1000,
  pagamentos: pagDinheiro, itens: [{ produto_id: 10, quantidade: 2 }]
})
const fechamento = op('fechamento_caixa', { caixaId: -1, contados: {}, observacao: null })

describe('projeção das operações pendentes', () => {
  it('caixa aberto sem internet soma venda, troco, sangria e devolução', () => {
    const r = projetarCaixa(null, [abertura, venda, sangria, devolucao], igual)!
    expect(r.caixa).toMatchObject({ id: -1, status: 'aberto' })
    expect(r.esperado.dinheiro).toBe(10000 + 9000 - 3000 - 4500)
    expect(r.vendas).toMatchObject({ quantidade: 1, total_centavos: 9000, troco_centavos: 1000 })
    expect(r.devolucoes.dinheiro).toBe(4500)
    const c = conferenciaLocal(r, { dinheiro: 11000, debito: 0, credito: 0, pix: 0 }, { nome: 'Maria', em: 'x', observacao: null })
    expect(c.conferencia[0]).toMatchObject({ forma: 'dinheiro', diferenca_centavos: -500 })
  })

  it('cancelamento desfaz a venda e fechamento encerra o caixa, permitindo abrir outro', () => {
    const r = projetarCaixa(null, [abertura, venda, cancelamento], igual)!
    expect(r.esperado.dinheiro).toBe(10000)
    expect(r.vendas).toMatchObject({ quantidade: 0, canceladas: 1, total_centavos: 0 })
    expect(projetarCaixa(null, [abertura, venda, fechamento], igual)).toBeNull()
    const outro = op('abertura_caixa', { caixaLocalId: -9, valorInicialCentavos: 700, observacao: null })
    expect(projetarCaixa(null, [abertura, fechamento, outro], igual)!.caixa.id).toBe(-9)
  })

  it('depois que a abertura foi enviada, o id provisório e o definitivo são o mesmo caixa', () => {
    const base = projetarCaixa(null, [abertura], igual)!
    base.caixa.id = 40
    const antes = structuredClone(base)
    const r = projetarCaixa(base, [venda], (id) => (id === -1 ? 40 : id))!
    expect(r.esperado.dinheiro).toBe(19000)
    expect(base).toEqual(antes) // não altera a cópia
    expect(projetarCaixa(base, [venda], igual)!.esperado.dinheiro).toBe(10000) // venda de outro caixa não entra
  })

  it('pack e dose baixam os itens; o disponível e o custo vêm deles', () => {
    const base = [
      { ...vinho, estoque: 2, custo_centavos: 2000, doses_por_unidade: 10, doses_abertas: 1, componentes: [] },
      { ...vinho, id: 11, nome: 'Dose', estoque: 0, componentes: [{ componente_id: 10, quantidade: 2, em_doses: true }] },
      { ...vinho, id: 12, nome: 'Pack', estoque: 0, componentes: [{ componente_id: 10, quantidade: 2, em_doses: false }] }
    ] as Produto[]
    const vende = (id: number, q: number) =>
      op('venda', { caixaId: -1, pagamentos: [], itens: [{ produto_id: id, descricao: '', quantidade: q, preco_unitario_centavos: 1 }] })
    const ver = (ops: OperacaoOffline[]) => {
      const r = new Map(comDisponivel(projetarProdutos(base, ops, igual)).map((p) => [p.id, p]))
      return [r.get(10)!.estoque, r.get(10)!.doses_abertas, r.get(11)!.estoque, r.get(12)!.estoque]
    }
    expect(ver([])).toEqual([2, 1, 10, 1])
    expect(ver([vende(11, 1)])).toEqual([1, 9, 9, 0])
    expect(ver([vende(12, 1)])).toEqual([0, 1, 0, 0])
    expect(ver([vende(12, 1), vende(11, 1)])).toEqual([-1, 9, -1, -1])
    const custos = comDisponivel(base)
    expect([custos[1].custo_centavos, custos[2].custo_centavos]).toEqual([400, 4000])
    // a cópia local guarda o estoque físico, não o calculado
    expect(projetarProdutos(base, [vende(12, 1)], igual).find((p) => p.id === 12)!.estoque).toBe(0)
  })

  it('estoque e cadastros', () => {
    const cat = op('cadastro', { tabela: 'categorias', registroId: -20, novo: true, nome: 'Gins', campos: { nome: 'Gins', ativo: true } })
    const novo = op('cadastro', {
      tabela: 'produtos', registroId: -21, novo: true, nome: 'Gin', estoqueInicial: 6,
      campos: { nome: 'Gin', preco_centavos: 9000, categoria_id: -20, ativo: true }
    })
    const editar = op('cadastro', { tabela: 'produtos', registroId: 10, novo: false, nome: 'Vinho', campos: { preco_centavos: 5500 } })
    const ops = [cat, novo, editar, venda, devolucao]
    const p = projetarProdutos([vinho], ops, igual)
    expect(p.map((x) => [x.id, x.nome, x.estoque, x.preco_centavos, x.categoria_id])).toEqual([
      [-21, 'Gin', 6, 9000, -20],
      [10, 'Vinho', 7, 5500, undefined]
    ])
    expect(projetarProdutos([vinho], [venda, cancelamento], igual)[0].estoque).toBe(8)
    expect(projetarCadastro<Categoria>('categorias', [], ops, igual)).toEqual([{ id: -20, nome: 'Gins', ativo: true }])
    // já confirmado e presente na cópia: não duplica
    const r = (id: number) => (id === -20 ? 3 : id)
    expect(projetarCadastro<Categoria>('categorias', [{ id: 3, nome: 'Gins', ativo: true }], ops, r)).toHaveLength(1)
  })

  it('vendas: aparecem com código provisório, com devolução e cancelamento aplicados', () => {
    const [v] = projetarVendas([], [venda, devolucao], igual)
    expect(v).toMatchObject({ cliente: 'Ana', venda: { id: -2, status: 'finalizada' } })
    expect(v.codigo).toMatch(/^OFFLINE ABCDEF1/)
    expect(v.itens[0].quantidade_devolvida).toBe(1)
    expect(projetarVendas([], [venda, cancelamento], igual)[0].venda).toMatchObject({ status: 'cancelada', motivo_cancelamento: 'Desistiu' })
  })

  it('valor da devolução aplica o desconto e nunca passa do que foi pago', () => {
    const [v] = projetarVendas([], [venda], igual)
    expect(valorDevolucao(v, new Map([[0, 1]]))).toBe(4500)
    expect(valorDevolucao(v, new Map([[0, 2]]))).toBe(9000)
    const [parcial] = projetarVendas([], [venda, devolucao], igual)
    expect(valorDevolucao(parcial, new Map([[0, 2]]))).toBe(4500)
  })
})

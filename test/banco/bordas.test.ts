/** Casos de borda e interações entre operações. */
import { beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { Banco } from './ambiente'

let b: Banco
let admin: string
let gerente: string
let op: string
let cerveja: number
let caixa: number
const n = (v: unknown) => Number(v)

const pedido = (quem: string, itens: unknown[], desconto = 0, id: number | null = null) =>
  b.rpc(quem, 'salvar_pedido', [id, JSON.stringify(itens), desconto, null, null]).then(n)
const finalizar = (quem: string, id: number, pags: unknown[], chave = randomUUID()) =>
  b.rpc(quem, 'finalizar_venda', [id, JSON.stringify(pags), chave]).then(n)
const venda = async (id: number) =>
  (await b.admin<Record<string, string>>('select * from vendas where id = $1', [id]))[0]
const estoque = async () => (await b.admin<{ estoque: number }>('select estoque from produtos where id = $1', [cerveja]))[0].estoque

beforeAll(async () => {
  b = await Banco.criar()
  admin = await b.criarUsuario('admin', 'admin')
  gerente = await b.criarUsuario('gerente', 'gerente')
  op = await b.criarUsuario('operador', 'op')
  const [p] = await b.como<{ id: number }>(gerente, `insert into produtos (nome, custo_centavos, preco_centavos) values ('Cerveja', 300, 1000) returning id`)
  cerveja = n(p.id)
  await b.rpc(gerente, 'movimentar_estoque', [cerveja, 'entrada', 100, null, null, null])
  caixa = n(await b.rpc(op, 'abrir_caixa', [10000, null]))
})

describe('bordas', () => {
  it('mesmo produto em duas linhas do pedido baixa o estoque certo', async () => {
    const antes = await estoque()
    const id = await pedido(op, [{ produto_id: cerveja, quantidade: 2 }, { produto_id: cerveja, quantidade: 3 }])
    await finalizar(op, id, [{ forma: 'pix', valor_centavos: 5000 }])
    expect(await estoque()).toBe(antes - 5)
    expect(n((await venda(id)).total_centavos)).toBe(5000)
  })

  it('desconto de 100% (gerente): venda de R$ 0 sem pagamento', async () => {
    const id = await pedido(gerente, [{ produto_id: cerveja, quantidade: 1 }], 1000)
    await finalizar(gerente, id, [])
    const v = await venda(id)
    expect([v.status, n(v.total_centavos)]).toEqual(['finalizada', 0])
    const [r] = await b.como<Record<string, string>>(gerente, 'select * from vendas_resultado where venda_id = $1', [id])
    expect(n(r.lucro_centavos)).toBe(-300)
  })

  it('pedido não pode ser finalizado duas vezes com chaves diferentes', async () => {
    const id = await pedido(op, [{ produto_id: cerveja, quantidade: 1 }])
    await finalizar(op, id, [{ forma: 'pix', valor_centavos: 1000 }])
    await expect(finalizar(op, id, [{ forma: 'pix', valor_centavos: 1000 }])).rejects.toThrow(/já foi finalizada/)
  })

  it('devoluções parciais nunca somam mais que o pago', async () => {
    // 3 un. de R$ 10 com R$ 1 de desconto geral = R$ 29: cada unidade vale 9,666...
    const id = await pedido(gerente, [{ produto_id: cerveja, quantidade: 3 }], 100)
    await finalizar(gerente, id, [{ forma: 'dinheiro', valor_centavos: 2900 }])
    const [item] = await b.admin<{ id: string }>('select id from venda_itens where venda_id = $1', [id])
    for (let i = 0; i < 3; i++) {
      await b.rpc(gerente, 'registrar_devolucao', [id, JSON.stringify([{ venda_item_id: n(item.id), quantidade: 1 }]), 'dinheiro', 'Teste'])
    }
    const [s] = await b.admin<{ t: string }>('select sum(valor_centavos) t from devolucoes where venda_id = $1', [id])
    expect(n(s.t)).toBeLessThanOrEqual(2900)
    expect(n(s.t)).toBeGreaterThanOrEqual(2899)
    await expect(
      b.rpc(gerente, 'registrar_devolucao', [id, JSON.stringify([{ venda_item_id: n(item.id), quantidade: 1 }]), 'dinheiro', 'De novo'])
    ).rejects.toThrow(/inválida/)
  })

  it('venda com devolução não pode ser cancelada', async () => {
    const id = await pedido(op, [{ produto_id: cerveja, quantidade: 2 }])
    await finalizar(op, id, [{ forma: 'pix', valor_centavos: 2000 }])
    const [item] = await b.admin<{ id: string }>('select id from venda_itens where venda_id = $1', [id])
    await b.rpc(gerente, 'registrar_devolucao', [id, JSON.stringify([{ venda_item_id: n(item.id), quantidade: 1 }]), 'pix', 'Uma lata'])
    await expect(b.rpc(gerente, 'cancelar_venda', [id, 'Desistiu'])).rejects.toThrow(/devolução registrada/)
  })

  it('usuário desativado com venda offline pendente: o próprio não envia, o gerente envia', async () => {
    const ex = await b.criarUsuario('operador', 'ex')
    await b.admin(`update perfis set ativo = false where id = $1`, [ex])
    const args = [randomUUID(), caixa, JSON.stringify([{ produto_id: cerveja, quantidade: 1, preco_unitario_centavos: 1000 }]),
      JSON.stringify([{ forma: 'pix', valor_centavos: 1000 }]), 0, null, null, new Date().toISOString(), ex, null]
    await expect(b.rpc(ex, 'registrar_venda_offline', args)).rejects.toThrow(/sem acesso/)
    const r = await b.rpc<{ venda_id: number }>(gerente, 'registrar_venda_offline', args)
    expect(n((await venda(r.venda_id)).finalizada_por === ex ? 1 : 0)).toBe(1)
  })

  it('pedido de cliente desativado ainda pode ser concluído; produto desativado não', async () => {
    const [c] = await b.como<{ id: number }>(op, `insert into clientes (nome) values ('Joana') returning id`)
    const id = n(await b.rpc(op, 'salvar_pedido', [null, JSON.stringify([{ produto_id: cerveja, quantidade: 1 }]), 0, c.id, null]))
    await b.como(op, `update clientes set ativo = false where id = $1`, [c.id])
    await finalizar(op, id, [{ forma: 'pix', valor_centavos: 1000 }])
    await b.como(gerente, `update produtos set ativo = false where id = $1`, [cerveja])
    await expect(pedido(op, [{ produto_id: cerveja, quantidade: 1 }])).rejects.toThrow(/inativo/)
    await b.como(gerente, `update produtos set ativo = true where id = $1`, [cerveja])
  })

  it('quantidade absurda e valores inválidos são recusados com mensagem clara', async () => {
    const id = await pedido(op, [{ produto_id: cerveja, quantidade: 99999 }])
    await expect(finalizar(op, id, [{ forma: 'pix', valor_centavos: 99999000 }])).rejects.toThrow(/insuficiente/)
    await expect(pedido(op, [{ produto_id: cerveja, quantidade: 0 }])).rejects.toThrow(/Quantidade inválida/)
    await expect(pedido(op, [{ produto_id: cerveja, quantidade: 'abc' }])).rejects.toThrow(/Item inválido/)
    await expect(finalizar(op, id, [{ forma: 'cheque', valor_centavos: 1000 }])).rejects.toThrow(/Forma de pagamento inválida/)
  })

  it('fechar o caixa com pedido em aberto não trava nada; o pedido continua para o próximo caixa', async () => {
    const id = await pedido(op, [{ produto_id: cerveja, quantidade: 1 }])
    await b.rpc(op, 'fechar_caixa', [caixa, '{}', null])
    await expect(finalizar(op, id, [{ forma: 'pix', valor_centavos: 1000 }])).rejects.toThrow(/Abra o caixa/)
    const novo = n(await b.rpc(op, 'abrir_caixa', [0, null]))
    await finalizar(op, id, [{ forma: 'pix', valor_centavos: 1000 }])
    expect(n((await venda(id)).caixa_id)).toBe(novo)
  })
})

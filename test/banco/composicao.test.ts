import { beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { Banco } from './ambiente'

let b: Banco
let gerente: string
let operador: string
let caixa: number
const id: Record<string, number> = {}
const j = JSON.stringify

const saldo = async (n: string) => {
  const [p] = await b.admin<{ estoque: number; doses_abertas: number }>('select estoque, doses_abertas from produtos where id = $1', [id[n]])
  return [Number(p.estoque), Number(p.doses_abertas)]
}
const compor = (n: string, itens: [string, number, boolean?][], doses: number | null = null) =>
  b.rpc(gerente, 'salvar_composicao', [
    id[n],
    j(itens.map(([c, q, d]) => ({ componente_id: id[c], quantidade: q, em_doses: !!d }))),
    doses
  ])
const vender = async (itens: [string, number][]) => {
  const pedido = Number(
    await b.rpc(operador, 'salvar_pedido', [null, j(itens.map(([n, q]) => ({ produto_id: id[n], quantidade: q }))), 0, null, null])
  )
  const [v] = await b.admin<{ total_centavos: number }>('select total_centavos from vendas where id = $1', [pedido])
  await b.rpc(operador, 'finalizar_venda', [pedido, j([{ forma: 'pix', valor_centavos: Number(v.total_centavos) }]), randomUUID()])
  return pedido
}

beforeAll(async () => {
  b = await Banco.criar()
  gerente = await b.criarUsuario('gerente', 'gerente')
  operador = await b.criarUsuario('operador', 'operador')
  for (const [n, preco, custo, est] of [
    ['lata', 500, 300, 40],
    ['gin', 2800, 2000, 3],
    ['redbull', 1100, 700, 20],
    ['pack', 4400, 0, 0],
    ['combo', 8800, 0, 0],
    ['dose', 2000, 0, 0]
  ] as const) {
    const [p] = await b.como<{ id: number }>(
      gerente,
      'insert into produtos (nome, preco_centavos, custo_centavos) values ($1, $2, $3) returning id',
      [n, preco, custo]
    )
    id[n] = Number(p.id)
    if (est) await b.rpc(gerente, 'movimentar_estoque', [id[n], 'entrada', est, null, null, null])
  }
  await compor('gin', [], 10)
  await compor('pack', [['lata', 15]])
  await compor('combo', [['gin', 1], ['redbull', 4]])
  await compor('dose', [['gin', 1, true], ['redbull', 1]])
  caixa = Number(await b.rpc(operador, 'abrir_caixa', [0, null]))
})

describe('composição', () => {
  it('pack e combo baixam as latas e garrafas, com o custo dos itens', async () => {
    const v = await vender([['pack', 2], ['combo', 1], ['lata', 1]])
    expect(await saldo('lata')).toEqual([9, 0])
    expect(await saldo('gin')).toEqual([2, 0])
    expect(await saldo('redbull')).toEqual([16, 0])
    expect(await saldo('pack')).toEqual([0, 0])
    const c = await b.admin<{ c: string }>('select custo_unitario_centavos as c from venda_itens where venda_id = $1 order by produto_id', [v])
    expect(c.map((x) => Number(x.c))).toEqual([300, 4500, 4800])
    await b.rpc(gerente, 'cancelar_venda', [v, 'Desistiu'])
    expect([await saldo('lata'), await saldo('gin'), await saldo('redbull')]).toEqual([[40, 0], [3, 0], [20, 0]])
  })

  it('dose abre a garrafa, usa a que já está aberta e o cancelamento desfaz', async () => {
    const v1 = await vender([['dose', 3]])
    expect(await saldo('gin')).toEqual([2, 7])
    const v2 = await vender([['dose', 8]])
    expect(await saldo('gin')).toEqual([1, 9])
    const [it] = await b.admin<{ c: string }>('select custo_unitario_centavos as c from venda_itens where venda_id = $1', [v1])
    expect(Number(it.c)).toBe(200 + 700)
    const mov = await b.admin<{ quantidade: number; doses: number }>(
      'select quantidade, doses from movimentos_estoque where produto_id = $1 order by id desc limit 1',
      [id.gin]
    )
    expect(mov[0]).toMatchObject({ quantidade: -1, doses: -8 })
    await b.rpc(gerente, 'cancelar_venda', [v2, 'Desistiu'])
    await b.rpc(gerente, 'cancelar_venda', [v1, 'Desistiu'])
    expect(await saldo('gin')).toEqual([3, 0])
  })

  it('sem estoque dos itens a venda inteira é recusada e nada muda', async () => {
    await expect(vender([['lata', 30], ['pack', 1]])).rejects.toThrow(/Estoque insuficiente de "lata"/)
    await expect(vender([['combo', 4]])).rejects.toThrow(/Estoque insuficiente de "gin"/)
    await expect(vender([['combo', 3], ['dose', 1]])).rejects.toThrow(/disponíveis 0 dose/)
    expect([await saldo('lata'), await saldo('gin'), await saldo('redbull')]).toEqual([[40, 0], [3, 0], [20, 0]])
  })

  it('devolução parcial usa a composição gravada na venda, mesmo se ela mudou depois', async () => {
    const v = await vender([['combo', 2]])
    await compor('combo', [['gin', 1], ['redbull', 2]])
    const [item] = await b.admin<{ id: number }>('select id from venda_itens where venda_id = $1', [v])
    await b.rpc(gerente, 'registrar_devolucao', [v, j([{ venda_item_id: item.id, quantidade: 1 }]), 'pix', 'Errado'])
    expect([await saldo('gin'), await saldo('redbull')]).toEqual([[2, 0], [16, 0]])
    await compor('combo', [['gin', 1], ['redbull', 4]])
  })

  it('venda sem internet além do estoque fica negativa em doses e é sinalizada', async () => {
    const r = await b.rpc<{ venda_id: number; divergencias: { estoque_negativo: unknown[] } }>(operador, 'registrar_venda_offline', [
      randomUUID(), caixa, j([{ produto_id: id.dose, quantidade: 23, preco_unitario_centavos: 2000 }]),
      j([{ forma: 'pix', valor_centavos: 46000 }]), 0, null, null, new Date().toISOString(), null, null
    ])
    expect(await saldo('gin')).toEqual([-1, 7])
    expect(r.divergencias.estoque_negativo).toHaveLength(1)
    await b.rpc(gerente, 'cancelar_venda', [r.venda_id, 'Teste'])
    expect(await saldo('gin')).toEqual([2, 0])
  })

  it('gerente corrige as doses da garrafa aberta', async () => {
    const ajustar = (quem: string, n: number, motivo = 'Dose mais cheia') => b.rpc(quem, 'ajustar_garrafa_aberta', [id.gin, n, motivo])
    await ajustar(gerente, 6)
    expect(await saldo('gin')).toEqual([2, 6])
    await ajustar(gerente, 0)
    expect(await saldo('gin')).toEqual([2, 0])
    await expect(ajustar(gerente, 10)).rejects.toThrow(/0 a 9 doses/)
    await expect(ajustar(gerente, 3, '')).rejects.toThrow(/motivo/)
    await expect(ajustar(operador, 3)).rejects.toThrow(/Permissão/)
  })

  it('regras do cadastro', async () => {
    await expect(b.rpc(operador, 'salvar_composicao', [id.pack, '[]', null])).rejects.toThrow(/Permissão/)
    await expect(compor('gin', [['lata', 1]])).rejects.toThrow(/faz parte de outro produto/)
    await expect(compor('pack', [['combo', 1]])).rejects.toThrow(/também é composto/)
    await expect(compor('pack', [['lata', 1], ['lata', 2]])).rejects.toThrow(/repetido/)
    await expect(compor('pack', [['lata', 0]])).rejects.toThrow(/Quantidade inválida/)
    await expect(compor('pack', [['lata', 1, true]])).rejects.toThrow(/quantas doses rende/)
    await expect(compor('gin', [], null)).rejects.toThrow(/usado em doses/)
    await expect(b.rpc(gerente, 'movimentar_estoque', [id.pack, 'entrada', 1, null, null, null])).rejects.toThrow(/vem dos itens/)
    await expect(b.como(gerente, 'delete from produto_componentes')).rejects.toThrow(/permission denied/)
    await expect(b.como(gerente, 'update produtos set doses_por_unidade = 5 where id = $1', [id.gin])).rejects.toThrow(/permission denied/)
    // erro no meio não apaga a composição anterior
    expect(await b.como(operador, 'select quantidade from produto_componentes where produto_id = $1', [id.pack])).toEqual([{ quantidade: 15 }])
    const baixo = await b.como<{ produto_id: number }>(gerente, 'select * from rel_estoque_baixo()')
    expect(baixo).toEqual([])
  })
})

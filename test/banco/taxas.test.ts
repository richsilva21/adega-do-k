import { beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { Banco } from './ambiente'

let b: Banco
let admin: string
let gerente: string
let operador: string
let vinho: number
let caixa: number

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
const n = (v: unknown) => Number(v)

async function vender(itens: { produto_id: number; quantidade: number }[], pagamentos: { forma: string; valor_centavos: number }[]) {
  const id = Number(await b.rpc(operador, 'salvar_pedido', [null, JSON.stringify(itens), 0, null, null]))
  await b.rpc(operador, 'finalizar_venda', [id, JSON.stringify(pagamentos), randomUUID()])
  return id
}

async function resultado(id: number) {
  const [r] = await b.como<Record<string, string>>(gerente, 'select * from vendas_resultado where venda_id = $1', [id])
  return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'boolean' ? v : n(v)]))
}

beforeAll(async () => {
  b = await Banco.criar()
  admin = await b.criarUsuario('admin', 'admin')
  gerente = await b.criarUsuario('gerente', 'gerente')
  operador = await b.criarUsuario('operador', 'operador')
  const [p] = await b.como<{ id: number }>(
    gerente,
    `insert into produtos (nome, custo_centavos, preco_centavos) values ('Vinho', 3000, 10000) returning id`
  )
  vinho = Number(p.id)
  await b.rpc(gerente, 'movimentar_estoque', [vinho, 'entrada', 50, null, null, null])
  caixa = Number(await b.rpc(operador, 'abrir_caixa', [0, null]))
})

describe('taxas da maquininha', () => {
  it('só o administrador configura; valores validados; dinheiro sem taxa', async () => {
    expect(await b.como(gerente, `update taxas_pagamento set percentual = 1 where forma = 'debito' returning forma`)).toEqual([])
    await b.como(admin, `update taxas_pagamento set percentual = 1.99, fixo_centavos = 0 where forma = 'debito'`)
    await b.como(admin, `update taxas_pagamento set percentual = 4.98, fixo_centavos = 40 where forma = 'credito'`)
    await b.como(admin, `update taxas_pagamento set percentual = 0.99 where forma = 'pix'`)
    await expect(b.como(admin, `update taxas_pagamento set percentual = 50 where forma = 'debito'`)).rejects.toThrow(/check/)
    await expect(b.como(admin, `update taxas_pagamento set percentual = 1 where forma = 'dinheiro'`)).rejects.toThrow(/check/)
    await expect(b.como(admin, `delete from taxas_pagamento where forma = 'pix'`)).rejects.toThrow(/permission denied/)
    const aud = await b.como<{ acao: string }>(admin, `select acao from auditoria where entidade = 'taxas_pagamento'`)
    expect(aud.length).toBe(3)
  })

  it('grava a taxa em cada pagamento e calcula líquido e lucro da venda', async () => {
    // R$ 100 no crédito: 4,98% + R$ 0,40 = 4,98 + 0,40 = R$ 5,38
    const id = await vender([{ produto_id: vinho, quantidade: 1 }], [{ forma: 'credito', valor_centavos: 10000 }])
    const [pg] = await b.admin<Record<string, string>>('select * from venda_pagamentos where venda_id = $1', [id])
    expect([n(pg.taxa_percentual), n(pg.taxa_fixa_centavos), n(pg.taxa_centavos)]).toEqual([4.98, 40, 538])
    expect(await resultado(id)).toMatchObject({
      total_centavos: 10000,
      taxas_centavos: 538,
      liquido_centavos: 9462,
      custo_centavos: 3000,
      lucro_centavos: 6462,
      custo_estimado: false
    })
  })

  it('pagamento misto: taxa só na parte do cartão/Pix; dinheiro sem taxa', async () => {
    // 2 garrafas = R$ 200: R$ 120 dinheiro (troco 20 -> 100 efetivo) + R$ 50 débito + R$ 50 Pix
    const id = await vender(
      [{ produto_id: vinho, quantidade: 2 }],
      [
        { forma: 'dinheiro', valor_centavos: 12000 },
        { forma: 'debito', valor_centavos: 5000 },
        { forma: 'pix', valor_centavos: 5000 }
      ]
    )
    // débito 1,99% de 50 = 0,995 -> 1,00 ; Pix 0,99% de 50 = 0,495 -> 0,50
    expect(await resultado(id)).toMatchObject({ taxas_centavos: 150, liquido_centavos: 19850, lucro_centavos: 13850 })
  })

  it('mudar a taxa ou o custo depois não altera vendas antigas', async () => {
    const id = await vender([{ produto_id: vinho, quantidade: 1 }], [{ forma: 'credito', valor_centavos: 10000 }])
    await b.como(admin, `update taxas_pagamento set percentual = 10, fixo_centavos = 0 where forma = 'credito'`)
    await b.como(gerente, `update produtos set custo_centavos = 9000 where id = $1`, [vinho])
    expect(await resultado(id)).toMatchObject({ taxas_centavos: 538, custo_centavos: 3000, lucro_centavos: 6462 })
    // venda nova usa os valores novos
    const nova = await vender([{ produto_id: vinho, quantidade: 1 }], [{ forma: 'credito', valor_centavos: 10000 }])
    expect(await resultado(nova)).toMatchObject({ taxas_centavos: 1000, custo_centavos: 9000, lucro_centavos: 0 })
    await b.como(gerente, `update produtos set custo_centavos = 3000 where id = $1`, [vinho])
    await b.como(admin, `update taxas_pagamento set percentual = 4.98, fixo_centavos = 40 where forma = 'credito'`)
  })

  it('venda offline também grava taxa e custo', async () => {
    const r = await b.rpc<{ venda_id: number }>(operador, 'registrar_venda_offline', [
      randomUUID(), caixa,
      JSON.stringify([{ produto_id: vinho, quantidade: 1, preco_unitario_centavos: 10000 }]),
      JSON.stringify([{ forma: 'credito', valor_centavos: 10000 }]),
      0, null, null, new Date().toISOString(), null, null
    ])
    expect(await resultado(r.venda_id)).toMatchObject({ taxas_centavos: 538, custo_centavos: 3000 })
  })

  it('devolução reduz o líquido; a taxa não volta; custo só sai se o item voltou ao estoque', async () => {
    const id = await vender([{ produto_id: vinho, quantidade: 2 }], [{ forma: 'credito', valor_centavos: 20000 }])
    // taxa: 4,98% de 200 = 9,96 + 0,40 = 10,36
    const [item] = await b.admin<{ id: string }>('select id from venda_itens where venda_id = $1', [id])
    await b.rpc(gerente, 'registrar_devolucao', [
      id, JSON.stringify([{ venda_item_id: Number(item.id), quantidade: 1, retorna_estoque: true }]), 'credito', 'Rolha'
    ])
    // devolvido 100; custo de 1 garrafa (a outra voltou) = 30
    expect(await resultado(id)).toMatchObject({
      taxas_centavos: 1036,
      devolvido_centavos: 10000,
      liquido_centavos: 20000 - 10000 - 1036,
      custo_centavos: 3000,
      lucro_centavos: 20000 - 10000 - 1036 - 3000
    })
  })

  it('relatórios de resultado e formas de pagamento mostram taxas e líquido', async () => {
    await expect(b.rpc(operador, 'rel_resultado', [hoje(), hoje()])).rejects.toThrow(/Permissão/)
    const [dia] = await b.como<Record<string, string>>(gerente, 'select * from rel_resultado($1, $1)', [hoje()])
    const soma = await b.como<Record<string, string>>(
      gerente,
      'select sum(total_centavos) t, sum(taxas_centavos) tx, sum(liquido_centavos) l, sum(lucro_centavos) lu from vendas_resultado'
    )
    expect([n(dia.bruto_centavos), n(dia.taxas_centavos), n(dia.liquido_centavos), n(dia.lucro_centavos)]).toEqual([
      n(soma[0].t), n(soma[0].tx), n(soma[0].l), n(soma[0].lu)
    ])
    expect(n(dia.liquido_centavos)).toBe(n(dia.bruto_centavos) - n(dia.devolvido_centavos) - n(dia.taxas_centavos))

    const formas = await b.como<Record<string, string>>(gerente, 'select * from rel_formas_pagamento($1, $1)', [hoje()])
    const cred = formas.find((f) => f.forma === 'credito')!
    expect(n(cred.taxas_centavos)).toBeGreaterThan(0)
    expect(n(cred.liquido_centavos)).toBe(n(cred.recebido_centavos) - n(cred.devolvido_centavos) - n(cred.taxas_centavos))
    const din = formas.find((f) => f.forma === 'dinheiro')!
    expect(n(din.taxas_centavos)).toBe(0)
  })

  it('operador vê o resultado das vendas (taxas), sem acesso a alterar taxas', async () => {
    const linhas = await b.como(operador, 'select * from vendas_resultado')
    expect(linhas.length).toBeGreaterThan(0)
    expect(await b.como(operador, `update taxas_pagamento set percentual = 0 where forma = 'credito' returning forma`)).toEqual([])
  })
})

/**
 * Simulação de dois dias de loja, com vários atendentes, e checagem de que
 * estoque, caixa e relatórios batem entre si no final.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { Banco } from './ambiente'

let b: Banco
let admin: string
let gerente: string
let ana: string // operadora
let beto: string // operador
const P: Record<string, number> = {}
let caixa1: number
let caixa2: number
const vendasDia1: number[] = []

const n = (v: unknown) => Number(v)
const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })

async function vender(quem: string, itens: [string, number][], pagamentos: [string, number][], desconto = 0) {
  const id = n(
    await b.rpc(quem, 'salvar_pedido', [
      null,
      JSON.stringify(itens.map(([p, q]) => ({ produto_id: P[p], quantidade: q }))),
      desconto,
      null,
      null
    ])
  )
  await b.rpc(quem, 'finalizar_venda', [
    id,
    JSON.stringify(pagamentos.map(([forma, valor_centavos]) => ({ forma, valor_centavos }))),
    randomUUID()
  ])
  return id
}

async function estoque(nome: string) {
  return (await b.admin<{ estoque: number }>('select estoque from produtos where id = $1', [P[nome]]))[0].estoque
}

beforeAll(async () => {
  b = await Banco.criar()
  admin = await b.criarUsuario('admin', 'admin')
  gerente = await b.criarUsuario('gerente', 'gerente')
  ana = await b.criarUsuario('operador', 'ana')
  beto = await b.criarUsuario('operador', 'beto')

  await b.como(admin, `update taxas_pagamento set percentual = 1.99 where forma = 'debito'`)
  await b.como(admin, `update taxas_pagamento set percentual = 4.98, fixo_centavos = 40 where forma = 'credito'`)

  const [cat] = await b.como<{ id: number }>(gerente, `insert into categorias (nome) values ('Cervejas') returning id`)
  const cadastrar = async (nome: string, custo: number, preco: number, qtd: number, cod: string) => {
    const [p] = await b.como<{ id: number }>(
      gerente,
      `insert into produtos (nome, categoria_id, codigo_barras, custo_centavos, preco_centavos, estoque_minimo)
       values ($1, $2, $3, $4, $5, 5) returning id`,
      [nome, cat.id, cod, custo, preco]
    )
    P[nome] = n(p.id)
    await b.rpc(gerente, 'movimentar_estoque', [P[nome], 'entrada', qtd, 'NF 1', custo, null])
  }
  await cadastrar('Heineken 350', 420, 790, 48, '7891')
  await cadastrar('Vinho Casillero', 3500, 6990, 12, '7892')
  await cadastrar('Gelo 5kg', 600, 1500, 10, '7893')
  await cadastrar('Vodka Absolut', 7000, 12990, 3, '7894')
})

describe('dia 1', () => {
  it('abre o caixa com troco e faz suprimento', async () => {
    caixa1 = n(await b.rpc(ana, 'abrir_caixa', [20000, 'Troco do cofre']))
    await b.rpc(ana, 'movimentar_caixa', ['suprimento', 5000, 'Mais moedas', null])
  })

  it('vendas variadas de dois atendentes', async () => {
    // 1) Ana: 6 Heineken (47,40) em dinheiro 50,00 -> troco 2,60
    vendasDia1.push(await vender(ana, [['Heineken 350', 6]], [['dinheiro', 5000]]))
    // 2) Beto: vinho + gelo (84,90) no crédito
    vendasDia1.push(await vender(beto, [['Vinho Casillero', 1], ['Gelo 5kg', 1]], [['credito', 8490]]))
    // 3) Ana: vodka com 10% de desconto (12,99 -> 11,69) no débito
    vendasDia1.push(await vender(ana, [['Vodka Absolut', 1]], [['debito', 11691]], 1299))
    // 4) Beto: 12 Heineken (94,80) misto: 50 Pix + 44,80 dinheiro
    vendasDia1.push(await vender(beto, [['Heineken 350', 12]], [['pix', 5000], ['dinheiro', 4480]]))
  })

  it('pedido salvo por Ana e concluído por Beto mais tarde', async () => {
    const pedido = n(
      await b.rpc(ana, 'salvar_pedido', [null, JSON.stringify([{ produto_id: P['Gelo 5kg'], quantidade: 2 }]), 0, null, 'Cliente volta às 20h'])
    )
    await b.rpc(beto, 'salvar_pedido', [
      pedido,
      JSON.stringify([{ produto_id: P['Gelo 5kg'], quantidade: 2 }, { produto_id: P['Heineken 350'], quantidade: 6 }]),
      0, null, 'Cliente volta às 20h'
    ])
    await b.rpc(beto, 'finalizar_venda', [pedido, JSON.stringify([{ forma: 'pix', valor_centavos: 7740 }]), randomUUID()])
    vendasDia1.push(pedido)
  })

  it('operador não passa do desconto; não vende o que não tem', async () => {
    await expect(
      b.rpc(ana, 'salvar_pedido', [null, JSON.stringify([{ produto_id: P['Vinho Casillero'], quantidade: 1 }]), 2000, null, null])
    ).rejects.toThrow(/exige um gerente/)
    const id = n(await b.rpc(ana, 'salvar_pedido', [null, JSON.stringify([{ produto_id: P['Vodka Absolut'], quantidade: 5 }]), 0, null, null]))
    await expect(
      b.rpc(ana, 'finalizar_venda', [id, JSON.stringify([{ forma: 'pix', valor_centavos: 64950 }]), randomUUID()])
    ).rejects.toThrow(/insuficiente/)
    await b.rpc(ana, 'cancelar_venda', [id, 'Sem estoque'])
  })

  it('venda errada é cancelada pelo gerente (estoque volta)', async () => {
    const id = await vender(beto, [['Gelo 5kg', 3]], [['dinheiro', 4500]])
    await b.rpc(gerente, 'cancelar_venda', [id, 'Lançado em duplicidade'])
  })

  it('duas vendas feitas sem internet chegam depois (uma com preço antigo)', async () => {
    await b.como(gerente, `update produtos set preco_centavos = 850 where id = $1`, [P['Heineken 350']])
    // o computador sem internet ainda tinha o preço antigo (7,90)
    const r1 = await b.rpc<{ venda_id: number; divergencias: Record<string, unknown> }>(ana, 'registrar_venda_offline', [
      randomUUID(), caixa1,
      JSON.stringify([{ produto_id: P['Heineken 350'], quantidade: 6, preco_unitario_centavos: 790 }]),
      JSON.stringify([{ forma: 'dinheiro', valor_centavos: 5000 }]),
      0, null, null, new Date(Date.now() - 2 * 60_000).toISOString(), null, null
    ])
    expect(r1.divergencias).toHaveProperty('precos_diferentes')
    vendasDia1.push(n(r1.venda_id))
    const r2 = await b.rpc<{ venda_id: number }>(ana, 'registrar_venda_offline', [
      randomUUID(), caixa1,
      JSON.stringify([{ produto_id: P['Vodka Absolut'], quantidade: 1, preco_unitario_centavos: 12990 }]),
      JSON.stringify([{ forma: 'credito', valor_centavos: 12990 }]),
      0, null, null, new Date(Date.now() - 60_000).toISOString(), null, null
    ])
    vendasDia1.push(n(r2.venda_id))
  })

  it('devolução no mesmo dia e sangria', async () => {
    const venda = vendasDia1[0] // 6 Heineken em dinheiro
    const [item] = await b.admin<{ id: string }>('select id from venda_itens where venda_id = $1', [venda])
    await b.rpc(gerente, 'registrar_devolucao', [
      venda, JSON.stringify([{ venda_item_id: n(item.id), quantidade: 2, retorna_estoque: false }]), 'dinheiro', 'Latas amassadas'
    ])
    await b.rpc(gerente, 'movimentar_caixa', ['sangria', 10000, 'Depósito', null])
  })

  it('estoque confere com os movimentos', async () => {
    // Heineken: 48 - 6 - 12 - 6 (pedido) - 6 (offline) = 18 (devolução sem retorno ao estoque)
    expect(await estoque('Heineken 350')).toBe(18)
    // Vinho 12 - 1 = 11 ; Gelo 10 - 1 - 2 - 3 + 3 (cancelada) = 7 ; Vodka 3 - 1 - 1 = 1
    expect(await estoque('Vinho Casillero')).toBe(11)
    expect(await estoque('Gelo 5kg')).toBe(7)
    expect(await estoque('Vodka Absolut')).toBe(1)
    // invariante: saldo = soma dos movimentos = último saldo registrado
    const inv = await b.admin<{ id: string; estoque: number; soma: string; ultimo: number }>(`
      select p.id, p.estoque,
             (select sum(quantidade) from movimentos_estoque m where m.produto_id = p.id) as soma,
             (select estoque_resultante from movimentos_estoque m where m.produto_id = p.id order by id desc limit 1) as ultimo
        from produtos p`)
    for (const r of inv) {
      expect(n(r.soma)).toBe(r.estoque)
      expect(r.ultimo).toBe(r.estoque)
    }
  })

  it('fecha o caixa: esperado por forma confere com a conta à mão', async () => {
    const resumo = await b.rpc<{ esperado: Record<string, number> }>(ana, 'resumo_caixa', [null])
    // dinheiro: 200 + 50 (supr.) + (50 - 2,60) + 44,80 + (50 - 2,60 offline) - 15,80 (devolução: 2 x 7,90) - 100 (sangria)
    //         = 273,80 (a venda cancelada não entra)
    expect(resumo.esperado).toEqual({ dinheiro: 27380, debito: 11691, credito: 8490 + 12990, pix: 5000 + 7740 })
    const r = await b.rpc<{ conferencia: { forma: string; diferenca_centavos: number }[] }>(beto, 'fechar_caixa', [
      caixa1, JSON.stringify({ dinheiro: 27340, debito: 11691, credito: 21480, pix: 12740 }), 'Faltaram 40 centavos'
    ])
    const dif = Object.fromEntries(r.conferencia.map((c) => [c.forma, n(c.diferenca_centavos)]))
    expect(dif).toEqual({ dinheiro: -40, debito: 0, credito: 0, pix: 0 })
  })

  it('relatórios batem entre si', async () => {
    const [dia] = await b.como<Record<string, string>>(gerente, 'select * from rel_vendas_periodo($1, $1)', [hoje()])
    const [res] = await b.como<Record<string, string>>(gerente, 'select * from rel_resultado($1, $1)', [hoje()])
    const formas = await b.como<Record<string, string>>(gerente, 'select * from rel_formas_pagamento($1, $1)', [hoje()])
    const totalFormasLiquidoSemTaxa = formas.reduce(
      (s, f) => s + n(f.recebido_centavos) - n(f.troco_centavos), 0)
    // vendido nas formas (recebido - troco) = total vendido
    expect(totalFormasLiquidoSemTaxa).toBe(n(dia.total_centavos))
    expect(n(res.bruto_centavos)).toBe(n(dia.total_centavos))
    expect(n(res.vendas)).toBe(n(dia.vendas))
    expect(n(dia.vendas)).toBe(vendasDia1.length)
    // taxas no resultado = taxas nas formas
    expect(n(res.taxas_centavos)).toBe(formas.reduce((s, f) => s + n(f.taxas_centavos), 0))
    // líquido = bruto - devoluções - taxas
    expect(n(res.liquido_centavos)).toBe(n(res.bruto_centavos) - n(res.devolvido_centavos) - n(res.taxas_centavos))
    // devoluções iguais nos dois relatórios
    expect(n(res.devolvido_centavos)).toBe(n(dia.devolvido_centavos))
    // fechamento registrado
    const fech = await b.como<Record<string, string>>(gerente, 'select * from rel_fechamentos($1, $1)', [hoje()])
    expect(n(fech[0].diferenca_centavos)).toBe(-40)
  })
})

describe('dia 2', () => {
  it('cliente volta com vinho do dia anterior: não cancela, faz devolução no caixa novo', async () => {
    caixa2 = n(await b.rpc(beto, 'abrir_caixa', [20000, null]))
    const vendaVinho = vendasDia1[1] // vinho + gelo no crédito
    await expect(b.rpc(gerente, 'cancelar_venda', [vendaVinho, 'Cliente desistiu'])).rejects.toThrow(/devolução/)
    const [item] = await b.admin<{ id: string }>(
      'select id from venda_itens where venda_id = $1 and produto_id = $2', [vendaVinho, P['Vinho Casillero']])
    await b.rpc(gerente, 'registrar_devolucao', [
      vendaVinho, JSON.stringify([{ venda_item_id: n(item.id), quantidade: 1, retorna_estoque: true }]), 'credito', 'Vinho errado'
    ])
    expect(await estoque('Vinho Casillero')).toBe(12)
    const resumo = await b.rpc<{ esperado: Record<string, number> }>(beto, 'resumo_caixa', [null])
    expect(resumo.esperado.credito).toBe(-6990)
  })

  it('venda offline que chega depois do caixa fechado é aceita e sinalizada', async () => {
    const r = await b.rpc<{ divergencias: Record<string, unknown> }>(ana, 'registrar_venda_offline', [
      randomUUID(), caixa1,
      JSON.stringify([{ produto_id: P['Gelo 5kg'], quantidade: 1, preco_unitario_centavos: 1500 }]),
      JSON.stringify([{ forma: 'dinheiro', valor_centavos: 1500 }]),
      0, null, null, new Date(Date.now() - 30_000).toISOString(), null, null
    ])
    expect(r.divergencias).toMatchObject({ caixa_ja_fechado: true })
  })

  it('reposição: estoque baixo aparece e some depois da entrada', async () => {
    const baixo = async () => (await b.como<{ nome: string }>(ana, 'select nome from rel_estoque_baixo()')).map((x) => x.nome)
    expect(await baixo()).toContain('Vodka Absolut')
    await b.rpc(gerente, 'movimentar_estoque', [P['Vodka Absolut'], 'entrada', 6, 'NF 2', 7100, null])
    expect(await baixo()).not.toContain('Vodka Absolut')
  })
})

import { beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { Banco } from './ambiente'

let b: Banco
let gerente: string
let operador: string
let outroOperador: string
let vinho: number
let caixa: number

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })

interface Resultado {
  venda_id?: number
  movimento_id?: number
  repetida: boolean
  divergencias: Record<string, unknown>
}

function venda(chave: string, extra: Record<string, unknown> = {}) {
  const base = {
    p_chave: chave,
    p_caixa_id: caixa,
    p_itens: JSON.stringify([{ produto_id: vinho, quantidade: 1, preco_unitario_centavos: 5000 }]),
    p_pagamentos: JSON.stringify([{ forma: 'dinheiro', valor_centavos: 5000 }]),
    p_desconto_centavos: 0,
    p_cliente_id: null,
    p_observacao: null,
    p_realizada_em: new Date().toISOString(),
    p_operador_id: null,
    p_pedido_id: null
  }
  const a = { ...base, ...extra }
  return [
    a.p_chave, a.p_caixa_id, a.p_itens, a.p_pagamentos, a.p_desconto_centavos, a.p_cliente_id,
    a.p_observacao, a.p_realizada_em, a.p_operador_id, a.p_pedido_id
  ]
}

const estoque = async (id: number) =>
  (await b.admin<{ estoque: number }>('select estoque from produtos where id = $1', [id]))[0].estoque

beforeAll(async () => {
  b = await Banco.criar()
  gerente = await b.criarUsuario('gerente', 'gerente')
  operador = await b.criarUsuario('operador', 'operador')
  outroOperador = await b.criarUsuario('operador', 'operador2')
  const [p] = await b.como<{ id: number }>(
    gerente,
    `insert into produtos (nome, preco_centavos, estoque_minimo) values ('Vinho', 5000, 1) returning id`
  )
  vinho = Number(p.id)
  await b.rpc(gerente, 'movimentar_estoque', [vinho, 'entrada', 2, null, null, null])
  caixa = Number(await b.rpc(operador, 'abrir_caixa', [10000, null]))
})

describe('vendas offline', () => {
  it('registra a venda com data informada, origem offline e é idempotente', async () => {
    const chave = randomUUID()
    const quando = new Date(Date.now() - 5 * 60_000).toISOString()
    const r1 = await b.rpc<Resultado>(operador, 'registrar_venda_offline', venda(chave, { p_realizada_em: quando }))
    expect(r1.repetida).toBe(false)
    expect(r1.divergencias).toEqual({})
    const r2 = await b.rpc<Resultado>(operador, 'registrar_venda_offline', venda(chave))
    expect(r2).toMatchObject({ venda_id: r1.venda_id, repetida: true })
    const [v] = await b.admin<Record<string, string>>('select * from vendas where id = $1', [r1.venda_id])
    expect(v.origem).toBe('offline')
    expect(v.status).toBe('finalizada')
    expect(new Date(v.finalizada_em).toISOString()).toBe(quando)
    expect(Number(v.caixa_id)).toBe(caixa)
    expect(await estoque(vinho)).toBe(1)
    expect((await b.admin('select * from vendas where chave_idempotencia = $1', [chave])).length).toBe(1)
  })

  it('não duplica quando a venda já tinha sido finalizada online com a mesma chave', async () => {
    const chave = randomUUID()
    const id = Number(
      await b.rpc(operador, 'salvar_pedido', [null, JSON.stringify([{ produto_id: vinho, quantidade: 1 }]), 0, null, null])
    )
    await b.rpc(operador, 'finalizar_venda', [id, JSON.stringify([{ forma: 'pix', valor_centavos: 5000 }]), chave])
    const r = await b.rpc<Resultado>(operador, 'registrar_venda_offline', venda(chave, { p_pedido_id: id }))
    expect(r).toMatchObject({ venda_id: id, repetida: true })
    expect(await estoque(vinho)).toBe(0)
  })

  it('aceita estoque negativo, preço diferente e desconto acima do limite, registrando divergências', async () => {
    const r = await b.rpc<Resultado>(
      operador,
      'registrar_venda_offline',
      venda(randomUUID(), {
        p_itens: JSON.stringify([{ produto_id: vinho, quantidade: 2, preco_unitario_centavos: 4500 }]),
        p_desconto_centavos: 3000,
        p_pagamentos: JSON.stringify([{ forma: 'debito', valor_centavos: 6000 }])
      })
    )
    expect(await estoque(vinho)).toBe(-2)
    expect(r.divergencias).toMatchObject({
      desconto_acima_limite: true,
      precos_diferentes: [{ produto_id: vinho, cobrado: 4500, cadastro: 5000 }],
      estoque_negativo: [{ produto_id: vinho, saldo: -2 }]
    })
  })

  it('venda online continua barrada com estoque insuficiente, mas entrada funciona sobre saldo negativo', async () => {
    const id = Number(
      await b.rpc(operador, 'salvar_pedido', [null, JSON.stringify([{ produto_id: vinho, quantidade: 1 }]), 0, null, null])
    )
    await expect(
      b.rpc(operador, 'finalizar_venda', [id, JSON.stringify([{ forma: 'pix', valor_centavos: 5000 }]), randomUUID()])
    ).rejects.toThrow(/insuficiente/)
    await b.rpc(operador, 'cancelar_venda', [id, 'teste'])
    expect(await b.rpc(gerente, 'movimentar_estoque', [vinho, 'entrada', 5, 'Reposição', null, null])).toBe(3)
  })

  it('recusa dados inválidos (pagamento insuficiente, troco em cartão, sem itens)', async () => {
    await expect(
      b.rpc(operador, 'registrar_venda_offline', venda(randomUUID(), {
        p_pagamentos: JSON.stringify([{ forma: 'pix', valor_centavos: 100 }])
      }))
    ).rejects.toThrow(/menor que o total/)
    await expect(
      b.rpc(operador, 'registrar_venda_offline', venda(randomUUID(), {
        p_pagamentos: JSON.stringify([{ forma: 'credito', valor_centavos: 9000 }])
      }))
    ).rejects.toThrow(/Troco/)
    await expect(
      b.rpc(operador, 'registrar_venda_offline', venda(randomUUID(), { p_itens: '[]' }))
    ).rejects.toThrow(/não tem itens/)
  })

  it('operador não envia venda de outro; gerente pode, mantendo o operador original', async () => {
    await expect(
      b.rpc(operador, 'registrar_venda_offline', venda(randomUUID(), { p_operador_id: outroOperador }))
    ).rejects.toThrow(/Somente gerente/)
    const r = await b.rpc<Resultado>(gerente, 'registrar_venda_offline', venda(randomUUID(), { p_operador_id: outroOperador }))
    const [v] = await b.admin<{ finalizada_por: string; criado_por: string }>(
      'select finalizada_por, criado_por from vendas where id = $1',
      [r.venda_id]
    )
    expect(v).toEqual({ finalizada_por: outroOperador, criado_por: outroOperador })
  })

  it('cancela o pedido em aberto que foi concluído offline', async () => {
    const pedido = Number(
      await b.rpc(operador, 'salvar_pedido', [null, JSON.stringify([{ produto_id: vinho, quantidade: 1 }]), 0, null, null])
    )
    const r = await b.rpc<Resultado>(operador, 'registrar_venda_offline', venda(randomUUID(), { p_pedido_id: pedido }))
    const [p] = await b.admin<{ status: string; motivo_cancelamento: string }>(
      'select status, motivo_cancelamento from vendas where id = $1',
      [pedido]
    )
    expect(p.status).toBe('cancelada')
    expect(p.motivo_cancelamento).toContain(`#${r.venda_id}`)
  })

  it('horário impossível é substituído pelo horário de envio e sinalizado', async () => {
    const r = await b.rpc<Resultado>(
      operador,
      'registrar_venda_offline',
      venda(randomUUID(), { p_realizada_em: '2020-01-01T00:00:00Z' })
    )
    expect(r.divergencias).toHaveProperty('horario_informado')
  })
})

describe('suprimento e sangria offline', () => {
  it('registra, é idempotente e sinaliza sangria acima do esperado', async () => {
    const chave = randomUUID()
    const args = [chave, caixa, 'suprimento', 2000, 'Troco extra', new Date().toISOString(), null]
    const r1 = await b.rpc<Resultado>(operador, 'registrar_movimento_caixa_offline', args)
    const r2 = await b.rpc<Resultado>(operador, 'registrar_movimento_caixa_offline', args)
    expect(r2).toMatchObject({ movimento_id: r1.movimento_id, repetida: true })
    const r3 = await b.rpc<Resultado>(operador, 'registrar_movimento_caixa_offline', [
      randomUUID(), caixa, 'sangria', 99_999_999, 'Depósito', new Date().toISOString(), null
    ])
    expect(r3.divergencias).toHaveProperty('sangria_acima_do_esperado')
  })

  it('suprimento online com chave não duplica quando reenviado offline', async () => {
    const chave = randomUUID()
    const id1 = Number(await b.rpc(operador, 'movimentar_caixa', ['suprimento', 500, 'Troco', chave]))
    const id2 = Number(await b.rpc(operador, 'movimentar_caixa', ['suprimento', 500, 'Troco', chave]))
    expect(id2).toBe(id1)
    const r = await b.rpc<Resultado>(operador, 'registrar_movimento_caixa_offline', [
      chave, caixa, 'suprimento', 500, 'Troco', new Date().toISOString(), null
    ])
    expect(r).toMatchObject({ movimento_id: id1, repetida: true })
    expect((await b.admin('select * from caixa_movimentos where chave_idempotencia = $1', [chave])).length).toBe(1)
  })

  it('operação de caixa já fechado é aceita e sinalizada', async () => {
    await b.rpc(gerente, 'fechar_caixa', [caixa, JSON.stringify({ dinheiro: 0 }), null])
    const r = await b.rpc<Resultado>(operador, 'registrar_venda_offline', venda(randomUUID()))
    expect(r.divergencias).toMatchObject({ caixa_ja_fechado: true })
    const [v] = await b.admin<{ caixa_id: string }>('select caixa_id from vendas where id = $1', [r.venda_id])
    expect(Number(v.caixa_id)).toBe(caixa)
  })
})

describe('relatório e descarte', () => {
  it('relatório lista operações offline com divergências primeiro (somente gerente)', async () => {
    await expect(b.rpc(operador, 'rel_operacoes_offline', [hoje(), hoje()])).rejects.toThrow(/Permissão/)
    const linhas = await b.como<{ tipo: string; com_divergencia: boolean }>(
      gerente,
      'select * from rel_operacoes_offline($1, $1)',
      [hoje()]
    )
    expect(linhas.length).toBeGreaterThanOrEqual(8)
    expect(linhas[0].com_divergencia).toBe(true)
    expect(linhas.some((l) => l.tipo === 'suprimento')).toBe(true)
  })

  it('descarte exige gerente e motivo e fica na auditoria', async () => {
    const chave = randomUUID()
    await expect(b.rpc(operador, 'registrar_descarte_offline', [chave, 'venda', '{}', 'Duplicada'])).rejects.toThrow(/Permissão/)
    await b.rpc(gerente, 'registrar_descarte_offline', [chave, 'venda', '{"total": 5000}', 'Venda lançada em duplicidade'])
    const aud = await b.admin<{ acao: string }>('select acao from auditoria where entidade_id = $1', [chave])
    expect(aud.map((a) => a.acao)).toEqual(['operacao_offline_descartada'])
  })

  it('funções internas não ficam expostas', async () => {
    await expect(b.rpc(operador, '_operador_offline', [null])).rejects.toThrow(/permission denied/)
    await expect(
      b.rpc(operador, '_aplicar_movimento_estoque', [vinho, 'venda', -1, operador, null, null, null, null, null, true])
    ).rejects.toThrow(/permission denied/)
  })
})

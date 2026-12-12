import { beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { Banco } from './ambiente'

let b: Banco
let gerente: string
let operador: string
let outro: string
let vinho: number

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Linha = Record<string, any>
type R = Linha & { repetida: boolean; divergencias: Linha }
const agora = (min = 0) => new Date(Date.now() + min * 60_000).toISOString()
const j = JSON.stringify
const contados = (dinheiro: number) => j({ dinheiro, debito: 0, credito: 0, pix: 0 })
const estoque = async (id = vinho) =>
  Number((await b.admin<{ estoque: number }>('select estoque from produtos where id = $1', [id]))[0].estoque)
const caixa = async (id: number) => (await b.admin<Linha>('select * from caixas where id = $1', [id]))[0]
const caixaAberto = async () => Number((await b.admin<Linha>(`select id from caixas where status = 'aberto'`))[0].id)
const abrir = (valor = 10000, quando = agora(-60), chave: string = randomUUID()) =>
  b.rpc<R>(operador, 'registrar_abertura_caixa_offline', [chave, valor, null, quando, null])
const fechar = (id: number, dinheiro: number, quando = agora()) =>
  b.rpc<R>(operador, 'registrar_fechamento_caixa_offline', [randomUUID(), id, contados(dinheiro), null, quando, null])
const vender = (cx: number, qtd = 1, quando = agora(-30)) =>
  b.rpc<R>(operador, 'registrar_venda_offline', [
    randomUUID(), cx, j([{ produto_id: vinho, quantidade: qtd, preco_unitario_centavos: 5000 }]),
    j([{ forma: 'dinheiro', valor_centavos: 5000 * qtd }]), 0, null, null, quando, null, null
  ])

beforeAll(async () => {
  b = await Banco.criar()
  gerente = await b.criarUsuario('gerente', 'gerente')
  operador = await b.criarUsuario('operador', 'operador')
  outro = await b.criarUsuario('operador', 'operador2')
  const [p] = await b.como<{ id: number }>(gerente, `insert into produtos (nome, preco_centavos) values ('Vinho', 5000) returning id`)
  vinho = Number(p.id)
  await b.rpc(gerente, 'movimentar_estoque', [vinho, 'entrada', 100, null, null, null])
})

describe('caixa aberto e fechado sem internet', () => {
  it('dia inteiro offline: abre, vende, cancela, devolve e fecha com os horários reais', async () => {
    const chave = randomUUID()
    const quando = agora(-60)
    const a = await abrir(10000, quando, chave)
    expect(a).toMatchObject({ repetida: false, divergencias: {} })
    expect(await abrir(10000, quando, chave)).toMatchObject({ repetida: true, caixa_id: a.caixa_id })
    expect(new Date((await caixa(a.caixa_id)).aberto_em).toISOString()).toBe(quando)

    const antes = await estoque()
    const v1 = await vender(a.caixa_id, 2)
    const v2 = await vender(a.caixa_id, 1)
    const c = await b.rpc<R>(gerente, 'registrar_cancelamento_offline', [randomUUID(), v2.venda_id, 'Cliente desistiu', agora(-20), null])
    expect(c.divergencias).toEqual({})
    const dev = [
      randomUUID(), v1.venda_id, a.caixa_id, j([{ indice: 0, quantidade: 1, retorna_estoque: true }]),
      'dinheiro', 'Garrafa errada', 5000, agora(-10), null
    ]
    const d = await b.rpc<R>(gerente, 'registrar_devolucao_offline', dev)
    expect(d.divergencias).toEqual({})
    expect(await b.rpc<R>(gerente, 'registrar_devolucao_offline', dev)).toMatchObject({ repetida: true, devolucao_id: d.devolucao_id })
    expect(await estoque()).toBe(antes - 1)

    expect(await fechar(a.caixa_id, 15000)).toMatchObject({ aplicado: true, divergencias: {} })
    expect((await caixa(a.caixa_id)).status).toBe('fechado')
    const [conf] = await b.admin<Linha>(`select * from caixa_conferencias where caixa_id = $1 and forma = 'dinheiro'`, [a.caixa_id])
    expect(Number(conf.esperado_centavos)).toBe(15000)
    expect(Number(conf.diferenca_centavos)).toBe(0)
  })

  it('outro computador já abriu: usa o mesmo caixa e a contagem não fecha a loja', async () => {
    const id = Number(await b.rpc(outro, 'abrir_caixa', [5000, null]))
    const a = await abrir(7000, agora(-1))
    expect(a.caixa_id).toBe(id)
    expect(a.divergencias.caixa_ja_aberto).toMatchObject({ valor_inicial_registrado: 5000, valor_inicial_contado: 7000 })
    const f = await fechar(id, 7000)
    expect(f.aplicado).toBe(false)
    expect(f.divergencias.fechamento_nao_aplicado.motivo).toBe('caixa_usado_por_outro_computador')
    expect((await caixa(id)).status).toBe('aberto')
    await b.rpc(gerente, 'fechar_caixa', [id, contados(12000), null])
    expect((await fechar(id, 1)).divergencias.fechamento_nao_aplicado.motivo).toBe('caixa_ja_fechado')
  })

  it('venda de outro computador depois da contagem impede o fechamento', async () => {
    const id = Number(await b.rpc(operador, 'abrir_caixa', [0, null]))
    const pedido = Number(await b.rpc(outro, 'salvar_pedido', [null, j([{ produto_id: vinho, quantidade: 1 }]), 0, null, null]))
    await b.rpc(outro, 'finalizar_venda', [pedido, j([{ forma: 'pix', valor_centavos: 5000 }]), randomUUID()])
    const f = await fechar(id, 0, agora(-5))
    expect(f.divergencias.fechamento_nao_aplicado.motivo).toBe('movimento_depois_da_contagem')
    expect((await caixa(id)).status).toBe('aberto')
  })
})

describe('cancelamento e devolução', () => {
  it('vale o perfil de quem fez, mesmo se um gerente enviar', async () => {
    const id = await caixaAberto()
    const v = await vender(id)
    for (const quem of [operador, gerente]) {
      await expect(
        b.rpc(quem, 'registrar_cancelamento_offline', [randomUUID(), v.venda_id, 'Tentativa', agora(), operador])
      ).rejects.toThrow(/Permissão insuficiente/)
      await expect(
        b.rpc(quem, 'registrar_devolucao_offline', [
          randomUUID(), v.venda_id, id, j([{ indice: 0, quantidade: 1 }]), 'dinheiro', 'Tentativa', null, agora(), operador
        ])
      ).rejects.toThrow(/Permissão insuficiente/)
    }
    await expect(
      b.rpc(operador, 'registrar_cancelamento_offline', [randomUUID(), v.venda_id, 'Tentativa', agora(), gerente])
    ).rejects.toThrow(/Somente gerente/)
  })

  it('venda já cancelada em outro computador não mexe no estoque de novo', async () => {
    const v = await vender(await caixaAberto())
    await b.rpc(gerente, 'cancelar_venda', [v.venda_id, 'Online primeiro'])
    const antes = await estoque()
    const r = await b.rpc<R>(gerente, 'registrar_cancelamento_offline', [randomUUID(), v.venda_id, 'Offline depois', agora(), null])
    expect(r.divergencias).toEqual({ venda_ja_cancelada: true })
    expect(await estoque()).toBe(antes)
  })

  it('não devolve mais do que resta e sinaliza reembolso acima do dinheiro do caixa', async () => {
    const id = await caixaAberto()
    const v = await vender(id, 2)
    const [e] = await b.admin<Linha>(`select esperado_centavos from _esperado_caixa($1) where forma = 'dinheiro'`, [id])
    await b.rpc(gerente, 'movimentar_caixa', ['sangria', Number(e.esperado_centavos), 'Depósito', null])
    const args = (qtd: number, indice = 0) => [
      randomUUID(), v.venda_id, id, j([{ indice, quantidade: qtd, retorna_estoque: false }]), 'dinheiro', 'Avaria', 4000, agora(), null
    ]
    await expect(b.rpc(gerente, 'registrar_devolucao_offline', args(3))).rejects.toThrow(/inválida/)
    await expect(b.rpc(gerente, 'registrar_devolucao_offline', args(1, 7))).rejects.toThrow(/não pertence/)
    const r = await b.rpc<R>(gerente, 'registrar_devolucao_offline', args(1))
    expect(r.divergencias).toMatchObject({
      reembolso_acima_do_esperado: 0,
      valor_devolvido: { entregue: 4000, calculado: 5000 }
    })
  })
})

describe('cadastros', () => {
  const salvar = (quem: string, tabela: string, id: number | null, dados: object, base: object = {}, est = 0, chave: string = randomUUID()) =>
    b.rpc<R>(quem, 'registrar_cadastro_offline', [chave, tabela, id, j(dados), j(base), est, agora(), null])

  it('cria produto com estoque inicial uma vez só e ignora colunas proibidas', async () => {
    const chave = randomUUID()
    const dados = { nome: 'Gin', preco_centavos: 9000, custo_centavos: 4000, codigo_barras: '789', estoque: 999, id: 1 }
    const r = await salvar(gerente, 'produtos', null, dados, {}, 12, chave)
    expect(await salvar(gerente, 'produtos', null, dados, {}, 12, chave)).toMatchObject({ repetida: true, id: r.id })
    expect(r.id).not.toBe(1)
    expect(await estoque(r.id)).toBe(12)
    const [p] = await b.admin<Linha>('select * from produtos where id = $1', [r.id])
    expect(p).toMatchObject({ nome: 'Gin', ativo: true, estoque_minimo: 0 })
    // mesmo código cadastrado em outro computador
    const dup = await salvar(gerente, 'produtos', null, { ...dados, nome: 'Gin Seco' }, {}, 5)
    expect(dup.id).toBe(r.id)
    expect(dup.divergencias).toMatchObject({ cadastro_ja_existia: { id: r.id }, estoque_inicial_nao_lancado: 5 })
    expect(await estoque(r.id)).toBe(12)
  })

  it('edição só muda o que foi alterado e mantém o que outro computador mudou', async () => {
    const r = await salvar(gerente, 'produtos', null, { nome: 'Rum', preco_centavos: 3000, marca: 'A' })
    await b.como(gerente, 'update produtos set preco_centavos = 3500 where id = $1', [r.id])
    const e = await salvar(gerente, 'produtos', r.id, { preco_centavos: 3200, marca: 'B' }, { preco_centavos: 3000, marca: 'A' })
    expect(e.divergencias.alterado_em_outro_computador).toEqual({ preco_centavos: { mantido: 3500, informado_offline: 3200 } })
    const [p] = await b.admin<Linha>('select preco_centavos, marca, nome from produtos where id = $1', [r.id])
    expect(p).toMatchObject({ marca: 'B', nome: 'Rum' })
    expect(Number(p.preco_centavos)).toBe(3500)
  })

  it('operador cadastra cliente, mas não produto, fornecedor, categoria nem usuário', async () => {
    expect(Number((await salvar(operador, 'clientes', null, { nome: 'Ana', telefone: '11' })).id)).toBeGreaterThan(0)
    for (const t of ['produtos', 'fornecedores', 'categorias']) {
      await expect(salvar(operador, t, null, { nome: 'X', preco_centavos: 1 })).rejects.toThrow(/Permissão insuficiente/)
    }
    await expect(salvar(gerente, 'perfis', null, { nome: 'X', papel: 'admin' })).rejects.toThrow(/desconhecido/)
  })
})

describe('mesma função com internet (p_online)', () => {
  const hora = agora(-300)
  it('aplica as regras estritas, usa o horário do servidor e a chave evita repetição pela fila', async () => {
    const aberto = await caixaAberto()
    await expect(
      b.rpc(operador, 'registrar_abertura_caixa_offline', [randomUUID(), 0, null, hora, null, true])
    ).rejects.toThrow(/Já existe um caixa aberto/)
    const v = await vender(aberto, 2)
    const dev = [randomUUID(), v.venda_id, aberto, j([{ indice: 0, quantidade: 1 }]), 'pix', 'Avaria', null, hora, null]
    const d = await b.rpc<R>(gerente, 'registrar_devolucao_offline', [...dev, true])
    // a resposta se perdeu: o programa guarda na fila e reenvia com a mesma chave
    expect(await b.rpc<R>(gerente, 'registrar_devolucao_offline', dev)).toMatchObject({ repetida: true, devolucao_id: d.devolucao_id })
    const [linha] = await b.admin<Linha>('select * from devolucoes where id = $1', [d.devolucao_id])
    expect(Date.now() - new Date(linha.criado_em).getTime()).toBeLessThan(60_000)
    await b.rpc(gerente, 'movimentar_estoque', [vinho, 'entrada', 1, null, null, null])
    const caro = [randomUUID(), v.venda_id, aberto, j([{ indice: 0, quantidade: 1 }]), 'dinheiro', 'Avaria', null, hora, null, true]
    const [e] = await b.admin<Linha>(`select esperado_centavos from _esperado_caixa($1) where forma = 'dinheiro'`, [aberto])
    if (Number(e.esperado_centavos) > 0) await b.rpc(gerente, 'movimentar_caixa', ['sangria', Number(e.esperado_centavos), 'Depósito', null])
    await expect(b.rpc(gerente, 'registrar_devolucao_offline', caro)).rejects.toThrow(/Não há dinheiro/)
    await expect(
      b.rpc(gerente, 'registrar_cadastro_offline', [randomUUID(), 'produtos', null, j({ nome: 'Y', preco_centavos: 1, codigo_barras: '789' }), '{}', 0, hora, null, true])
    ).rejects.toThrow(/codigo_barras/)
    const f = await b.rpc<R>(operador, 'registrar_fechamento_caixa_offline', [randomUUID(), aberto, contados(0), null, hora, null, true])
    expect(f.aplicado).toBe(true)
    await expect(
      b.rpc(operador, 'registrar_fechamento_caixa_offline', [randomUUID(), aberto, contados(0), null, hora, null, true])
    ).rejects.toThrow()
    const a = await b.rpc<R>(operador, 'registrar_abertura_caixa_offline', [randomUUID(), 0, null, hora, null, true])
    expect(Date.now() - new Date((await caixa(a.caixa_id)).aberto_em).getTime()).toBeLessThan(60_000)
  })
})

it('relatório mostra as novas operações e o descarte aceita os novos tipos', async () => {
  const dia = (d: number) => new Date(d).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })
  const l = await b.como<{ tipo: string }>(gerente, 'select * from rel_operacoes_offline($1, $2)', [dia(Date.now() - 864e5), dia(Date.now())])
  for (const t of ['abertura_caixa', 'fechamento_caixa', 'cancelamento', 'devolucao', 'cadastro', 'venda']) {
    expect(l.some((x) => x.tipo === t)).toBe(true)
  }
  await b.rpc(gerente, 'registrar_descarte_offline', [randomUUID(), 'cadastro', '{}', 'Duplicado'])
  await expect(b.como(gerente, 'select * from operacoes_offline')).rejects.toThrow(/permission denied/)
})

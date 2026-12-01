import { beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { Banco } from './ambiente'

let b: Banco
let admin: string
let gerente: string
let operador: string
let semPapel: string
let vinho: number
let cerveja: number

const hoje = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' })

beforeAll(async () => {
  b = await Banco.criar()
  admin = await b.criarUsuario('admin', 'admin')
  gerente = await b.criarUsuario('gerente', 'gerente')
  operador = await b.criarUsuario('operador', 'operador')
  semPapel = await b.criarUsuario(null, 'intruso')
})

describe('usuários e permissões', () => {
  it('cadastro sem papel (signup público) fica inativo e sem acesso', async () => {
    const [p] = await b.admin<{ ativo: boolean; papel: string }>('select ativo, papel from perfis where id = $1', [semPapel])
    expect(p).toEqual({ ativo: false, papel: 'operador' })
    expect(await b.como(semPapel, 'select * from perfis')).toEqual([])
    await expect(b.rpc(semPapel, 'abrir_caixa', [0])).rejects.toThrow(/sem acesso/)
  })

  it('anon não lê nada', async () => {
    await expect(b.como(null, 'select * from produtos')).rejects.toThrow(/permission denied/)
  })

  it('operador não cadastra produto; gerente sim', async () => {
    await expect(
      b.como(operador, `insert into produtos (nome, preco_centavos) values ('X', 100)`)
    ).rejects.toThrow(/row-level security/)
    const [c] = await b.como<{ id: number }>(gerente, `insert into categorias (nome) values ('Vinhos') returning id`)
    const [p1] = await b.como<{ id: number }>(
      gerente,
      `insert into produtos (nome, categoria_id, marca, codigo_barras, custo_centavos, preco_centavos, estoque_minimo)
       values ('Vinho Tinto 750ml', $1, 'Casa', '7890000000011', 2500, 4990, 5) returning id`,
      [c.id]
    )
    const [p2] = await b.como<{ id: number }>(
      gerente,
      `insert into produtos (nome, custo_centavos, preco_centavos, estoque_minimo)
       values ('Cerveja Lata', 300, 650, 24) returning id`
    )
    vinho = Number(p1.id)
    cerveja = Number(p2.id)
  })

  it('ninguém altera o saldo de estoque diretamente', async () => {
    await expect(b.como(gerente, 'update produtos set estoque = 999 where id = $1', [vinho])).rejects.toThrow(
      /permission denied/
    )
    await expect(
      b.como(gerente, `insert into produtos (nome, preco_centavos, estoque) values ('Y', 1, 50)`)
    ).rejects.toThrow(/permission denied/)
  })

  it('auditoria só para admin e promover_primeiro_admin não é exposto', async () => {
    expect((await b.como(gerente, 'select * from auditoria')).length).toBe(0)
    expect((await b.como(admin, 'select * from auditoria')).length).toBeGreaterThan(0)
    await expect(b.rpc(admin, 'promover_primeiro_admin', ['x@y'])).rejects.toThrow(/permission denied/)
  })
})

describe('estoque', () => {
  it('entrada, perda e ajuste geram movimentos e saldo', async () => {
    await expect(b.rpc(operador, 'movimentar_estoque', [vinho, 'entrada', 10])).rejects.toThrow(/Permissão/)
    expect(await b.rpc(gerente, 'movimentar_estoque', [vinho, 'entrada', 20, 'NF 123', 2600, null])).toBe(20)
    expect(await b.rpc(gerente, 'movimentar_estoque', [vinho, 'perda', 2, 'Garrafa quebrada', null, null])).toBe(18)
    expect(await b.rpc(gerente, 'movimentar_estoque', [vinho, 'ajuste', 17, 'Contagem', null, null])).toBe(17)
    expect(await b.rpc(gerente, 'movimentar_estoque', [cerveja, 'entrada', 48, null, null, null])).toBe(48)
    await expect(b.rpc(gerente, 'movimentar_estoque', [vinho, 'perda', 2, '', null, null])).rejects.toThrow(/motivo/)
    await expect(b.rpc(gerente, 'movimentar_estoque', [vinho, 'perda', 100, 'teste', null, null])).rejects.toThrow(
      /insuficiente/
    )
    const [p] = await b.admin<{ custo_centavos: string }>('select custo_centavos from produtos where id = $1', [vinho])
    expect(Number(p.custo_centavos)).toBe(2600)
    const movs = await b.como(operador, 'select * from movimentos_estoque where produto_id = $1', [vinho])
    expect(movs.length).toBe(3)
  })
})

describe('caixa e vendas', () => {
  let caixa: number
  let venda1: number

  it('não vende sem caixa aberto', async () => {
    const id = await b.rpc<number>(operador, 'salvar_pedido', [null, JSON.stringify([{ produto_id: vinho, quantidade: 1 }]), 0, null, null])
    await expect(
      b.rpc(operador, 'finalizar_venda', [id, JSON.stringify([{ forma: 'pix', valor_centavos: 4990 }]), randomUUID()])
    ).rejects.toThrow(/Abra o caixa/)
    await b.rpc(operador, 'cancelar_venda', [id, 'Cliente desistiu'])
  })

  it('abre um único caixa', async () => {
    caixa = Number(await b.rpc(operador, 'abrir_caixa', [10000, 'Troco inicial']))
    await expect(b.rpc(gerente, 'abrir_caixa', [0])).rejects.toThrow(/Já existe/)
  })

  it('pedido usa o preço do cadastro e respeita limite de desconto do operador', async () => {
    const itens = JSON.stringify([
      { produto_id: vinho, quantidade: 2 },
      { produto_id: cerveja, quantidade: 6, desconto_centavos: 0 }
    ])
    // subtotal = 2*4990 + 6*650 = 13880; 10% = 1388
    await expect(b.rpc(operador, 'salvar_pedido', [null, itens, 1500, null, null])).rejects.toThrow(/exige um gerente/)
    venda1 = Number(await b.rpc(operador, 'salvar_pedido', [null, itens, 880, null, null]))
    const [v] = await b.admin<Record<string, string>>('select * from vendas where id = $1', [venda1])
    expect(Number(v.subtotal_centavos)).toBe(13880)
    expect(Number(v.total_centavos)).toBe(13000)
    // edição do pedido em aberto
    await b.rpc(operador, 'salvar_pedido', [venda1, itens, 880, null, 'mesa 2'])
    expect((await b.admin('select * from venda_itens where venda_id = $1', [venda1])).length).toBe(2)
  })

  it('finaliza com pagamento misto, troco e idempotência', async () => {
    const chave = randomUUID()
    await expect(
      b.rpc(operador, 'finalizar_venda', [venda1, JSON.stringify([{ forma: 'credito', valor_centavos: 14000 }]), chave])
    ).rejects.toThrow(/Troco só é possível em dinheiro/)
    await expect(
      b.rpc(operador, 'finalizar_venda', [venda1, JSON.stringify([{ forma: 'pix', valor_centavos: 1000 }]), chave])
    ).rejects.toThrow(/insuficiente/)
    const pag = JSON.stringify([
      { forma: 'pix', valor_centavos: 3000 },
      { forma: 'dinheiro', valor_centavos: 12000 }
    ])
    expect(Number(await b.rpc(operador, 'finalizar_venda', [venda1, pag, chave]))).toBe(venda1)
    expect(Number(await b.rpc(operador, 'finalizar_venda', [venda1, pag, chave]))).toBe(venda1) // repetição
    const [v] = await b.admin<Record<string, string>>('select * from vendas where id = $1', [venda1])
    expect(v.status).toBe('finalizada')
    expect(Number(v.troco_centavos)).toBe(2000)
    expect((await b.admin('select * from venda_pagamentos where venda_id = $1', [venda1])).length).toBe(2)
    const est = await b.admin<{ id: string; estoque: number }>('select id, estoque from produtos order by id')
    expect(est.map((e) => e.estoque)).toEqual([15, 42])
  })

  it('venda finalizada é imutável, inclusive para o dono do banco', async () => {
    await expect(b.admin('update vendas set total_centavos = 1 where id = $1', [venda1])).rejects.toThrow(/só pode ser cancelada/)
    await expect(b.admin('delete from venda_pagamentos where venda_id = $1', [venda1])).rejects.toThrow(/imutável/)
    await expect(b.admin('delete from vendas where id = $1', [venda1])).rejects.toThrow(/não podem ser excluídas/)
    await expect(b.admin('delete from auditoria')).rejects.toThrow(/imutável/)
    await expect(b.admin('update venda_itens set quantidade = 1 where venda_id = $1', [venda1])).rejects.toThrow(
      /não podem ser alterados/
    )
  })

  it('cancelamento de venda finalizada exige gerente e devolve o estoque', async () => {
    const id = Number(
      await b.rpc(operador, 'salvar_pedido', [null, JSON.stringify([{ produto_id: cerveja, quantidade: 2 }]), 0, null, null])
    )
    await b.rpc(operador, 'finalizar_venda', [id, JSON.stringify([{ forma: 'debito', valor_centavos: 1300 }]), randomUUID()])
    await expect(b.rpc(operador, 'cancelar_venda', [id, 'erro de digitação'])).rejects.toThrow(/Permissão/)
    await b.rpc(gerente, 'cancelar_venda', [id, 'erro de digitação'])
    const [p] = await b.admin<{ estoque: number }>('select estoque from produtos where id = $1', [cerveja])
    expect(p.estoque).toBe(42)
    await expect(b.rpc(gerente, 'cancelar_venda', [id, 'de novo'])).rejects.toThrow(/já está cancelada/)
  })

  it('devolução parcial proporcional ao desconto, com retorno ao estoque', async () => {
    const [item] = await b.admin<{ id: string }>(
      'select id from venda_itens where venda_id = $1 and produto_id = $2',
      [venda1, vinho]
    )
    await expect(
      b.rpc(operador, 'registrar_devolucao', [venda1, JSON.stringify([{ venda_item_id: item.id, quantidade: 1 }]), 'dinheiro', 'Rolha'])
    ).rejects.toThrow(/Permissão/)
    const dev = await b.rpc(gerente, 'registrar_devolucao', [
      venda1,
      JSON.stringify([{ venda_item_id: Number(item.id), quantidade: 1, retorna_estoque: true }]),
      'dinheiro',
      'Rolha com defeito'
    ])
    const [d] = await b.admin<{ valor_centavos: string }>('select valor_centavos from devolucoes where id = $1', [dev])
    // 4990 * (13000/13880) = 4673.6 -> 4674
    expect(Number(d.valor_centavos)).toBe(4674)
    const [p] = await b.admin<{ estoque: number }>('select estoque from produtos where id = $1', [vinho])
    expect(p.estoque).toBe(16)
    await expect(
      b.rpc(gerente, 'registrar_devolucao', [venda1, JSON.stringify([{ venda_item_id: Number(item.id), quantidade: 2 }]), 'pix', 'Outra'])
    ).rejects.toThrow(/inválida/)
  })

  it('sangria, suprimento e fechamento com conferência por forma', async () => {
    await b.rpc(operador, 'movimentar_caixa', ['suprimento', 5000, 'Reforço de troco'])
    await b.rpc(operador, 'movimentar_caixa', ['sangria', 3000, 'Depósito'])
    await expect(b.rpc(operador, 'movimentar_caixa', ['sangria', 999999, 'Demais'])).rejects.toThrow(/maior que o dinheiro/)
    const resumo = await b.rpc<{ esperado: Record<string, number> }>(operador, 'resumo_caixa', [null])
    // dinheiro: 10000 inicial + 12000 recebido - 2000 troco + 5000 - 3000 - 4674 devolução = 17326
    expect(resumo.esperado).toEqual({ dinheiro: 17326, debito: 0, credito: 0, pix: 3000 })
    const fech = await b.rpc<{ conferencia: { forma: string; diferenca_centavos: number }[] }>(operador, 'fechar_caixa', [
      caixa,
      JSON.stringify({ dinheiro: 17300, pix: 3000 }),
      'Faltaram 26 centavos'
    ])
    const dif = Object.fromEntries(fech.conferencia.map((c) => [c.forma, Number(c.diferenca_centavos)]))
    expect(dif).toEqual({ credito: 0, debito: 0, dinheiro: -26, pix: 0 })
    await expect(b.rpc(operador, 'fechar_caixa', [caixa, '{}', null])).rejects.toThrow(/já está fechado/)
    await expect(b.admin('update caixas set observacao_fechamento = $1 where id = $2', ['x', caixa])).rejects.toThrow(
      /não pode ser alterado/
    )
  })

  it('relatórios', async () => {
    await expect(b.rpc(operador, 'rel_vendas_periodo', [hoje(), hoje()])).rejects.toThrow(/Permissão/)
    const dia = await b.como<Record<string, string>>(gerente, 'select * from rel_vendas_periodo($1, $1)', [hoje()])
    expect(dia).toHaveLength(1)
    expect(Number(dia[0].vendas)).toBe(1)
    expect(Number(dia[0].canceladas)).toBe(1)
    expect(Number(dia[0].total_centavos)).toBe(13000)
    expect(Number(dia[0].devolvido_centavos)).toBe(4674)

    const top = await b.como<Record<string, string>>(gerente, 'select * from rel_produtos_mais_vendidos($1, $1, 10)', [hoje()])
    expect(top.map((t) => [t.nome, Number(t.quantidade)])).toEqual([
      ['Cerveja Lata', 6],
      ['Vinho Tinto 750ml', 2]
    ])

    const formas = await b.como<Record<string, string>>(gerente, 'select * from rel_formas_pagamento($1, $1)', [hoje()])
    const din = formas.find((f) => f.forma === 'dinheiro')!
    expect([Number(din.recebido_centavos), Number(din.troco_centavos), Number(din.liquido_centavos)]).toEqual([
      12000, 2000, 5326
    ])

    const baixo = await b.como<Record<string, string>>(operador, 'select * from rel_estoque_baixo()')
    expect(baixo.map((x) => x.nome)).toEqual([]) // vinho 16 >= 5, cerveja 42 >= 24
    await b.rpc(gerente, 'movimentar_estoque', [cerveja, 'perda', 30, 'Vencidas', null, null])
    expect((await b.como<Record<string, string>>(operador, 'select * from rel_estoque_baixo()')).map((x) => x.nome)).toEqual([
      'Cerveja Lata'
    ])

    const fech = await b.como<Record<string, string>>(gerente, 'select * from rel_fechamentos($1, $1)', [hoje()])
    expect(Number(fech[0].diferenca_centavos)).toBe(-26)

    const mov = await b.como<Record<string, string>>(gerente, 'select * from rel_movimentos_caixa($1, $1)', [hoje()])
    expect(mov.map((m) => m.tipo).sort()).toEqual(['abertura', 'devolucao', 'sangria', 'suprimento'])
  })

  it('auditoria registra as operações principais', async () => {
    const acoes = (await b.como<{ acao: string }>(admin, 'select distinct acao from auditoria')).map((a) => a.acao)
    for (const a of ['caixa_abertura', 'caixa_fechamento', 'venda_finalizada', 'venda_cancelada', 'devolucao', 'estoque_entrada', 'insert']) {
      expect(acoes).toContain(a)
    }
  })
})

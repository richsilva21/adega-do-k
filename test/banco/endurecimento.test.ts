import { beforeAll, describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { Banco } from './ambiente'

let b: Banco
let admin: string
let gerente: string
let operador: string

beforeAll(async () => {
  b = await Banco.criar()
  admin = await b.criarUsuario('admin', 'admin')
  gerente = await b.criarUsuario('gerente', 'gerente')
  operador = await b.criarUsuario('operador', 'operador')
})

describe('endurecimento', () => {
  it('recusa textos maiores que os limites das telas', async () => {
    await expect(
      b.como(operador, `insert into clientes (nome, observacoes) values ('Ana', $1)`, ['x'.repeat(1001)])
    ).rejects.toThrow(/clientes_observacoes_tam/)
    await expect(
      b.como(gerente, `insert into fornecedores (nome, telefone) values ('Dist', $1)`, ['9'.repeat(40)])
    ).rejects.toThrow(/fornecedores_telefone_tam/)
    const [c] = await b.como<{ id: number }>(operador, `insert into clientes (nome, telefone) values ('Ana', '11 99999-0000') returning id`)
    expect(c.id).toBeTruthy()
  })

  it('valida as configurações da loja', async () => {
    await expect(
      b.como(admin, `update configuracoes set valor = '"abc"' where chave = 'desconto_maximo_operador_pct'`)
    ).rejects.toThrow(/entre 0 e 100/)
    await expect(
      b.como(admin, `update configuracoes set valor = '150' where chave = 'desconto_maximo_operador_pct'`)
    ).rejects.toThrow(/entre 0 e 100/)
    await expect(b.como(admin, `update configuracoes set valor = '""' where chave = 'nome_estabelecimento'`)).rejects.toThrow(
      /nome da loja/
    )
    await b.como(admin, `update configuracoes set valor = '"Adega do K"' where chave = 'nome_estabelecimento'`)
    await b.como(admin, `update configuracoes set valor = '15' where chave = 'desconto_maximo_operador_pct'`)
    const linhas = await b.admin<{ chave: string; valor: unknown }>('select chave, valor from configuracoes order by chave')
    expect(Object.fromEntries(linhas.map((l) => [l.chave, l.valor]))).toMatchObject({
      nome_estabelecimento: 'Adega do K',
      desconto_maximo_operador_pct: 15
    })
    // o pedido do operador continua funcionando com o valor validado
    const [p] = await b.como<{ id: number }>(gerente, `insert into produtos (nome, preco_centavos) values ('Vinho', 1000) returning id`)
    await b.rpc(gerente, 'movimentar_estoque', [p.id, 'entrada', 5, null, null, null])
    const id = await b.rpc(operador, 'salvar_pedido', [null, JSON.stringify([{ produto_id: p.id, quantidade: 1 }]), 150, null, null])
    expect(Number(id)).toBeGreaterThan(0)
    // operador continua sem poder mudar configurações
    await expect(
      b.como(operador, `update configuracoes set valor = '90' where chave = 'desconto_maximo_operador_pct' returning chave`)
    ).resolves.toEqual([])
  })

  it('descarte offline valida tipo, motivo e tamanho', async () => {
    await expect(
      b.rpc(gerente, 'registrar_descarte_offline', [randomUUID(), 'qualquer', '{}', 'Duplicada'])
    ).rejects.toThrow(/Tipo de operação/)
    await expect(
      b.rpc(gerente, 'registrar_descarte_offline', [randomUUID(), 'venda', JSON.stringify({ x: 'y'.repeat(210000) }), 'Duplicada'])
    ).rejects.toThrow(/grandes demais/)
    await b.rpc(gerente, 'registrar_descarte_offline', [randomUUID(), 'venda', '{"total": 1}', 'Duplicada'])
  })
})

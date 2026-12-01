import { describe, expect, it } from 'vitest'
import { randomUUID } from 'node:crypto'
import { Banco } from './ambiente'

describe('primeiro administrador', () => {
  it('usuário criado no Auth antes das migrações ganha perfil inativo e pode ser promovido', async () => {
    const id = randomUUID()
    const b = await Banco.criar(async (db) => {
      await db.query(`insert into auth.users (id, email) values ($1, 'admin@adega.local')`, [id])
    })
    const [antes] = await b.admin<{ papel: string; ativo: boolean }>('select papel, ativo from perfis where id = $1', [id])
    expect(antes).toEqual({ papel: 'operador', ativo: false })

    await b.admin(`select public.promover_primeiro_admin('ADMIN@adega.local')`)
    const [depois] = await b.admin<{ papel: string; ativo: boolean }>('select papel, ativo from perfis where id = $1', [id])
    expect(depois).toEqual({ papel: 'admin', ativo: true })
    expect(await b.rpc(id, 'papel_atual')).toBe('admin')

    await expect(b.admin(`select public.promover_primeiro_admin('admin@adega.local')`)).rejects.toThrow(/Já existe/)
    await expect(b.admin(`select public.promover_primeiro_admin('ninguem@adega.local')`)).rejects.toThrow()
  })

  it('cria o perfil mesmo se ele estiver faltando no momento da promoção', async () => {
    const b = await Banco.criar()
    const id = randomUUID()
    await b.admin(`alter table auth.users disable trigger ao_criar_usuario`)
    await b.admin(`insert into auth.users (id, email) values ($1, 'dono@adega.local')`, [id])
    await b.admin(`alter table auth.users enable trigger ao_criar_usuario`)
    await b.admin(`select public.promover_primeiro_admin('dono@adega.local')`)
    const [p] = await b.admin<{ papel: string; ativo: boolean; login: string }>('select papel, ativo, login from perfis where id = $1', [id])
    expect(p).toEqual({ papel: 'admin', ativo: true, login: 'dono' })
  })
})

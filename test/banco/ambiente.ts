/**
 * Ambiente de teste do banco: PostgreSQL real (PGlite/WASM) com as migrações do
 * projeto aplicadas sobre um "shim" mínimo do Supabase (schema auth, papéis
 * anon/authenticated/service_role e auth.uid()).
 */
import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'

const SHIM = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
create schema auth;
grant usage on schema auth to anon, authenticated, service_role;
create table auth.users (
  id uuid primary key,
  email text unique,
  raw_app_meta_data jsonb default '{}'::jsonb,
  raw_user_meta_data jsonb default '{}'::jsonb
);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant execute on function auth.uid() to anon, authenticated, service_role;
`

export type Papel = 'admin' | 'gerente' | 'operador'

export class Banco {
  private constructor(readonly db: PGlite) {}

  static async criar(antesDasMigracoes?: (db: PGlite) => Promise<void>): Promise<Banco> {
    const db = new PGlite()
    await db.exec(SHIM)
    if (antesDasMigracoes) await antesDasMigracoes(db)
    const dir = join(__dirname, '..', '..', 'supabase', 'migrations')
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) {
      await db.exec(readFileSync(join(dir, f), 'utf8'))
    }
    return new Banco(db)
  }

  /** Cria usuário como a função admin-usuarios faria (app_metadata via chave de serviço). */
  async criarUsuario(papel: Papel | null, login = `u${Math.random().toString(36).slice(2, 8)}`) {
    const id = randomUUID()
    const meta = papel ? { papel, nome: login, login } : {}
    await this.db.query('insert into auth.users (id, email, raw_app_meta_data) values ($1, $2, $3)', [
      id,
      `${login}@teste.local`,
      JSON.stringify(meta)
    ])
    return id
  }

  /** Executa SQL como um usuário autenticado (RLS e privilégios valem). */
  async como<T = Record<string, unknown>>(usuario: string | null, sql: string, params: unknown[] = []) {
    return this.db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [usuario ?? ''])
      await tx.exec(`set local role ${usuario ? 'authenticated' : 'anon'}`)
      const r = await tx.query<T>(sql, params)
      return r.rows
    })
  }

  /** Chama uma função RPC e devolve o valor escalar. */
  async rpc<T = unknown>(usuario: string, fn: string, args: unknown[] = []): Promise<T> {
    const ph = args.map((_, i) => `$${i + 1}`).join(', ')
    const rows = await this.como<{ r: T }>(usuario, `select public.${fn}(${ph}) as r`, args)
    return rows[0].r
  }

  async admin<T = Record<string, unknown>>(sql: string, params: unknown[] = []) {
    return (await this.db.query<T>(sql, params)).rows
  }
}

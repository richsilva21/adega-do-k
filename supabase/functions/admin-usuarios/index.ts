// Supabase Edge Function (Deno): gestão de usuários pelo administrador.
// A chave de serviço (SUPABASE_SERVICE_ROLE_KEY) é injetada pelo Supabase no
// ambiente da função e NUNCA chega ao aplicativo desktop.
//
// Ações (POST JSON):
//   { "acao": "criar", "login", "email", "nome", "papel", "senha" }
//   { "acao": "atualizar", "id", "nome"?, "papel"?, "ativo"? }
//   { "acao": "redefinir_senha", "id", "senha" }
import { createClient } from 'jsr:@supabase/supabase-js@2'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!

const PAPEIS = ['admin', 'gerente', 'operador'] as const
type Papel = (typeof PAPEIS)[number]

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
}

class ErroCliente extends Error {
  constructor(msg: string, readonly status = 400) {
    super(msg)
  }
}

function resposta(corpo: unknown, status = 200) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' }
  })
}

const servico = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
})

function validarSenha(senha: unknown): string {
  if (typeof senha !== 'string' || senha.length < 8 || senha.length > 72) {
    throw new ErroCliente('A senha deve ter entre 8 e 72 caracteres.')
  }
  if (!/[A-Za-z]/.test(senha) || !/[0-9]/.test(senha)) {
    throw new ErroCliente('A senha deve conter letras e números.')
  }
  return senha
}

function validarId(id: unknown): string {
  const s = String(id ?? '')
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) {
    throw new ErroCliente('Usuário inválido.')
  }
  return s
}

function validarPapel(papel: unknown): Papel {
  if (!PAPEIS.includes(papel as Papel)) throw new ErroCliente('Perfil inválido.')
  return papel as Papel
}

function validarNome(nome: unknown): string {
  if (typeof nome !== 'string' || !nome.trim() || nome.trim().length > 120) {
    throw new ErroCliente('Informe o nome (até 120 caracteres).')
  }
  return nome.trim()
}

async function contarAdminsAtivos(excetoId?: string) {
  let q = servico.from('perfis').select('id', { count: 'exact', head: true }).eq('papel', 'admin').eq('ativo', true)
  if (excetoId) q = q.neq('id', excetoId)
  const { count, error } = await q
  if (error) throw error
  return count ?? 0
}

async function auditar(usuarioId: string, acao: string, alvo: string, detalhes: Record<string, unknown>) {
  const { error } = await servico.from('auditoria').insert({
    usuario_id: usuarioId,
    acao,
    entidade: 'perfis',
    entidade_id: alvo,
    detalhes
  })
  if (error) throw error
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS })
  if (req.method !== 'POST') return resposta({ erro: 'Método não permitido.' }, 405)

  try {
    // 1. Identifica quem chama a partir do JWT da sessão.
    const authHeader = req.headers.get('Authorization') ?? ''
    const chamador = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false }
    })
    const { data: u, error: eu } = await chamador.auth.getUser()
    if (eu || !u.user) throw new ErroCliente('Sessão inválida. Entre novamente.', 401)

    const { data: perfil, error: ep } = await servico
      .from('perfis')
      .select('id, papel, ativo')
      .eq('id', u.user.id)
      .single()
    if (ep || !perfil?.ativo || perfil.papel !== 'admin') {
      throw new ErroCliente('Somente administradores podem gerenciar usuários.', 403)
    }

    const corpo = await req.json().catch(() => {
      throw new ErroCliente('Requisição inválida.')
    })
    if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) throw new ErroCliente('Requisição inválida.')

    switch (corpo.acao) {
      case 'criar': {
        const nome = validarNome(corpo.nome)
        const papel = validarPapel(corpo.papel)
        const senha = validarSenha(corpo.senha)
        const login = String(corpo.login ?? '').trim().toLowerCase()
        const email = String(corpo.email ?? '').trim().toLowerCase()
        if (!/^[a-z0-9._-]{3,40}$/.test(login) && !login.includes('@')) {
          throw new ErroCliente('Login deve ter 3 a 40 caracteres: letras, números, ponto, hífen ou sublinhado.')
        }
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ErroCliente('E-mail inválido.')

        const { data, error } = await servico.auth.admin.createUser({
          email,
          password: senha,
          email_confirm: true,
          app_metadata: { papel, nome, login }
        })
        if (error) {
          if (/already|registered|exists/i.test(error.message)) throw new ErroCliente('Já existe um usuário com esse login/e-mail.')
          throw error
        }
        await auditar(perfil.id, 'usuario_criado', data.user.id, { login, nome, papel })
        return resposta({ id: data.user.id })
      }

      case 'atualizar': {
        const id = validarId(corpo.id)
        const { data: alvo, error: ea } = await servico.from('perfis').select('*').eq('id', id).single()
        if (ea || !alvo) throw new ErroCliente('Usuário não encontrado.', 404)

        const mudancas: Record<string, unknown> = {}
        if (corpo.nome !== undefined) mudancas.nome = validarNome(corpo.nome)
        if (corpo.papel !== undefined) mudancas.papel = validarPapel(corpo.papel)
        if (corpo.ativo !== undefined) mudancas.ativo = Boolean(corpo.ativo)

        const perdeAdmin =
          alvo.papel === 'admin' && alvo.ativo && (mudancas.papel !== undefined && mudancas.papel !== 'admin' || mudancas.ativo === false)
        if (perdeAdmin && id === perfil.id) {
          throw new ErroCliente('Você não pode remover seu próprio acesso de administrador.')
        }
        if (perdeAdmin && (await contarAdminsAtivos(id)) === 0) {
          throw new ErroCliente('É preciso manter pelo menos um administrador ativo.')
        }

        const { error: eup } = await servico.from('perfis').update(mudancas).eq('id', id)
        if (eup) throw eup

        const attrs: Record<string, unknown> = {}
        if (mudancas.papel !== undefined || mudancas.nome !== undefined) {
          attrs.app_metadata = { papel: mudancas.papel ?? alvo.papel, nome: mudancas.nome ?? alvo.nome, login: alvo.login }
        }
        // Usuário inativo fica bloqueado no Auth: não consegue renovar a sessão.
        if (mudancas.ativo !== undefined) attrs.ban_duration = mudancas.ativo ? 'none' : '876000h'
        if (Object.keys(attrs).length) {
          const { error: eauth } = await servico.auth.admin.updateUserById(id, attrs)
          if (eauth) throw eauth
        }
        // Obs.: o token de acesso já emitido expira sozinho (padrão 1 h), mas o banco
        // nega qualquer leitura/operação na hora, pois papel_atual() exige perfil ativo.
        await auditar(perfil.id, 'usuario_atualizado', id, { antes: alvo, mudancas })
        return resposta({ ok: true })
      }

      case 'redefinir_senha': {
        const id = validarId(corpo.id)
        const senha = validarSenha(corpo.senha)
        const { data: alvo } = await servico.from('perfis').select('id').eq('id', id).maybeSingle()
        if (!alvo) throw new ErroCliente('Usuário não encontrado.', 404)
        const { error } = await servico.auth.admin.updateUserById(id, { password: senha })
        if (error) throw error
        await auditar(perfil.id, 'senha_redefinida', id, {})
        return resposta({ ok: true })
      }

      default:
        throw new ErroCliente('Ação desconhecida.')
    }
  } catch (e) {
    if (e instanceof ErroCliente) return resposta({ erro: e.message }, e.status)
    console.error(e)
    return resposta({ erro: 'Erro interno ao processar a solicitação.' }, 500)
  }
})

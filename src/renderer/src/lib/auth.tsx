import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { loginParaEmail, q, sb } from './supabase'
import { comLimiteDeTempo, definirSessaoPronta, useConexao } from './conexao'
import { CACHE, ehErroDeRede, gravarCache, lerCache } from './offline'
import type { ResultadoAcessoOffline } from '../../../shared/tipos-ipc'
import type { Papel, Perfil } from './tipos'

interface EstadoAuth {
  carregando: boolean
  /** Id do usuário com sessão neste computador (mesmo sem internet). */
  usuarioId: string | null
  perfil: Perfil | null
  /**
   * true = a sessão foi confirmada pelo servidor e pode ser usada para enviar dados.
   * false com usuário logado = trabalhando offline com a sessão guardada no computador.
   */
  sessaoConfirmada: boolean
  /** Motivo de ter voltado à tela de login (ex.: senha recusada ao reconectar). */
  aviso: string | null
  entrar(login: string, senha: string): Promise<void>
  sair(): Promise<void>
  pode(...papeis: Papel[]): boolean
}

const Ctx = createContext<EstadoAuth | null>(null)
const CHAVE_SESSAO = 'adega-caixa-auth'

async function carregarPerfil(id: string): Promise<Perfil | null> {
  const { data, error } = await sb().from('perfis').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  return data as Perfil | null
}

/** Usuário da sessão guardada, lida diretamente do armazenamento local (sem rede). */
async function usuarioDaSessaoGuardada(): Promise<string | null> {
  try {
    const bruto = await window.adega.sessao.obter(CHAVE_SESSAO)
    if (!bruto) return null
    const s = JSON.parse(bruto) as { user?: { id?: string } }
    return s.user?.id ?? null
  } catch {
    return null
  }
}

/** Registra quem pode entrar sem internet; a falta disso nunca impede o uso normal. */
async function liberarAcessoOffline(email: string, senha: string, perfil: Perfil): Promise<void> {
  try {
    await window.adega.acesso.registrar(email, senha, perfil)
  } catch (e) {
    console.warn('Login sem internet indisponível neste computador', e)
  }
}

/** Atualiza papel e revoga desativados entre os usuários que podem entrar sem internet aqui. */
async function conferirAcessos(perfil: Perfil): Promise<void> {
  try {
    const ids = await window.adega.acesso.usuarios()
    if (!ids.length) return
    const perfis = await comLimiteDeTempo(q<Perfil[]>(sb().from('perfis').select('*').in('id', ids)), 8000)
    await window.adega.acesso.atualizarPerfis(perfis, perfil.id)
  } catch (e) {
    console.warn('Não foi possível conferir os acessos sem internet', e)
  }
}

/** Recusa definitiva do login (em oposição a rede, excesso de tentativas ou servidor fora). */
function loginRecusado(e: unknown): boolean {
  const { message = '', code = '' } = e as { message?: string; code?: string }
  return /invalid_credentials|user_banned/.test(code) || /Invalid login credentials|banned/i.test(message)
}

function explicarRecusa(r: Extract<ResultadoAcessoOffline, { ok: false }>): string {
  switch (r.motivo) {
    case 'bloqueado':
      return `Muitas tentativas erradas. Espere ${Math.ceil(r.esperarSegundos / 60)} minuto(s) e tente de novo.`
    case 'vencido':
      return 'Faz mais de 30 dias que esta conta não é confirmada com internet neste computador. Conecte para entrar.'
    case 'relogio':
      return 'A data do computador está errada. Acerte a data e a hora do Windows e tente de novo.'
    default:
      return 'Usuário ou senha incorretos. Sem internet, só entra quem já entrou com internet neste computador.'
  }
}

export function ProvedorAuth({ children }: { children: ReactNode }) {
  const { online, marcarOffline } = useConexao()
  const [carregando, setCarregando] = useState(true)
  const [usuarioId, setUsuarioId] = useState<string | null>(null)
  const [perfil, setPerfil] = useState<Perfil | null>(null)
  const [sessaoConfirmada, setConfirmada] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)
  const verificando = useRef(false)
  const usuarioAtual = useRef<string | null>(null)
  usuarioAtual.current = usuarioId
  /**
   * Quem entrou sem internet ainda não tem sessão no servidor. A senha fica só na memória,
   * até o login de verdade ao reconectar (ou até sair/fechar o programa); nunca vai ao disco.
   */
  const aConfirmar = useRef<{ id: string; email: string; senha: string } | null>(null)

  const setSessaoConfirmada = useCallback((v: boolean) => {
    definirSessaoPronta(v)
    setConfirmada(v)
  }, [])

  const limpar = useCallback(() => {
    aConfirmar.current = null
    setUsuarioId(null)
    setPerfil(null)
    setSessaoConfirmada(false)
  }, [setSessaoConfirmada])

  /** Entra em modo offline com a sessão e o perfil guardados neste computador. */
  const usarDadosLocais = useCallback(async (id: string | null) => {
    if (!id) return false
    const p = await lerCache<Perfil>(CACHE.perfil(id))
    if (!p || !p.ativo) return false
    setUsuarioId(id)
    setPerfil(p)
    setSessaoConfirmada(false)
    return true
  }, [setSessaoConfirmada])

  const aplicarSessao = useCallback(
    async (s: Session) => {
      try {
        const p = await comLimiteDeTempo(carregarPerfil(s.user.id), 8000)
        if (!p || !p.ativo) {
          await sb().auth.signOut({ scope: 'local' })
          await window.adega.acesso.esquecer(s.user.id).catch(() => undefined)
          limpar()
          return
        }
        await gravarCache(CACHE.perfil(p.id), p)
        setUsuarioId(p.id)
        setPerfil(p)
        setSessaoConfirmada(true)
        void conferirAcessos(p)
      } catch (e) {
        if (!ehErroDeRede(e) || !(await usarDadosLocais(s.user.id))) limpar()
      }
    },
    [limpar, usarDadosLocais, setSessaoConfirmada]
  )

  /** Login de verdade de quem entrou sem internet. */
  const confirmarLoginOffline = useCallback(
    async (c: { id: string; email: string; senha: string }) => {
      const { data, error } = await comLimiteDeTempo(
        sb().auth.signInWithPassword({ email: c.email, password: c.senha }),
        10_000
      )
      if (aConfirmar.current !== c) {
        // saiu (ou trocou de usuário) durante a espera: esta sessão não pode ficar valendo
        if (data.session && usuarioAtual.current !== c.id) await sb().auth.signOut({ scope: 'local' })
        return
      }
      if (error) {
        if (!loginRecusado(error)) return // rede, limite de tentativas…: tenta de novo depois
        await window.adega.acesso.esquecer(c.id).catch(() => undefined)
        limpar()
        setAviso(
          'O servidor não aceitou o login feito sem internet (senha trocada ou conta desativada). Entre de novo. ' +
            'O que foi registrado continua salvo neste computador.'
        )
        return
      }
      aConfirmar.current = null
      const p = await lerCache<Perfil>(CACHE.perfil(c.id))
      if (p) await liberarAcessoOffline(c.email, c.senha, p)
      if (data.session) await aplicarSessao(data.session)
    },
    [aplicarSessao, limpar]
  )

  /** Confere a sessão; sem internet, recorre aos dados locais. */
  const verificarSessao = useCallback(async () => {
    if (verificando.current) return
    verificando.current = true
    if (aConfirmar.current) {
      await confirmarLoginOffline(aConfirmar.current).catch(() => undefined)
      verificando.current = false
      return
    }
    try {
      // Sem internet e com o token vencido, o Supabase fica tentando renová-lo por até
      // ~30 s; não deixamos o balcão esperando: após 5 s usamos a sessão guardada.
      const { data, error } = await comLimiteDeTempo(sb().auth.getSession(), 5000)
      if (data.session) {
        await aplicarSessao(data.session)
      } else if (error && ehErroDeRede(error)) {
        // token vencido e sem rede para renová-lo: a sessão continua guardada
        if (!(await usarDadosLocais(await usuarioDaSessaoGuardada()))) limpar()
      } else {
        limpar()
      }
    } catch (e) {
      if (!ehErroDeRede(e) || !(await usarDadosLocais(await usuarioDaSessaoGuardada()))) limpar()
    } finally {
      verificando.current = false
    }
  }, [aplicarSessao, confirmarLoginOffline, limpar, usarDadosLocais])

  useEffect(() => {
    let vivo = true
    void (async () => {
      // Abre na hora com o usuário guardado neste computador (o balcão não espera a rede);
      // a confirmação com o servidor segue em segundo plano e desloga se a conta tiver sido desativada.
      if (await usarDadosLocais(await usuarioDaSessaoGuardada())) {
        if (vivo) setCarregando(false)
      }
      await verificarSessao()
      if (vivo) setCarregando(false)
    })()
    const { data: sub } = sb().auth.onAuthStateChange((evento) => {
      if (evento === 'SIGNED_OUT') limpar()
    })
    return () => {
      vivo = false
      sub.subscription.unsubscribe()
    }
  }, [verificarSessao, limpar, usarDadosLocais])

  // Conta desativada pelo administrador durante o expediente: confere o perfil a cada 10 min.
  useEffect(() => {
    if (!online || !sessaoConfirmada || !usuarioId) return
    const t = setInterval(async () => {
      try {
        const p = await comLimiteDeTempo(carregarPerfil(usuarioId), 8000)
        if (!p || !p.ativo) {
          await sb().auth.signOut({ scope: 'local' }).catch(() => undefined)
          await window.adega.acesso.esquecer(usuarioId).catch(() => undefined)
          limpar()
        } else {
          setPerfil(p) // ex.: perfil alterado de operador para gerente
          await gravarCache(CACHE.perfil(p.id), p)
          await conferirAcessos(p)
        }
      } catch {
        // sem rede: tenta na próxima
      }
    }, 10 * 60_000)
    return () => clearInterval(t)
  }, [online, sessaoConfirmada, usuarioId, limpar])

  // Com internet e sessão ainda não confirmada: confirma agora e insiste a cada 15 s.
  useEffect(() => {
    if (!online || !usuarioId || sessaoConfirmada || carregando) return
    void verificarSessao()
    const t = setInterval(() => void verificarSessao(), 15_000)
    return () => clearInterval(t)
  }, [online, usuarioId, sessaoConfirmada, carregando, verificarSessao])

  const entrarSemInternet = useCallback(
    async (email: string, senha: string) => {
      const r = await window.adega.acesso.entrar(email, senha)
      if (!r.ok) throw new Error(explicarRecusa(r))
      // sessão de outro usuário guardada aqui não pode ser usada em nome deste
      if ((await usuarioDaSessaoGuardada()) !== r.perfil.id) await window.adega.sessao.remover(CHAVE_SESSAO)
      await gravarCache(CACHE.perfil(r.perfil.id), r.perfil)
      aConfirmar.current = { id: r.perfil.id, email, senha }
      setUsuarioId(r.perfil.id)
      setPerfil(r.perfil)
      setSessaoConfirmada(false)
    },
    [setSessaoConfirmada]
  )

  const entrar = useCallback(
    async (login: string, senha: string) => {
      const email = loginParaEmail(login)
      setAviso(null)
      if (!online) return entrarSemInternet(email, senha)
      let p: Perfil | null
      try {
        const { data, error } = await comLimiteDeTempo(sb().auth.signInWithPassword({ email, password: senha }), 12_000)
        if (error) {
          // conta desativada, ou senha que valia aqui e foi trocada: revoga o acesso sem internet
          if (loginRecusado(error)) {
            const trocada = /banned/i.test(error.message) || (await window.adega.acesso.entrar(email, senha)).ok
            if (trocada) await window.adega.acesso.esquecer(email)
          }
          throw error
        }
        p = await comLimiteDeTempo(carregarPerfil(data.user.id), 12_000)
        if (!p || !p.ativo) {
          await sb().auth.signOut()
          await window.adega.acesso.esquecer(email).catch(() => undefined)
          throw new Error('Conta inativa ou sem permissão. Fale com o administrador.')
        }
        await comLimiteDeTempo(q(sb().rpc('papel_atual')), 12_000) // confirma acesso ao banco
      } catch (e) {
        if (!ehErroDeRede(e)) throw e
        marcarOffline()
        return entrarSemInternet(email, senha)
      }
      await gravarCache(CACHE.perfil(p.id), p)
      await liberarAcessoOffline(email, senha, p)
      setUsuarioId(p.id)
      setPerfil(p)
      setSessaoConfirmada(true)
      void conferirAcessos(p)
    },
    [online, marcarOffline, entrarSemInternet, setSessaoConfirmada]
  )

  const sair = useCallback(async () => {
    aConfirmar.current = null
    await sb().auth.signOut({ scope: 'local' }).catch(() => undefined)
    await window.adega.sessao.remover(CHAVE_SESSAO).catch(() => undefined)
    limpar()
  }, [limpar])

  const pode = useCallback((...papeis: Papel[]) => !!perfil && papeis.includes(perfil.papel), [perfil])

  return (
    <Ctx.Provider value={{ carregando, usuarioId, perfil, sessaoConfirmada, aviso, entrar, sair, pode }}>
      {children}
    </Ctx.Provider>
  )
}

export function useAuth(): EstadoAuth {
  const c = useContext(Ctx)
  if (!c) throw new Error('useAuth fora do ProvedorAuth')
  return c
}

/** Conexão utilizável: há internet e o servidor já confirmou quem está logado. */
export function useServidor(): { online: boolean; marcarOffline(): void } {
  const { online, marcarOffline } = useConexao()
  const { sessaoConfirmada } = useAuth()
  return { online: online && sessaoConfirmada, marcarOffline }
}

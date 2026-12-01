import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { loginParaEmail, q, sb } from './supabase'
import { useConexao } from './conexao'
import { CACHE, ehErroDeRede, gravarCache, lerCache } from './offline'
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

export function ProvedorAuth({ children }: { children: ReactNode }) {
  const { online } = useConexao()
  const [carregando, setCarregando] = useState(true)
  const [usuarioId, setUsuarioId] = useState<string | null>(null)
  const [perfil, setPerfil] = useState<Perfil | null>(null)
  const [sessaoConfirmada, setSessaoConfirmada] = useState(false)
  const verificando = useRef(false)

  const limpar = useCallback(() => {
    setUsuarioId(null)
    setPerfil(null)
    setSessaoConfirmada(false)
  }, [])

  /** Entra em modo offline com a sessão e o perfil guardados neste computador. */
  const usarDadosLocais = useCallback(async (id: string | null) => {
    if (!id) return false
    const p = await lerCache<Perfil>(CACHE.perfil(id))
    if (!p || !p.ativo) return false
    setUsuarioId(id)
    setPerfil(p)
    setSessaoConfirmada(false)
    return true
  }, [])

  const aplicarSessao = useCallback(
    async (s: Session) => {
      try {
        const p = await carregarPerfil(s.user.id)
        if (!p || !p.ativo) {
          await sb().auth.signOut({ scope: 'local' })
          limpar()
          return
        }
        await gravarCache(CACHE.perfil(p.id), p)
        setUsuarioId(p.id)
        setPerfil(p)
        setSessaoConfirmada(true)
      } catch (e) {
        if (!ehErroDeRede(e) || !(await usarDadosLocais(s.user.id))) limpar()
      }
    },
    [limpar, usarDadosLocais]
  )

  /** Confere a sessão; sem internet, recorre aos dados locais. */
  const verificarSessao = useCallback(async () => {
    if (verificando.current) return
    verificando.current = true
    try {
      const { data, error } = await sb().auth.getSession()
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
  }, [aplicarSessao, limpar, usarDadosLocais])

  useEffect(() => {
    void verificarSessao().finally(() => setCarregando(false))
    const { data: sub } = sb().auth.onAuthStateChange((evento) => {
      if (evento === 'SIGNED_OUT') limpar()
    })
    return () => sub.subscription.unsubscribe()
  }, [verificarSessao, limpar])

  // A internet voltou e estávamos usando a sessão local: confirma com o servidor.
  useEffect(() => {
    if (online && usuarioId && !sessaoConfirmada && !carregando) void verificarSessao()
  }, [online, usuarioId, sessaoConfirmada, carregando, verificarSessao])

  const entrar = useCallback(async (login: string, senha: string) => {
    const { data, error } = await sb().auth.signInWithPassword({ email: loginParaEmail(login), password: senha })
    if (error) throw error
    const p = await carregarPerfil(data.user.id)
    if (!p || !p.ativo) {
      await sb().auth.signOut()
      throw new Error('Conta inativa ou sem permissão. Fale com o administrador.')
    }
    await q(sb().rpc('papel_atual')) // confirma acesso ao banco
    await gravarCache(CACHE.perfil(p.id), p)
    setUsuarioId(p.id)
    setPerfil(p)
    setSessaoConfirmada(true)
  }, [])

  const sair = useCallback(async () => {
    await sb().auth.signOut({ scope: 'local' }).catch(() => undefined)
    await window.adega.sessao.remover(CHAVE_SESSAO).catch(() => undefined)
    limpar()
  }, [limpar])

  const pode = useCallback((...papeis: Papel[]) => !!perfil && papeis.includes(perfil.papel), [perfil])

  return (
    <Ctx.Provider value={{ carregando, usuarioId, perfil, sessaoConfirmada, entrar, sair, pode }}>
      {children}
    </Ctx.Provider>
  )
}

export function useAuth(): EstadoAuth {
  const c = useContext(Ctx)
  if (!c) throw new Error('useAuth fora do ProvedorAuth')
  return c
}

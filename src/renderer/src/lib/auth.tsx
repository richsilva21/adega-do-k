import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { loginParaEmail, q, sb } from './supabase'
import type { Papel, Perfil } from './tipos'

interface EstadoAuth {
  carregando: boolean
  sessao: Session | null
  perfil: Perfil | null
  entrar(login: string, senha: string): Promise<void>
  sair(): Promise<void>
  pode(...papeis: Papel[]): boolean
}

const Ctx = createContext<EstadoAuth | null>(null)

async function carregarPerfil(id: string): Promise<Perfil | null> {
  const { data, error } = await sb().from('perfis').select('*').eq('id', id).maybeSingle()
  if (error) throw error
  return data as Perfil | null
}

export function ProvedorAuth({ children }: { children: ReactNode }) {
  const [carregando, setCarregando] = useState(true)
  const [sessao, setSessao] = useState<Session | null>(null)
  const [perfil, setPerfil] = useState<Perfil | null>(null)

  const aplicarSessao = useCallback(async (s: Session | null) => {
    setSessao(s)
    if (!s) {
      setPerfil(null)
      return
    }
    try {
      const p = await carregarPerfil(s.user.id)
      if (!p || !p.ativo) {
        await sb().auth.signOut()
        setSessao(null)
        setPerfil(null)
        return
      }
      setPerfil(p)
    } catch {
      // sem rede: mantém a sessão; as telas mostram o erro de conexão
    }
  }, [])

  useEffect(() => {
    let vivo = true
    sb()
      .auth.getSession()
      .then(async ({ data }) => {
        if (vivo) await aplicarSessao(data.session)
      })
      .finally(() => vivo && setCarregando(false))
    const { data: sub } = sb().auth.onAuthStateChange((evento, s) => {
      if (evento === 'SIGNED_OUT') {
        setSessao(null)
        setPerfil(null)
      } else if (evento === 'TOKEN_REFRESHED') {
        setSessao(s)
      }
    })
    return () => {
      vivo = false
      sub.subscription.unsubscribe()
    }
  }, [aplicarSessao])

  const entrar = useCallback(
    async (login: string, senha: string) => {
      const { data, error } = await sb().auth.signInWithPassword({ email: loginParaEmail(login), password: senha })
      if (error) throw error
      const p = await carregarPerfil(data.user.id)
      if (!p || !p.ativo) {
        await sb().auth.signOut()
        throw new Error('Conta inativa ou sem permissão. Fale com o administrador.')
      }
      setSessao(data.session)
      setPerfil(p)
      await q(sb().rpc('papel_atual')) // confirma acesso ao banco
    },
    []
  )

  const sair = useCallback(async () => {
    await sb().auth.signOut({ scope: 'local' })
    setSessao(null)
    setPerfil(null)
  }, [])

  const pode = useCallback((...papeis: Papel[]) => !!perfil && papeis.includes(perfil.papel), [perfil])

  return <Ctx.Provider value={{ carregando, sessao, perfil, entrar, sair, pode }}>{children}</Ctx.Provider>
}

export function useAuth(): EstadoAuth {
  const c = useContext(Ctx)
  if (!c) throw new Error('useAuth fora do ProvedorAuth')
  return c
}

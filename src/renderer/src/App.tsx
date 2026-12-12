import { Component, useEffect, useState, type ReactNode } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { carregarConfig, iniciarCliente } from './lib/supabase'
import { ProvedorAuth, useAuth, useServidor } from './lib/auth'
import { ProvedorConexao } from './lib/conexao'
import { ProvedorSincronizacao } from './components/Sincronizador'
import { ProvedorAvisos } from './components/ui'
import { Layout } from './components/Layout'
import { ConfigurarServidor } from './pages/ConfigurarServidor'
import { Login } from './pages/Login'
import { Vender } from './pages/Vender'
import { Pedidos } from './pages/Pedidos'
import { Caixa } from './pages/Caixa'
import { Produtos } from './pages/Produtos'
import { Pessoas } from './pages/Pessoas'
import { Relatorios } from './pages/Relatorios'
import { Usuarios } from './pages/Usuarios'
import { Auditoria } from './pages/Auditoria'
import { Conta } from './pages/Conta'
import { carregarIds } from './lib/offline'
import type { Papel } from './lib/tipos'

class LimiteErro extends Component<{ children: ReactNode }, { erro: Error | null }> {
  state = { erro: null as Error | null }
  static getDerivedStateFromError(erro: Error) {
    return { erro }
  }
  render() {
    if (this.state.erro) {
      return (
        <div className="centro">
          <div className="cartao login">
            <h2>Erro ao mostrar esta tela</h2>
            <p className="muted">{this.state.erro.message}</p>
            <button className="btn btn-primario" onClick={() => location.reload()}>
              Recarregar
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

function Protegida({ papeis, children }: { papeis: Papel[]; children: ReactNode }) {
  const { pode } = useAuth()
  return pode(...papeis) ? <>{children}</> : <Navigate to="/vender" replace />
}

/** Telas que consultam só o servidor. */
function PrecisaInternet({ children }: { children: ReactNode }) {
  const { online } = useServidor()
  return online ? <>{children}</> : <div className="vazio">Esta tela precisa de internet</div>
}

function Rotas() {
  const { carregando, usuarioId, perfil } = useAuth()
  if (carregando) return <div className="centro muted">Conectando…</div>
  if (!usuarioId || !perfil) return <Login />
  return (
    <HashRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/vender" element={<Vender />} />
          <Route path="/pedidos" element={<Pedidos />} />
          <Route path="/caixa" element={<Caixa />} />
          <Route path="/produtos" element={<Produtos />} />
          <Route path="/clientes" element={<Pessoas tipo="clientes" />} />
          <Route
            path="/fornecedores"
            element={
              <Protegida papeis={['admin', 'gerente']}>
                <Pessoas tipo="fornecedores" />
              </Protegida>
            }
          />
          <Route
            path="/relatorios"
            element={
              <Protegida papeis={['admin', 'gerente']}>
                <PrecisaInternet><Relatorios /></PrecisaInternet>
              </Protegida>
            }
          />
          <Route
            path="/usuarios"
            element={
              <Protegida papeis={['admin']}>
                <PrecisaInternet><Usuarios /></PrecisaInternet>
              </Protegida>
            }
          />
          <Route
            path="/auditoria"
            element={
              <Protegida papeis={['admin']}>
                <PrecisaInternet><Auditoria /></PrecisaInternet>
              </Protegida>
            }
          />
          <Route path="/conta" element={<Conta />} />
          <Route path="*" element={<Navigate to="/vender" replace />} />
        </Route>
      </Routes>
    </HashRouter>
  )
}

export function App() {
  const [estado, setEstado] = useState<'carregando' | 'sem-config' | 'pronto'>('carregando')
  const [reconfigurar, setReconfigurar] = useState(false)

  useEffect(() => {
    // os ids definitivos precisam estar prontos antes de qualquer tela ou envio
    Promise.all([carregarConfig(), carregarIds()]).then(([cfg]) => {
      if (cfg) {
        iniciarCliente(cfg)
        setEstado('pronto')
      } else {
        setEstado('sem-config')
      }
    })
    // Atalho de emergência para trocar o servidor: Ctrl+Shift+F12
    const tecla = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key === 'F12') setReconfigurar(true)
    }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  }, [])

  return (
    <LimiteErro>
      <ProvedorAvisos>
        {estado === 'carregando' && <div className="centro muted">Iniciando…</div>}
        {(estado === 'sem-config' || reconfigurar) && <ConfigurarServidor aoSalvar={() => location.reload()} />}
        {estado === 'pronto' && !reconfigurar && (
          <ProvedorConexao>
            <ProvedorAuth>
              <ProvedorSincronizacao>
                <Rotas />
              </ProvedorSincronizacao>
            </ProvedorAuth>
          </ProvedorConexao>
        )}
      </ProvedorAvisos>
    </LimiteErro>
  )
}

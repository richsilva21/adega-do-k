import { useEffect, useState } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { useAuth } from '@/lib/auth'
import { NOME_PAPEL, type Papel } from '@/lib/tipos'
import type { EstadoAtualizacao } from '../../../shared/tipos-ipc'

interface Item {
  para: string
  rotulo: string
  icone: string
  tecla?: string
  papeis?: Papel[]
}

const ITENS: Item[] = [
  { para: '/vender', rotulo: 'Vender', icone: '🛒', tecla: 'F1' },
  { para: '/pedidos', rotulo: 'Pedidos', icone: '🧾', tecla: 'F7' },
  { para: '/caixa', rotulo: 'Caixa', icone: '💰', tecla: 'F8' },
  { para: '/produtos', rotulo: 'Produtos', icone: '🍷', tecla: 'F9' },
  { para: '/clientes', rotulo: 'Clientes', icone: '👥' },
  { para: '/fornecedores', rotulo: 'Fornecedores', icone: '🚚', papeis: ['admin', 'gerente'] },
  { para: '/relatorios', rotulo: 'Relatórios', icone: '📊', papeis: ['admin', 'gerente'] },
  { para: '/usuarios', rotulo: 'Usuários', icone: '🔐', papeis: ['admin'] },
  { para: '/auditoria', rotulo: 'Auditoria', icone: '📜', papeis: ['admin'] },
  { para: '/conta', rotulo: 'Minha conta', icone: '⚙️' }
]

export function Layout() {
  const { perfil, pode, sair } = useAuth()
  const navegar = useNavigate()
  const [online, setOnline] = useState(navigator.onLine)
  const [atualizacao, setAtualizacao] = useState<EstadoAtualizacao | null>(null)

  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    const tecla = (e: KeyboardEvent) => {
      const item = ITENS.find((i) => i.tecla === e.key)
      if (item && (!item.papeis || pode(...item.papeis))) {
        e.preventDefault()
        navegar(item.para)
      }
    }
    window.addEventListener('keydown', tecla)
    const parar = window.adega.atualizacao.aoMudar(setAtualizacao)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
      window.removeEventListener('keydown', tecla)
      parar()
    }
  }, [navegar, pode])

  return (
    <div className="app">
      <nav className="menu">
        <div className="marca">
          🍷 Adega Caixa
          <small>
            {perfil?.nome} · {perfil && NOME_PAPEL[perfil.papel]}
          </small>
        </div>
        {ITENS.filter((i) => !i.papeis || pode(...i.papeis)).map((i) => (
          <NavLink key={i.para} to={i.para} title={i.rotulo}>
            <span aria-hidden>{i.icone}</span>
            <span className="rotulo">{i.rotulo}</span>
            {i.tecla && <kbd>{i.tecla}</kbd>}
          </NavLink>
        ))}
        <div className="rodape-menu">
          <button className="btn btn-peq" onClick={() => void sair()}>
            Sair
          </button>
        </div>
      </nav>
      <main className="conteudo">
        {!online && (
          <div className="faixa faixa-alerta">
            Sem internet. As operações precisam de conexão com o servidor — nada foi perdido, tente quando a conexão voltar.
          </div>
        )}
        {atualizacao?.tipo === 'pronta' && (
          <div className="faixa faixa-info linha">
            Nova versão {atualizacao.versao} pronta. Ela será instalada ao fechar o programa.
            <button className="btn btn-peq" onClick={() => void window.adega.atualizacao.instalar()}>
              Reiniciar agora
            </button>
          </div>
        )}
        <Outlet />
      </main>
    </div>
  )
}

import { useEffect, useState } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import { useAuth } from '@/lib/auth'
import { NOME_PAPEL, type Papel } from '@/lib/tipos'
import { useConexao } from '@/lib/conexao'
import { FaixaConexao } from './Sincronizador'
import { Modal } from './ui'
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
  const { online } = useConexao()
  const [confirmarSaida, setConfirmarSaida] = useState(false)
  const [atualizacao, setAtualizacao] = useState<EstadoAtualizacao | null>(null)

  useEffect(() => {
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
          <button className="btn btn-peq" onClick={() => (online ? void sair() : setConfirmarSaida(true))}>
            Sair
          </button>
        </div>
      </nav>
      <main className="conteudo">
        <FaixaConexao />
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
      {confirmarSaida && (
        <Modal
          titulo="Sair sem internet?"
          aoFechar={() => setConfirmarSaida(false)}
          rodape={
            <>
              <button className="btn btn-primario" onClick={() => setConfirmarSaida(false)}>
                Continuar logado
              </button>
              <button className="btn btn-perigo" onClick={() => void sair()}>
                Sair mesmo assim
              </button>
            </>
          }
        >
          Sem internet não é possível entrar de novo: ninguém conseguirá usar o programa neste computador até a
          conexão voltar. As operações já feitas continuam salvas.
        </Modal>
      )}
    </div>
  )
}

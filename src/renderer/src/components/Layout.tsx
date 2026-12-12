import { useEffect, useState } from 'react'
import { NavLink, Outlet, useNavigate } from 'react-router-dom'
import {
  BarChart3,
  CircleUser,
  LogOut,
  ReceiptText,
  ScanBarcode,
  ScrollText,
  Truck,
  UserCog,
  Users,
  Wallet,
  Wine,
  type LucideIcon
} from 'lucide-react'
import { LogoCompacto } from './Marca'
import { useAuth } from '@/lib/auth'
import { NOME_PAPEL, type Papel } from '@/lib/tipos'
import { useConexao } from '@/lib/conexao'
import { FaixaConexao } from './Sincronizador'
import { Modal } from './ui'
import type { EstadoAtualizacao } from '../../../shared/tipos-ipc'

interface Item {
  para: string
  rotulo: string
  icone: LucideIcon
  tecla?: string
  papeis?: Papel[]
}

const ITENS: Item[] = [
  { para: '/vender', rotulo: 'Vender', icone: ScanBarcode, tecla: 'F1' },
  { para: '/pedidos', rotulo: 'Pedidos', icone: ReceiptText, tecla: 'F7' },
  { para: '/caixa', rotulo: 'Caixa', icone: Wallet, tecla: 'F8' },
  { para: '/produtos', rotulo: 'Produtos', icone: Wine, tecla: 'F9' },
  { para: '/clientes', rotulo: 'Clientes', icone: Users },
  { para: '/fornecedores', rotulo: 'Fornecedores', icone: Truck, papeis: ['admin', 'gerente'] },
  { para: '/relatorios', rotulo: 'Relatórios', icone: BarChart3, papeis: ['admin', 'gerente'] },
  { para: '/usuarios', rotulo: 'Usuários', icone: UserCog, papeis: ['admin'] },
  { para: '/auditoria', rotulo: 'Auditoria', icone: ScrollText, papeis: ['admin'] },
  { para: '/conta', rotulo: 'Minha conta', icone: CircleUser }
]

export function Layout() {
  const { perfil, pode, sair } = useAuth()
  const navegar = useNavigate()
  const { online } = useConexao()
  const [confirmarSaida, setConfirmarSaida] = useState(false)
  const [atualizacao, setAtualizacao] = useState<EstadoAtualizacao | null>(null)

  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      // com uma janela aberta (ex.: recebendo pagamento) os atalhos de tela ficam desligados
      if (document.querySelector('.modal-fundo')) return
      const item = ITENS.find((i) => i.tecla === e.key)
      if (item && (!item.papeis || pode(...item.papeis))) {
        e.preventDefault()
        navegar(item.para)
      }
    }
    window.addEventListener('keydown', tecla)
    const parar = window.adega.atualizacao.aoMudar(setAtualizacao)
    // o download pode ter terminado antes desta tela abrir (ex.: durante o login)
    void window.adega.atualizacao.estado().then((e) => e && setAtualizacao((atual) => atual ?? e))
    return () => {
      window.removeEventListener('keydown', tecla)
      parar()
    }
  }, [navegar, pode])

  return (
    <div className="app">
      <aside className="menu">
        <div className="marca">
          <LogoCompacto />
        </div>
        <nav aria-label="Navegação">
          {ITENS.filter((i) => !i.papeis || pode(...i.papeis)).map((i) => (
            <NavLink key={i.para} to={i.para} title={i.rotulo}>
              <i.icone size={18} strokeWidth={1.5} aria-hidden />
              <span className="rotulo">{i.rotulo}</span>
              {i.tecla && <kbd>{i.tecla}</kbd>}
            </NavLink>
          ))}
        </nav>
        <div className="rodape-menu">
          <div className="usuario">
            <div className="usuario-nome">{perfil?.nome}</div>
            <div className="usuario-papel">{perfil && NOME_PAPEL[perfil.papel]}</div>
          </div>
          <button
            className="btn-icone"
            title="Sair"
            aria-label="Sair"
            onClick={() => (online ? void sair() : setConfirmarSaida(true))}
          >
            <LogOut size={18} strokeWidth={1.5} />
          </button>
        </div>
      </aside>
      <main className="conteudo">
        <FaixaConexao />
        {(atualizacao?.tipo === 'disponivel' || atualizacao?.tipo === 'baixando') && (
          <div className="faixa faixa-info">
            Baixando a nova versão
            {atualizacao.tipo === 'baixando' ? ` (${atualizacao.percentual}%)` : ` ${atualizacao.versao}`}. Pode continuar
            usando normalmente
          </div>
        )}
        {atualizacao?.tipo === 'pronta' && (
          <div className="faixa faixa-info linha">
            <span style={{ flex: 1 }}>Versão {atualizacao.versao} pronta. Ela será instalada ao fechar o programa</span>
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

import { useEffect, useState, type FormEvent } from 'react'
import { useAuth } from '@/lib/auth'
import { mensagemErro } from '@/lib/erros'
import { Campo } from '@/components/ui'
import { useConexao } from '@/lib/conexao'

export function Login() {
  const { entrar } = useAuth()
  const { online } = useConexao()
  const [login, setLogin] = useState(() => localStorage.getItem('ultimo-login') ?? '')
  const [senha, setSenha] = useState('')
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [versao, setVersao] = useState('')
  const [cripto, setCripto] = useState(true)

  useEffect(() => {
    void window.adega.versao().then(setVersao)
    void window.adega.sessao.criptografiaDisponivel().then(setCripto)
  }, [])

  const enviar = async (e: FormEvent) => {
    e.preventDefault()
    setOcupado(true)
    setErro('')
    try {
      await entrar(login, senha)
      localStorage.setItem('ultimo-login', login.trim().toLowerCase())
    } catch (err) {
      setErro(mensagemErro(err))
      setSenha('')
    } finally {
      setOcupado(false)
    }
  }

  return (
    <div className="centro">
      <form className="cartao login" onSubmit={enviar}>
        <h1>🍷 Adega Caixa</h1>
        <p className="muted">Entre com seu usuário. Sua conta funciona em qualquer computador da loja.</p>
        <Campo rotulo="Usuário ou e-mail">
          <input autoFocus={!login} value={login} onChange={(e) => setLogin(e.target.value)} autoComplete="username" />
        </Campo>
        <Campo rotulo="Senha">
          <input
            type="password"
            autoFocus={!!login}
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
            autoComplete="current-password"
          />
        </Campo>
        {!online && (
          <div className="faixa faixa-alerta">
            Sem internet. Para entrar é preciso conexão; depois de logado, o programa continua vendendo mesmo se a
            internet cair.
          </div>
        )}
        {erro && <div className="falha">{erro}</div>}
        <button className="btn btn-primario btn-grande" disabled={ocupado || !login || !senha}>
          {ocupado ? 'Entrando…' : 'Entrar'}
        </button>
        {!cripto && (
          <div className="faixa faixa-alerta">
            A criptografia do sistema não está disponível: a sessão não será lembrada neste computador.
          </div>
        )}
        <div className="muted" style={{ fontSize: 12, textAlign: 'center' }}>
          Versão {versao} · Esqueceu a senha? Peça ao administrador para redefini-la.
        </div>
      </form>
    </div>
  )
}

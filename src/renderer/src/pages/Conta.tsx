import { useEffect, useState } from 'react'
import { sb, loginParaEmail } from '@/lib/supabase'
import { useAuth } from '@/lib/auth'
import { configLoja, salvarConfigLoja } from '@/lib/configuracoes'
import { NOME_PAPEL } from '@/lib/tipos'
import { Campo, useAcao, useAvisos } from '@/components/ui'
import type { EstadoAtualizacao } from '../../../shared/tipos-ipc'

export function Conta() {
  const { perfil, pode } = useAuth()
  const [versao, setVersao] = useState('')
  const [atualizacao, setAtualizacao] = useState<EstadoAtualizacao | null>(null)

  useEffect(() => {
    void window.adega.versao().then(setVersao)
    return window.adega.atualizacao.aoMudar(setAtualizacao)
  }, [])

  return (
    <>
      <div className="topo">
        <h1>Minha conta</h1>
      </div>
      <div className="grade">
        <div className="indicador">
          <span>Nome</span>
          <strong>{perfil?.nome}</strong>
        </div>
        <div className="indicador">
          <span>Login</span>
          <strong>{perfil?.login}</strong>
        </div>
        <div className="indicador">
          <span>Perfil</span>
          <strong>{perfil && NOME_PAPEL[perfil.papel]}</strong>
        </div>
      </div>
      <TrocarSenha />
      {pode('admin') && <DadosLoja />}
      <div className="cartao">
        <h3>Aplicativo</h3>
        <p>Versão instalada: {versao}</p>
        <div className="linha">
          <button className="btn" onClick={() => void window.adega.atualizacao.verificar()}>
            Procurar atualização
          </button>
          {atualizacao && (
            <span className="muted">
              {atualizacao.tipo === 'verificando' && 'Verificando…'}
              {atualizacao.tipo === 'nenhuma' && 'Você já está na versão mais recente.'}
              {atualizacao.tipo === 'disponivel' && `Baixando a versão ${atualizacao.versao}…`}
              {atualizacao.tipo === 'baixando' && `Baixando… ${atualizacao.percentual}%`}
              {atualizacao.tipo === 'pronta' && `Versão ${atualizacao.versao} pronta para instalar.`}
              {atualizacao.tipo === 'erro' && `Não foi possível verificar: ${atualizacao.mensagem}`}
            </span>
          )}
          {atualizacao?.tipo === 'pronta' && (
            <button className="btn btn-primario" onClick={() => void window.adega.atualizacao.instalar()}>
              Reiniciar e instalar
            </button>
          )}
        </div>
        <p className="muted" style={{ fontSize: 13 }}>
          Para trocar o servidor deste computador, pressione Ctrl+Shift+F12.
        </p>
      </div>
    </>
  )
}

function TrocarSenha() {
  const { perfil } = useAuth()
  const [atual, setAtual] = useState('')
  const [nova, setNova] = useState('')
  const [confirma, setConfirma] = useState('')
  const { ocupado, executar } = useAcao()
  const { avisar } = useAvisos()
  const valida = nova.length >= 8 && /[A-Za-z]/.test(nova) && /\d/.test(nova) && nova === confirma && atual

  return (
    <div className="cartao">
      <h3>Trocar senha</h3>
      <div className="form" style={{ marginTop: 10, maxWidth: 640 }}>
        <Campo rotulo="Senha atual" largo>
          <input type="password" value={atual} onChange={(e) => setAtual(e.target.value)} autoComplete="current-password" />
        </Campo>
        <Campo rotulo="Nova senha" dica="Mínimo de 8 caracteres, com letras e números.">
          <input type="password" value={nova} onChange={(e) => setNova(e.target.value)} autoComplete="new-password" />
        </Campo>
        <Campo rotulo="Confirme a nova senha">
          <input type="password" value={confirma} onChange={(e) => setConfirma(e.target.value)} autoComplete="new-password" />
        </Campo>
      </div>
      <button
        className="btn btn-primario"
        style={{ marginTop: 12 }}
        disabled={!valida || ocupado}
        onClick={() =>
          executar(async () => {
            // confirma a senha atual antes de trocar
            const { error: e1 } = await sb().auth.signInWithPassword({
              email: loginParaEmail(perfil!.login),
              password: atual
            })
            if (e1) throw new Error('Senha atual incorreta.')
            const { error } = await sb().auth.updateUser({ password: nova })
            if (error) throw error
            setAtual('')
            setNova('')
            setConfirma('')
            avisar('Senha alterada.')
          })
        }
      >
        Alterar senha
      </button>
    </div>
  )
}

function DadosLoja() {
  const [nome, setNome] = useState('')
  const [rodape, setRodape] = useState('')
  const [pct, setPct] = useState('10')
  const { ocupado, executar } = useAcao()
  const { avisar, erro } = useAvisos()

  useEffect(() => {
    configLoja(true)
      .then((c) => {
        setNome(c.nome_estabelecimento)
        setRodape(c.rodape_comprovante)
        setPct(String(c.desconto_maximo_operador_pct))
      })
      .catch(erro)
  }, [erro])

  return (
    <div className="cartao">
      <h3>Dados da loja (administrador)</h3>
      <div className="form" style={{ marginTop: 10, maxWidth: 640 }}>
        <Campo rotulo="Nome no comprovante" largo>
          <input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={80} />
        </Campo>
        <Campo rotulo="Rodapé do comprovante" largo>
          <input value={rodape} onChange={(e) => setRodape(e.target.value)} maxLength={200} />
        </Campo>
        <Campo rotulo="Desconto máximo do operador (%)" dica="Acima disso, só gerente ou administrador.">
          <input type="number" min={0} max={100} value={pct} onChange={(e) => setPct(e.target.value)} />
        </Campo>
      </div>
      <button
        className="btn btn-primario"
        style={{ marginTop: 12 }}
        disabled={ocupado || !nome.trim() || Number(pct) < 0 || Number(pct) > 100}
        onClick={() =>
          executar(async () => {
            await salvarConfigLoja('nome_estabelecimento', nome.trim())
            await salvarConfigLoja('rodape_comprovante', rodape.trim())
            await salvarConfigLoja('desconto_maximo_operador_pct', Number(pct))
            avisar('Dados da loja salvos.')
          })
        }
      >
        Salvar
      </button>
    </div>
  )
}

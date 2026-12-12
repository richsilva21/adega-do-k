import { useEffect, useState } from 'react'
import { sb, loginParaEmail, q } from '@/lib/supabase'
import { useAuth, useServidor } from '@/lib/auth'
import { configLoja, salvarConfigLoja } from '@/lib/configuracoes'
import { NOME_FORMA, NOME_PAPEL, type Forma } from '@/lib/tipos'
import { Campo, CampoDinheiro, useAcao, useAvisos } from '@/components/ui'
import { formatarReais, paraPercentual, percentualParaCampo } from '@/lib/dinheiro'
import type { EstadoAtualizacao } from '../../../shared/tipos-ipc'

export function Conta() {
  const { perfil, pode } = useAuth()
  const { online } = useServidor()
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
      {online ? (
        <>
          <TrocarSenha />
          {pode('admin') && <TaxasMaquininha />}
          {pode('admin') && <DadosLoja />}
        </>
      ) : (
        <div className="faixa faixa-alerta">Trocar a senha e as configurações da loja precisa de internet</div>
      )}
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
            // a senha nova passa a valer também para entrar sem internet
            const email = loginParaEmail(perfil!.login)
            await window.adega.acesso.registrar(email, nova, perfil!).catch(() => window.adega.acesso.esquecer(email).catch(() => undefined))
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

interface Taxa {
  forma: Forma
  percentual: number
  fixo_centavos: number
}

const FORMAS_COM_TAXA: Forma[] = ['debito', 'credito', 'pix']

/** Taxas cobradas pela maquininha/banco em cada forma de pagamento (administrador). */
function TaxasMaquininha() {
  const [pct, setPct] = useState<Record<string, string>>({})
  const [fixo, setFixo] = useState<Record<string, number | null>>({})
  const { ocupado, executar } = useAcao()
  const { avisar, erro } = useAvisos()

  useEffect(() => {
    q<Taxa[]>(sb().from('taxas_pagamento').select('forma, percentual, fixo_centavos'))
      .then((linhas) => {
        setPct(Object.fromEntries(linhas.map((l) => [l.forma, percentualParaCampo(l.percentual)])))
        setFixo(Object.fromEntries(linhas.map((l) => [l.forma, Number(l.fixo_centavos)])))
      })
      .catch(erro)
  }, [erro])

  const invalidos = FORMAS_COM_TAXA.filter((f) => {
    const p = paraPercentual(pct[f] ?? '0')
    return p === null || p > 30 || (fixo[f] ?? 0) < 0 || (fixo[f] ?? 0) > 10000
  })

  const exemplo = (f: Forma) => {
    const p = paraPercentual(pct[f] ?? '0') ?? 0
    const taxa = Math.min(Math.round((10000 * p) / 100) + (fixo[f] ?? 0), 10000)
    return `Numa venda de ${formatarReais(10000)}: taxa ${formatarReais(taxa)}, fica ${formatarReais(10000 - taxa)}`
  }

  return (
    <div className="cartao">
      <h3>Taxas da maquininha</h3>
      <p className="texto-ajuda">
        Usadas para calcular quanto sobra de cada venda. A taxa fica gravada em cada pagamento no momento da venda:
        mudar aqui vale só para as próximas vendas
      </p>
      <div className="tabela-wrap">
        <table className="tabela">
          <thead>
            <tr>
              <th>Forma</th>
              <th style={{ width: 160 }}>Percentual (%)</th>
              <th style={{ width: 180 }}>Fixo por transação</th>
              <th>Exemplo</th>
            </tr>
          </thead>
          <tbody>
            {FORMAS_COM_TAXA.map((f) => (
              <tr key={f}>
                <td>{NOME_FORMA[f]}</td>
                <td>
                  <input
                    inputMode="decimal"
                    value={pct[f] ?? ''}
                    onChange={(e) => setPct((x) => ({ ...x, [f]: e.target.value }))}
                    aria-label={`Percentual ${NOME_FORMA[f]}`}
                    placeholder="0,00"
                  />
                </td>
                <td>
                  <CampoDinheiro valor={fixo[f] ?? 0} aoMudar={(c) => setFixo((x) => ({ ...x, [f]: c }))} />
                </td>
                <td className="muted">{invalidos.includes(f) ? 'Valor inválido (até 30% e R$ 100,00 fixo)' : exemplo(f)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <button
          className="btn btn-primario"
          disabled={ocupado || invalidos.length > 0}
          onClick={() =>
            executar(async () => {
              for (const f of FORMAS_COM_TAXA) {
                await q(
                  sb()
                    .from('taxas_pagamento')
                    .update({ percentual: paraPercentual(pct[f] ?? '0') ?? 0, fixo_centavos: fixo[f] ?? 0 })
                    .eq('forma', f)
                    .select()
                )
              }
              avisar('Taxas salvas. Valem a partir da próxima venda.')
            })
          }
        >
          Salvar taxas
        </button>
      </div>
    </div>
  )
}

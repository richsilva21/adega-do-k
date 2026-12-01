import { useEffect, useState } from 'react'
import { rpc, sb } from '@/lib/supabase'
import { formatarReais } from '@/lib/dinheiro'
import { formatarDataHora } from '@/lib/datas'
import { configLoja } from '@/lib/configuracoes'
import { htmlFechamentoCaixa } from '@/lib/comprovante'
import { FORMAS, NOME_FORMA, type Forma, type ResumoCaixa } from '@/lib/tipos'
import { Campo, CampoDinheiro, Carregando, Falha, Modal, useAcao, useAvisos, useDados } from '@/components/ui'

export function Caixa() {
  const { dados: resumo, carregando, falha, recarregar } = useDados(() => rpc<ResumoCaixa | null>('resumo_caixa', { p_caixa_id: null }))
  const [mov, setMov] = useState<'suprimento' | 'sangria' | null>(null)
  const [fechando, setFechando] = useState(false)
  const [resultado, setResultado] = useState<ResumoCaixa | null>(null)

  useEffect(() => {
    const canal = sb()
      .channel('tela-caixa')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'caixas' }, () => void recarregar())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'vendas' }, () => void recarregar())
      .subscribe()
    return () => {
      void sb().removeChannel(canal)
    }
  }, [recarregar])

  if (carregando && resumo === null && !falha) return <Carregando />
  if (falha) return <Falha texto={falha} tentar={recarregar} />

  if (!resumo) {
    return (
      <>
        <AbrirCaixa aoAbrir={recarregar} />
        {resultado && <ResultadoFechamento r={resultado} aoFechar={() => setResultado(null)} />}
      </>
    )
  }

  const c = resumo.caixa
  return (
    <>
      <div className="topo">
        <h1>Caixa #{c.id}</h1>
        <span className="etiqueta etiqueta-ok">Aberto</span>
        <span className="muted">
          desde {formatarDataHora(c.aberto_em)} por {c.aberto_por_nome}
        </span>
        <span className="espaco" />
        <button className="btn" onClick={() => setMov('suprimento')}>
          + Suprimento
        </button>
        <button className="btn" onClick={() => setMov('sangria')}>
          − Sangria
        </button>
        <button className="btn btn-primario" onClick={() => setFechando(true)}>
          Fechar caixa
        </button>
      </div>

      <div className="grade">
        <div className="indicador">
          <span>Valor inicial</span>
          <strong>{formatarReais(c.valor_inicial_centavos)}</strong>
        </div>
        <div className="indicador">
          <span>Vendas ({resumo.vendas.quantidade})</span>
          <strong>{formatarReais(resumo.vendas.total_centavos)}</strong>
        </div>
        <div className="indicador">
          <span>Canceladas</span>
          <strong>{resumo.vendas.canceladas}</strong>
        </div>
        <div className="indicador">
          <span>Dinheiro esperado na gaveta</span>
          <strong>{formatarReais(resumo.esperado.dinheiro)}</strong>
        </div>
      </div>

      <div className="cartao">
        <h3>Por forma de pagamento</h3>
        <div className="tabela-wrap" style={{ marginTop: 10 }}>
          <table className="tabela">
            <thead>
              <tr>
                <th>Forma</th>
                <th className="num">Recebido</th>
                <th className="num">Devoluções</th>
                <th className="num">Esperado</th>
              </tr>
            </thead>
            <tbody>
              {FORMAS.map((f) => (
                <tr key={f}>
                  <td>{NOME_FORMA[f]}</td>
                  <td className="num">{formatarReais(resumo.pagamentos[f] ?? 0)}</td>
                  <td className="num">{formatarReais(resumo.devolucoes[f] ?? 0)}</td>
                  <td className="num">{formatarReais(resumo.esperado[f])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted" style={{ fontSize: 13 }}>
          Dinheiro esperado = valor inicial + recebido em dinheiro − troco + suprimentos − sangrias − devoluções em dinheiro.
        </p>
      </div>

      <div className="cartao">
        <h3>Suprimentos e sangrias</h3>
        {resumo.movimentos.length ? (
          <div className="tabela-wrap" style={{ marginTop: 10 }}>
            <table className="tabela">
              <tbody>
                {resumo.movimentos.map((m) => (
                  <tr key={m.id}>
                    <td>{formatarDataHora(m.criado_em)}</td>
                    <td>{m.tipo === 'suprimento' ? 'Suprimento' : 'Sangria'}</td>
                    <td>{m.motivo}</td>
                    <td>{m.usuario}</td>
                    <td className={`num ${m.tipo === 'sangria' ? 'neg' : 'pos'}`}>
                      {m.tipo === 'sangria' ? '−' : '+'} {formatarReais(m.valor_centavos)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">Nenhum movimento.</p>
        )}
      </div>

      {mov && (
        <MovimentoCaixa
          tipo={mov}
          aoFechar={() => setMov(null)}
          aoSalvar={() => {
            setMov(null)
            void recarregar()
          }}
        />
      )}
      {fechando && (
        <FecharCaixa
          caixaId={c.id}
          aoFechar={() => setFechando(false)}
          aoConcluir={(r) => {
            setFechando(false)
            setResultado(r)
            void recarregar()
          }}
        />
      )}
      {resultado && <ResultadoFechamento r={resultado} aoFechar={() => setResultado(null)} />}
    </>
  )
}

function AbrirCaixa({ aoAbrir }: { aoAbrir(): void }) {
  const [valor, setValor] = useState<number | null>(null)
  const [obs, setObs] = useState('')
  const { ocupado, executar } = useAcao()
  const { avisar } = useAvisos()
  return (
    <div className="centro">
      <div className="cartao login">
        <h1>Abrir caixa</h1>
        <p className="muted">Conte o dinheiro de troco na gaveta e informe o valor inicial.</p>
        <Campo rotulo="Valor inicial (troco)">
          <CampoDinheiro autoFocus valor={valor} aoMudar={setValor} />
        </Campo>
        <Campo rotulo="Observação">
          <input value={obs} onChange={(e) => setObs(e.target.value)} maxLength={300} />
        </Campo>
        <button
          className="btn btn-primario btn-grande"
          disabled={ocupado || valor === null || valor < 0}
          onClick={() =>
            executar(async () => {
              await rpc('abrir_caixa', { p_valor_inicial_centavos: valor, p_observacao: obs || null })
              avisar('Caixa aberto.')
              aoAbrir()
            })
          }
        >
          Abrir caixa
        </button>
      </div>
    </div>
  )
}

function MovimentoCaixa(props: { tipo: 'suprimento' | 'sangria'; aoFechar(): void; aoSalvar(): void }) {
  const [valor, setValor] = useState<number | null>(null)
  const [motivo, setMotivo] = useState('')
  const { ocupado, executar } = useAcao()
  const { avisar } = useAvisos()
  const titulo = props.tipo === 'suprimento' ? 'Suprimento (entrada de dinheiro)' : 'Sangria (retirada de dinheiro)'
  return (
    <Modal
      titulo={titulo}
      aoFechar={props.aoFechar}
      rodape={
        <>
          <button className="btn" onClick={props.aoFechar}>
            Voltar
          </button>
          <button
            className="btn btn-primario"
            disabled={ocupado || !valor || valor <= 0 || motivo.trim().length < 3}
            onClick={() =>
              executar(async () => {
                await rpc('movimentar_caixa', { p_tipo: props.tipo, p_valor_centavos: valor, p_motivo: motivo })
                avisar('Movimento registrado.')
                props.aoSalvar()
              })
            }
          >
            Registrar
          </button>
        </>
      }
    >
      <Campo rotulo="Valor">
        <CampoDinheiro autoFocus valor={valor} aoMudar={setValor} />
      </Campo>
      <Campo rotulo="Motivo">
        <input
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          maxLength={300}
          placeholder={props.tipo === 'sangria' ? 'ex.: depósito bancário' : 'ex.: reforço de troco'}
        />
      </Campo>
    </Modal>
  )
}

function FecharCaixa(props: { caixaId: number; aoFechar(): void; aoConcluir(r: ResumoCaixa): void }) {
  const [contados, setContados] = useState<Record<Forma, number | null>>({ dinheiro: null, debito: null, credito: null, pix: null })
  const [obs, setObs] = useState('')
  const [confirmar, setConfirmar] = useState(false)
  const { ocupado, executar } = useAcao()
  const completo = FORMAS.every((f) => contados[f] !== null && (contados[f] ?? 0) >= 0)

  return (
    <Modal
      titulo="Fechar caixa — conferência"
      aoFechar={props.aoFechar}
      rodape={
        <>
          <button className="btn" onClick={props.aoFechar}>
            Voltar
          </button>
          {!confirmar ? (
            <button className="btn btn-primario" disabled={!completo} onClick={() => setConfirmar(true)}>
              Continuar
            </button>
          ) : (
            <button
              className="btn btn-primario"
              disabled={ocupado}
              onClick={() =>
                executar(async () => {
                  const r = await rpc<ResumoCaixa>('fechar_caixa', {
                    p_caixa_id: props.caixaId,
                    p_contados: contados,
                    p_observacao: obs || null
                  })
                  props.aoConcluir(r)
                })
              }
            >
              Confirmar fechamento
            </button>
          )}
        </>
      }
    >
      <p className="muted">
        Conte o dinheiro da gaveta e some os comprovantes de cartão e os Pix recebidos. Informe o que foi <b>contado</b> — a
        diferença para o valor esperado aparece no relatório de fechamento.
      </p>
      <div className="form">
        {FORMAS.map((f, i) => (
          <Campo key={f} rotulo={NOME_FORMA[f]}>
            <CampoDinheiro
              autoFocus={i === 0}
              valor={contados[f]}
              disabled={confirmar}
              aoMudar={(c) => setContados((x) => ({ ...x, [f]: c }))}
            />
          </Campo>
        ))}
        <Campo rotulo="Observação" largo>
          <input value={obs} onChange={(e) => setObs(e.target.value)} maxLength={500} disabled={confirmar} />
        </Campo>
      </div>
      {confirmar && <div className="faixa faixa-alerta">Após confirmar, o caixa não pode ser reaberto nem alterado.</div>}
    </Modal>
  )
}

function ResultadoFechamento({ r, aoFechar }: { r: ResumoCaixa; aoFechar(): void }) {
  const { ocupado, executar } = useAcao()
  const total = r.conferencia.reduce((s, c) => s + Number(c.diferenca_centavos), 0)
  return (
    <Modal
      titulo={`Caixa #${r.caixa.id} fechado`}
      aoFechar={aoFechar}
      rodape={
        <>
          <button
            className="btn"
            disabled={ocupado}
            onClick={() =>
              executar(async () => {
                const loja = await configLoja()
                await window.adega.imprimir(htmlFechamentoCaixa(loja.nome_estabelecimento, r))
              })
            }
          >
            🖨 Imprimir
          </button>
          <button className="btn btn-primario" onClick={aoFechar}>
            Concluir
          </button>
        </>
      }
    >
      <div className="tabela-wrap">
        <table className="tabela">
          <thead>
            <tr>
              <th>Forma</th>
              <th className="num">Esperado</th>
              <th className="num">Contado</th>
              <th className="num">Diferença</th>
            </tr>
          </thead>
          <tbody>
            {r.conferencia.map((c) => (
              <tr key={c.forma}>
                <td>{NOME_FORMA[c.forma]}</td>
                <td className="num">{formatarReais(c.esperado_centavos)}</td>
                <td className="num">{formatarReais(c.contado_centavos)}</td>
                <td className={`num ${Number(c.diferenca_centavos) < 0 ? 'neg' : Number(c.diferenca_centavos) > 0 ? 'pos' : ''}`}>
                  {formatarReais(c.diferenca_centavos)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3}>Diferença total</td>
              <td className={`num ${total < 0 ? 'neg' : total > 0 ? 'pos' : ''}`}>{formatarReais(total)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="muted">{total === 0 ? 'Caixa conferido sem diferenças.' : total < 0 ? 'Faltou dinheiro.' : 'Sobrou dinheiro.'}</p>
    </Modal>
  )
}

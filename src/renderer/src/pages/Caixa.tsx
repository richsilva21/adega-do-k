import { useEffect, useState } from 'react'
import { Minus, Plus, Printer } from 'lucide-react'
import { Filete } from '@/components/Marca'
import { rpc, sb } from '@/lib/supabase'
import { formatarReais } from '@/lib/dinheiro'
import { formatarDataHora } from '@/lib/datas'
import { configLoja } from '@/lib/configuracoes'
import { htmlFechamentoCaixa } from '@/lib/comprovante'
import { FORMAS, NOME_FORMA, type Forma, type ResumoCaixa } from '@/lib/tipos'
import { Campo, CampoDinheiro, Carregando, Falha, Modal, useAcao, useAvisos, useDados } from '@/components/ui'
import { useAuth } from '@/lib/auth'
import { comLimiteDeTempo, estaOnline, useConexao } from '@/lib/conexao'
import { useSincronizacao } from '@/components/Sincronizador'
import { CACHE, ehErroDeRede, enfileirarMovimentoCaixa, gravarCache, lerCache } from '@/lib/offline'
import type { OperacaoOffline } from '../../../shared/tipos-ipc'

/** Variação de dinheiro na gaveta causada por operações offline ainda não enviadas. */
function dinheiroPendente(pendentes: OperacaoOffline[], caixaId: number): number {
  return pendentes
    .filter((p) => p.dados.caixaId === caixaId)
    .reduce((s, p) => {
      if (p.tipo === 'venda') {
        const din = p.dados.pagamentos.filter((x) => x.forma === 'dinheiro').reduce((a, x) => a + x.valor_centavos, 0)
        return s + din - p.dados.trocoCentavos
      }
      return s + (p.dados.tipo === 'suprimento' ? p.dados.valorCentavos : -p.dados.valorCentavos)
    }, 0)
}

export function Caixa() {
  const { online, marcarOffline } = useConexao()
  const { pendentes } = useSincronizacao()
  const { dados, carregando, falha, recarregar } = useDados(async () => {
    const daCopiaLocal = async () => {
      const c = await lerCache<{ resumo: ResumoCaixa; em: string }>(CACHE.resumoCaixa)
      return { resumo: c?.resumo ?? null, salvoEm: c?.em ?? '' }
    }
    if (!estaOnline()) return daCopiaLocal()
    try {
      const r = await rpc<ResumoCaixa | null>('resumo_caixa', { p_caixa_id: null })
      await gravarCache(CACHE.resumoCaixa, r ? { resumo: r, em: new Date().toISOString() } : null)
      await gravarCache(
        CACHE.caixa,
        r ? { id: Number(r.caixa.id), aberto_em: r.caixa.aberto_em, confirmadoEm: new Date().toISOString() } : null
      )
      return { resumo: r, salvoEm: null as string | null }
    } catch (e) {
      if (!ehErroDeRede(e)) throw e
      marcarOffline()
      return daCopiaLocal()
    }
  }, [online])
  const resumo = dados?.resumo ?? null
  const deCopiaLocal = !!dados && dados.salvoEm !== null
  const [mov, setMov] = useState<'suprimento' | 'sangria' | null>(null)
  const [fechando, setFechando] = useState(false)
  const [resultado, setResultado] = useState<ResumoCaixa | null>(null)

  useEffect(() => {
    if (!online) return
    const canal = sb()
      .channel(`tela-caixa-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'caixas' }, () => void recarregar())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'vendas' }, () => void recarregar())
      .subscribe()
    return () => {
      void sb().removeChannel(canal)
    }
  }, [recarregar, online])

  if (carregando && dados === null && !falha) return <Carregando />
  if (falha) return <Falha texto={falha} tentar={recarregar} />

  if (!resumo) {
    return (
      <>
        <AbrirCaixa aoAbrir={recarregar} online={online && !deCopiaLocal} />
        {resultado && <ResultadoFechamento r={resultado} aoFechar={() => setResultado(null)} />}
      </>
    )
  }

  const c = resumo.caixa
  const pendentesDoCaixa = pendentes.filter((p) => p.dados.caixaId === Number(c.id)).length
  const ajusteOffline = dinheiroPendente(pendentes, Number(c.id))
  const podeFechar = online && !deCopiaLocal && pendentesDoCaixa === 0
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
          <Plus size={16} strokeWidth={1.5} />
          Suprimento
        </button>
        <button className="btn" onClick={() => setMov('sangria')}>
          <Minus size={16} strokeWidth={1.5} />
          Sangria
        </button>
        <button
          className="btn btn-primario"
          disabled={!podeFechar}
          title={
            pendentesDoCaixa
              ? 'Envie as operações feitas sem internet antes de fechar'
              : podeFechar
                ? ''
                : 'Fechar o caixa precisa de internet'
          }
          onClick={() => setFechando(true)}
        >
          Fechar caixa
        </button>
      </div>
      {deCopiaLocal && (
        <div className="faixa faixa-alerta">
          Sem internet: mostrando a última cópia deste caixa guardada no computador
          {dados?.salvoEm ? ` (${formatarDataHora(dados.salvoEm)})` : ''}. Operações feitas sem internet ainda não
          aparecem nos valores abaixo.
        </div>
      )}
      {pendentesDoCaixa > 0 && (
        <div className="faixa faixa-info">
          {pendentesDoCaixa} operação(ões) deste caixa aguardando envio
          {ajusteOffline ? ` (efeito estimado no dinheiro da gaveta: ${formatarReais(ajusteOffline)})` : ''}. O caixa só
          pode ser fechado depois do envio.
        </div>
      )}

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
          caixaId={Number(c.id)}
          dinheiroEstimado={resumo.esperado.dinheiro + ajusteOffline}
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

function AbrirCaixa({ aoAbrir, online }: { aoAbrir(): void; online: boolean }) {
  const [valor, setValor] = useState<number | null>(null)
  const [obs, setObs] = useState('')
  const { ocupado, executar } = useAcao()
  const { avisar } = useAvisos()
  return (
    <div className="centro">
      <div className="cartao login">
        <h1>Abrir caixa</h1>
        <p className="muted">Conte o dinheiro de troco na gaveta e informe o valor inicial.</p>
        {!online && (
          <div className="faixa faixa-alerta">Sem internet: abrir o caixa precisa de conexão com o servidor.</div>
        )}
        <Campo rotulo="Valor inicial (troco)">
          <CampoDinheiro autoFocus valor={valor} aoMudar={setValor} />
        </Campo>
        <Campo rotulo="Observação">
          <input value={obs} onChange={(e) => setObs(e.target.value)} maxLength={300} />
        </Campo>
        <button
          className="btn btn-primario btn-grande"
          disabled={ocupado || valor === null || valor < 0 || !online}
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

function MovimentoCaixa(props: {
  tipo: 'suprimento' | 'sangria'
  caixaId: number
  dinheiroEstimado: number
  aoFechar(): void
  aoSalvar(): void
}) {
  const [valor, setValor] = useState<number | null>(null)
  const [motivo, setMotivo] = useState('')
  // chave fixa enquanto o formulário está aberto: repetir não duplica
  const [chave] = useState(() => crypto.randomUUID())
  const { ocupado, executar } = useAcao()
  const { avisar } = useAvisos()
  const { online, marcarOffline } = useConexao()
  const { perfil } = useAuth()
  const { filaDisponivel } = useSincronizacao()

  const registrarOffline = async () => {
    if (!filaDisponivel) throw new Error('A criptografia do Windows não está disponível; não é possível guardar offline.')
    if (props.tipo === 'sangria' && (valor ?? 0) > props.dinheiroEstimado) {
      throw new Error(`Sangria maior que o dinheiro estimado na gaveta (${formatarReais(props.dinheiroEstimado)}).`)
    }
    await enfileirarMovimentoCaixa({
      id: chave,
      perfil: perfil!,
      dados: { caixaId: props.caixaId, tipo: props.tipo, valorCentavos: valor!, motivo: motivo.trim() }
    })
    avisar('Sem internet: movimento salvo neste computador e será enviado quando a conexão voltar.', 'info')
    props.aoSalvar()
  }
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
                if (!online) return registrarOffline()
                try {
                  await comLimiteDeTempo(
                    rpc('movimentar_caixa', {
                      p_tipo: props.tipo,
                      p_valor_centavos: valor,
                      p_motivo: motivo,
                      p_chave: chave
                    }),
                    15_000
                  )
                } catch (e) {
                  if (!ehErroDeRede(e)) throw e
                  marcarOffline()
                  return registrarOffline()
                }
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
            <Printer size={16} strokeWidth={1.5} />
            Imprimir
          </button>
          <button className="btn btn-primario" onClick={aoFechar}>
            Concluir
          </button>
        </>
      }
    >
      <Filete rotulo="Conferência" coroa />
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

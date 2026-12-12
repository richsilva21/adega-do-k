import { useState } from 'react'
import { Printer } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { q, rpc, sb } from '@/lib/supabase'
import { formatarReais } from '@/lib/dinheiro'
import { fimDoDiaUTC, formatarDataHora, hojeISO, inicioDoDiaUTC } from '@/lib/datas'
import { useAuth } from '@/lib/auth'
import { carregarVenda, imprimirVenda, STATUS_VENDA, type VendaCompleta } from '@/lib/vendas'
import { haVendaEmAndamento } from './Vender'
import { FORMAS, NOME_FORMA, type Forma, type ResultadoVenda, type Venda } from '@/lib/tipos'
import { Campo, Carregando, ConfirmarComMotivo, Falha, Modal, Vazio, useAcao, useAvisos, useDados } from '@/components/ui'

type VendaLista = Venda & { clientes: { nome: string } | null }

const somar = (l: ResultadoVenda[], k: keyof ResultadoVenda) => l.reduce((s, r) => s + Number(r[k] ?? 0), 0)

export function Pedidos() {
  const { pode } = useAuth()
  const gestor = pode('admin', 'gerente')
  const [status, setStatus] = useState<'todas' | Venda['status']>('todas')
  const [de, setDe] = useState(hojeISO())
  const [ate, setAte] = useState(hojeISO())
  const [numero, setNumero] = useState('')
  const [aberta, setAberta] = useState<number | null>(null)

  const { dados, carregando, falha, recarregar } = useDados(async () => {
    let consulta = sb().from('vendas').select('*, clientes(nome)').order('id', { ascending: false }).limit(500)
    if (numero.trim()) {
      consulta = consulta.eq('id', Number(numero.replace(/\D/g, '')) || 0)
    } else {
      const a = inicioDoDiaUTC(de)
      const z = fimDoDiaUTC(ate)
      // venda finalizada conta pela data em que foi finalizada (como nos relatórios);
      // cancelada, pela data do cancelamento; pedido, pela data em que foi criado
      if (status === 'finalizada') consulta = consulta.gte('finalizada_em', a).lte('finalizada_em', z)
      else if (status === 'cancelada') consulta = consulta.gte('cancelada_em', a).lte('cancelada_em', z)
      else if (status === 'todas') {
        consulta = consulta.or(
          `and(finalizada_em.gte.${a},finalizada_em.lte.${z}),` +
            `and(finalizada_em.is.null,cancelada_em.gte.${a},cancelada_em.lte.${z}),` +
            `and(finalizada_em.is.null,cancelada_em.is.null,criado_em.gte.${a},criado_em.lte.${z})`
        )
      }
      if (status !== 'todas') consulta = consulta.eq('status', status)
    }
    const vendas = await q<VendaLista[]>(consulta)
    const ids = vendas.filter((v) => v.status === 'finalizada').map((v) => v.id)
    const resultados = ids.length
      ? await q<ResultadoVenda[]>(sb().from('vendas_resultado').select('*').in('venda_id', ids))
      : []
    return { vendas, resultados: new Map(resultados.map((r) => [Number(r.venda_id), r])) }
  }, [status, de, ate, numero])

  const vendas = dados?.vendas ?? null
  const resultados = [...(dados?.resultados.values() ?? [])]
  const total = somar(resultados, 'total_centavos')

  return (
    <>
      <div className="topo">
        <h1>Pedidos e vendas</h1>
      </div>
      <div className="linha">
        <Campo rotulo="Situação">
          <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="todas">Todas</option>
            <option value="aberta">Pedidos em aberto (todas as datas)</option>
            <option value="finalizada">Finalizadas</option>
            <option value="cancelada">Canceladas</option>
          </select>
        </Campo>
        <Campo rotulo="De">
          <input type="date" value={de} onChange={(e) => setDe(e.target.value)} disabled={status === 'aberta'} />
        </Campo>
        <Campo rotulo="Até">
          <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} disabled={status === 'aberta'} />
        </Campo>
        <Campo rotulo="Nº da venda">
          <input value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="ex.: 152" />
        </Campo>
      </div>
      {falha && <Falha texto={falha} tentar={recarregar} />}
      {carregando && !vendas ? (
        <Carregando />
      ) : (
        <div className="tabela-wrap">
          <table className="tabela">
            <thead>
              <tr>
                <th>Nº</th>
                <th>Data</th>
                <th>Cliente</th>
                <th>Situação</th>
                <th className="num">Total</th>
                <th className="num">Taxas</th>
                <th className="num">Líquido</th>
                {gestor && <th className="num">Lucro</th>}
              </tr>
            </thead>
            <tbody>
              {(vendas ?? []).map((v) => {
                const r = dados?.resultados.get(Number(v.id))
                return (
                <tr key={v.id} className="clicavel" onClick={() => setAberta(v.id)}>
                  <td>#{v.id}</td>
                  <td>{formatarDataHora(v.finalizada_em ?? v.criado_em)}</td>
                  <td>{v.clientes?.nome ?? <span className="muted">Consumidor</span>}</td>
                  <td>
                    <span className={`etiqueta ${STATUS_VENDA[v.status].classe}`}>{STATUS_VENDA[v.status].rotulo}</span>
                  </td>
                  <td className="num">{formatarReais(v.total_centavos)}</td>
                  <td className="num muted">{r ? formatarReais(r.taxas_centavos) : '—'}</td>
                  <td className="num">{r ? formatarReais(r.liquido_centavos) : '—'}</td>
                  {gestor && (
                    <td className={`num ${r && Number(r.lucro_centavos) < 0 ? 'neg' : ''}`}>
                      {r ? formatarReais(r.lucro_centavos) : '—'}
                    </td>
                  )}
                </tr>
                )
              })}
            </tbody>
            {!!vendas?.length && (
              <tfoot>
                <tr>
                  <td colSpan={4}>Finalizadas ({resultados.length})</td>
                  <td className="num">{formatarReais(total)}</td>
                  <td className="num">{formatarReais(somar(resultados, 'taxas_centavos'))}</td>
                  <td className="num">{formatarReais(somar(resultados, 'liquido_centavos'))}</td>
                  {gestor && <td className="num">{formatarReais(somar(resultados, 'lucro_centavos'))}</td>}
                </tr>
              </tfoot>
            )}
          </table>
          {!vendas?.length && <Vazio>Nenhuma venda no período</Vazio>}
        </div>
      )}
      {aberta && (
        <DetalheVenda
          id={aberta}
          aoFechar={() => setAberta(null)}
          aoMudar={() => {
            void recarregar()
          }}
        />
      )}
    </>
  )
}

function DetalheVenda({ id, aoFechar, aoMudar }: { id: number; aoFechar(): void; aoMudar(): void }) {
  const { pode } = useAuth()
  const { avisar } = useAvisos()
  const navegar = useNavigate()
  const { ocupado, executar } = useAcao()
  const [cancelando, setCancelando] = useState(false)
  const [devolvendo, setDevolvendo] = useState(false)
  const { dados, falha, recarregar } = useDados(() => carregarVenda(id), [id])

  if (!dados) {
    return (
      <Modal titulo={`Venda #${id}`} aoFechar={aoFechar}>
        {falha ? <Falha texto={falha} tentar={recarregar} /> : <Carregando />}
      </Modal>
    )
  }
  const { venda: v, itens, pagamentos, devolucoes } = dados
  const podeCancelar = v.status === 'aberta' || (v.status === 'finalizada' && pode('admin', 'gerente'))
  const podeDevolver =
    v.status === 'finalizada' && pode('admin', 'gerente') && itens.some((i) => i.quantidade > i.quantidade_devolvida)

  return (
    <Modal
      titulo={`Venda #${v.id}`}
      aoFechar={aoFechar}
      largura={760}
      rodape={
        <>
          {v.status === 'aberta' && (
            <button
              className="btn btn-primario"
              onClick={() => {
                if (
                  haVendaEmAndamento() &&
                  !window.confirm('Há uma venda em andamento na tela de venda. Substituir pelo pedido #' + v.id + '?')
                ) {
                  return
                }
                navegar(`/vender?pedido=${v.id}`)
              }}
            >
              Continuar pedido
            </button>
          )}
          {podeDevolver && (
            <button className="btn" onClick={() => setDevolvendo(true)}>
              Devolução
            </button>
          )}
          {podeCancelar && (
            <button className="btn btn-perigo" onClick={() => setCancelando(true)}>
              {v.status === 'aberta' ? 'Descartar pedido' : 'Cancelar venda'}
            </button>
          )}
          <button className="btn" disabled={ocupado} onClick={() => executar(() => imprimirVenda(v.id))}>
            <Printer size={16} strokeWidth={1.5} />
            Imprimir
          </button>
        </>
      }
    >
      <div className="linha">
        <span className={`etiqueta ${STATUS_VENDA[v.status].classe}`}>{STATUS_VENDA[v.status].rotulo}</span>
        <span className="muted">Criada em {formatarDataHora(v.criado_em)}</span>
        {v.finalizada_em && <span className="muted">· Finalizada em {formatarDataHora(v.finalizada_em)}</span>}
        {v.caixa_id && <span className="muted">· Caixa #{v.caixa_id}</span>}
      </div>
      <div className="muted">
        Cliente: {dados.cliente ?? 'Consumidor'} · Atendente: {dados.operador ?? '—'}
        {v.observacao && <> · Obs.: {v.observacao}</>}
      </div>
      {v.status === 'cancelada' && (
        <div className="falha">
          Cancelada em {formatarDataHora(v.cancelada_em)} — {v.motivo_cancelamento}
        </div>
      )}
      <div className="tabela-wrap">
        <table className="tabela">
          <thead>
            <tr>
              <th>Produto</th>
              <th className="num">Qtd</th>
              <th className="num">Unitário</th>
              <th className="num">Total</th>
              <th className="num">Devolvido</th>
            </tr>
          </thead>
          <tbody>
            {itens.map((i) => (
              <tr key={i.id}>
                <td>{i.descricao}</td>
                <td className="num">{i.quantidade}</td>
                <td className="num">{formatarReais(i.preco_unitario_centavos)}</td>
                <td className="num">{formatarReais(i.total_centavos)}</td>
                <td className="num">{i.quantidade_devolvida || '—'}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3}>
                Subtotal {formatarReais(v.subtotal_centavos)}
                {Number(v.desconto_centavos) > 0 && <> · Desconto − {formatarReais(v.desconto_centavos)}</>}
              </td>
              <td className="num">{formatarReais(v.total_centavos)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
      {pagamentos.length > 0 && (
        <div className="tabela-wrap">
          <table className="tabela">
            <thead>
              <tr>
                <th>Pagamento</th>
                <th className="num">Valor</th>
                <th className="num">Taxa</th>
              </tr>
            </thead>
            <tbody>
              {pagamentos.map((p, i) => (
                <tr key={i}>
                  <td>{NOME_FORMA[p.forma]}</td>
                  <td className="num">{formatarReais(p.valor_centavos)}</td>
                  <td className="num muted">
                    {Number(p.taxa_centavos ?? 0) > 0
                      ? `${formatarReais(p.taxa_centavos)} (${String(Number(p.taxa_percentual)).replace('.', ',')}%${
                          Number(p.taxa_fixa_centavos) ? ` + ${formatarReais(p.taxa_fixa_centavos)}` : ''
                        })`
                      : '—'}
                  </td>
                </tr>
              ))}
              {Number(v.troco_centavos) > 0 && (
                <tr>
                  <td className="muted">Troco</td>
                  <td className="num muted">− {formatarReais(v.troco_centavos)}</td>
                  <td />
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {dados.resultado && <ResultadoDaVenda r={dados.resultado} gestor={pode('admin', 'gerente')} />}
      {devolucoes.length > 0 && (
        <div>
          <h3>Devoluções</h3>
          {devolucoes.map((d) => (
            <div key={d.id} className="muted">
              #{d.id} · {formatarDataHora(d.criado_em)} · {formatarReais(d.valor_centavos)} em{' '}
              {NOME_FORMA[d.forma_reembolso as Forma]} — {d.motivo}
            </div>
          ))}
        </div>
      )}

      {cancelando && (
        <ConfirmarComMotivo
          titulo={v.status === 'aberta' ? `Descartar pedido #${v.id}` : `Cancelar venda #${v.id}`}
          texto={
            v.status === 'aberta'
              ? 'O pedido ficará registrado como cancelado.'
              : 'Os itens voltam ao estoque e o valor sai do caixa atual. Esta ação fica registrada na auditoria.'
          }
          rotuloBotao="Confirmar cancelamento"
          perigo
          aoFechar={() => setCancelando(false)}
          aoConfirmar={async (motivo) => {
            await rpc('cancelar_venda', { p_venda_id: v.id, p_motivo: motivo })
            avisar(`Venda #${v.id} cancelada.`)
            await recarregar()
            aoMudar()
          }}
        />
      )}
      {devolvendo && (
        <ModalDevolucao
          dados={dados}
          aoFechar={() => setDevolvendo(false)}
          aoConcluir={async () => {
            setDevolvendo(false)
            await recarregar()
            aoMudar()
          }}
        />
      )}
    </Modal>
  )
}

function ModalDevolucao({ dados, aoFechar, aoConcluir }: { dados: VendaCompleta; aoFechar(): void; aoConcluir(): void }) {
  const { avisar } = useAvisos()
  const { ocupado, executar } = useAcao()
  const [qtds, setQtds] = useState<Record<number, number>>({})
  const [retorna, setRetorna] = useState<Record<number, boolean>>({})
  const [forma, setForma] = useState<Forma>(dados.pagamentos[0]?.forma ?? 'dinheiro')
  const [motivo, setMotivo] = useState('')
  const v = dados.venda
  const fator = Number(v.subtotal_centavos) ? Number(v.total_centavos) / Number(v.subtotal_centavos) : 0
  const estimado = dados.itens.reduce(
    (s, i) => s + Math.round((Number(i.total_centavos) * (qtds[i.id] ?? 0) * fator) / i.quantidade),
    0
  )
  const selecionados = dados.itens.filter((i) => (qtds[i.id] ?? 0) > 0)

  return (
    <Modal
      titulo={`Devolução — venda #${v.id}`}
      aoFechar={aoFechar}
      largura={700}
      rodape={
        <>
          <button className="btn" onClick={aoFechar}>
            Voltar
          </button>
          <button
            className="btn btn-primario"
            disabled={ocupado || !selecionados.length || motivo.trim().length < 3}
            onClick={() =>
              executar(async () => {
                await rpc('registrar_devolucao', {
                  p_venda_id: v.id,
                  p_itens: selecionados.map((i) => ({
                    venda_item_id: i.id,
                    quantidade: qtds[i.id],
                    retorna_estoque: retorna[i.id] ?? true
                  })),
                  p_forma_reembolso: forma,
                  p_motivo: motivo
                })
                avisar('Devolução registrada.')
                aoConcluir()
              })
            }
          >
            Registrar devolução
          </button>
        </>
      }
    >
      <div className="tabela-wrap">
        <table className="tabela">
          <thead>
            <tr>
              <th>Produto</th>
              <th className="num">Disponível</th>
              <th className="num">Devolver</th>
              <th>Volta ao estoque?</th>
            </tr>
          </thead>
          <tbody>
            {dados.itens.map((i) => {
              const disp = i.quantidade - i.quantidade_devolvida
              return (
                <tr key={i.id}>
                  <td>{i.descricao}</td>
                  <td className="num">{disp}</td>
                  <td className="num" style={{ width: 110 }}>
                    <input
                      type="number"
                      min={0}
                      max={disp}
                      disabled={!disp}
                      value={qtds[i.id] ?? 0}
                      onChange={(e) =>
                        setQtds((q) => ({ ...q, [i.id]: Math.max(0, Math.min(disp, Math.floor(Number(e.target.value) || 0))) }))
                      }
                    />
                  </td>
                  <td>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={retorna[i.id] ?? true}
                        onChange={(e) => setRetorna((r) => ({ ...r, [i.id]: e.target.checked }))}
                      />
                      {retorna[i.id] ?? true ? 'Sim' : 'Não (avariado)'}
                    </label>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="form">
        <Campo rotulo="Reembolso em">
          <select value={forma} onChange={(e) => setForma(e.target.value as Forma)}>
            {FORMAS.map((f) => (
              <option key={f} value={f}>
                {NOME_FORMA[f]}
              </option>
            ))}
          </select>
        </Campo>
        <div className="indicador">
          <span>Valor estimado do reembolso</span>
          <strong>{formatarReais(estimado)}</strong>
        </div>
        <Campo rotulo="Motivo" largo>
          <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={300} />
        </Campo>
      </div>
      <p className="muted" style={{ fontSize: 13 }}>
        O valor é proporcional ao preço pago (inclui o desconto da venda) e sai do caixa aberto. O estorno no cartão/Pix
        deve ser feito na maquininha ou no banco.
      </p>
    </Modal>
  )
}

/** O que sobrou da venda: total, taxas, devoluções, líquido e (gerente/admin) custo e lucro. */
function ResultadoDaVenda({ r, gestor }: { r: ResultadoVenda; gestor: boolean }) {
  const linha = (rotulo: string, valor: number, classe = '') => (
    <div className="resultado-linha">
      <span>{rotulo}</span>
      <span className={`num ${classe}`}>{formatarReais(valor)}</span>
    </div>
  )
  return (
    <div className="resultado">
      {linha('Total da venda', Number(r.total_centavos))}
      {Number(r.devolvido_centavos) > 0 && linha('Devoluções', -Number(r.devolvido_centavos))}
      {linha('Taxas da maquininha', -Number(r.taxas_centavos))}
      <div className="resultado-linha resultado-destaque">
        <span>Líquido</span>
        <span className="num">{formatarReais(r.liquido_centavos)}</span>
      </div>
      {gestor && (
        <>
          {linha(r.custo_estimado ? 'Custo dos produtos (estimado)' : 'Custo dos produtos', -Number(r.custo_centavos))}
          <div className="resultado-linha resultado-destaque">
            <span>Lucro</span>
            <span className={`num ${Number(r.lucro_centavos) < 0 ? 'neg' : ''}`}>{formatarReais(r.lucro_centavos)}</span>
          </div>
        </>
      )}
    </div>
  )
}

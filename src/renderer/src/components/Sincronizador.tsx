import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { useAuth, useServidor } from '@/lib/auth'
import { comLimiteDeTempo, useConexao } from '@/lib/conexao'
import { atualizarCopiaLocal, incorporarNaCopia } from '@/lib/copia-local'
import {
  aoMudarFila,
  confirmarEnvio,
  criarOperacao,
  ehErroDeRede,
  enfileirar,
  enviarOperacao,
  resolverId,
  type Dados
} from '@/lib/offline'
import { dependentes, precisaEsperar, sincronizarFila, type RespostaEnvio, type ResultadoSincronizacao } from '@/lib/sincronizacao'
import { mensagemErro } from '@/lib/erros'
import { rpc } from '@/lib/supabase'
import { formatarReais } from '@/lib/dinheiro'
import { formatarDataHora } from '@/lib/datas'
import type { OperacaoOffline } from '../../../shared/tipos-ipc'
import { ConfirmarComMotivo, Modal, useAcao, useAvisos } from './ui'

interface EstadoSincronizacao {
  /** Muda de referência a cada alteração da fila: serve de dependência para recarregar telas. */
  pendentes: OperacaoOffline[]
  sincronizando: boolean
  ultimo: ResultadoSincronizacao | null
  filaDisponivel: boolean
  sincronizarAgora(): Promise<void>
  recarregar(): Promise<void>
}

const Ctx = createContext<EstadoSincronizacao | null>(null)

export function ProvedorSincronizacao({ children }: { children: ReactNode }) {
  const { online, marcarOffline } = useConexao()
  const { perfil, sessaoConfirmada, pode } = useAuth()
  const { avisar } = useAvisos()
  const [pendentes, setPendentes] = useState<OperacaoOffline[]>([])
  const [sincronizando, setSincronizando] = useState(false)
  const [ultimo, setUltimo] = useState<ResultadoSincronizacao | null>(null)
  const [filaDisponivel, setFilaDisponivel] = useState(true)
  const travado = useRef(false)

  const recarregar = useCallback(async () => {
    setPendentes(await window.adega.fila.listar())
  }, [])

  const sincronizarAgora = useCallback(async () => {
    if (travado.current || !perfil || !sessaoConfirmada) return
    travado.current = true
    setSincronizando(true)
    try {
      const r = await sincronizarFila({
        listar: () => window.adega.fila.listar(),
        enviar: (op) => comLimiteDeTempo(enviarOperacao(op), 20_000),
        confirmar: confirmarEnvio,
        resolver: resolverId,
        remover: (id) => window.adega.fila.remover(id),
        marcarErro: (id, erro, tentativas) => window.adega.fila.atualizar(id, { status: 'erro', erro, tentativas }),
        usuarioId: perfil.id,
        podeEnviarDeOutros: pode('admin', 'gerente'),
        ehErroDeRede,
        mensagem: mensagemErro
      })
      setUltimo(r)
      if (r.interrompidaPorRede) marcarOffline()
      if (r.enviadas.length) {
        await incorporarNaCopia(r.enviadas)
        if (!r.interrompidaPorRede) void atualizarCopiaLocal(true)
        avisar(`${r.enviadas.length} operação(ões) enviada(s) ao servidor.`)
      }
      if (r.comDivergencia) {
        avisar(
          `${r.comDivergencia} operação(ões) com algo a conferir. Um gerente deve ver Relatórios › Feitas sem internet.`,
          'info'
        )
      }
    } finally {
      travado.current = false
      setSincronizando(false)
      await recarregar()
    }
  }, [perfil, sessaoConfirmada, pode, marcarOffline, avisar, recarregar])

  useEffect(() => {
    void window.adega.fila.disponivel().then(setFilaDisponivel)
    void recarregar()
    return aoMudarFila(() => void recarregar())
  }, [recarregar])

  // Envia ao (re)conectar, ao confirmar a sessão e a cada 30 s se houver pendências.
  const temPendentes = pendentes.some((p) => p.status === 'pendente')
  useEffect(() => {
    if (online && sessaoConfirmada && temPendentes) void sincronizarAgora()
  }, [online, sessaoConfirmada, temPendentes, sincronizarAgora])
  useEffect(() => {
    if (!online || !sessaoConfirmada || !temPendentes) return
    const t = setInterval(() => void sincronizarAgora(), 30_000)
    return () => clearInterval(t)
  }, [online, sessaoConfirmada, temPendentes, sincronizarAgora])

  // Com internet, mantém a cópia local em dia para quando ela cair.
  useEffect(() => {
    if (!online || !sessaoConfirmada) return
    void atualizarCopiaLocal()
    const t = setInterval(() => void atualizarCopiaLocal(), 5 * 60_000)
    return () => clearInterval(t)
  }, [online, sessaoConfirmada])

  return (
    <Ctx.Provider value={{ pendentes, sincronizando, ultimo, filaDisponivel, sincronizarAgora, recarregar }}>
      {children}
    </Ctx.Provider>
  )
}

export function useSincronizacao(): EstadoSincronizacao {
  const c = useContext(Ctx)
  if (!c) throw new Error('useSincronizacao fora do provedor')
  return c
}

interface Opcoes {
  /** chave fixa enquanto o formulário está aberto: repetir não duplica */
  chave?: string
  /** regras conferidas neste computador antes de guardar sem internet */
  conferir?(): Promise<void>
}

/**
 * Registra uma operação: direto no servidor quando dá, senão na fila deste computador.
 * A chave é a mesma nos dois caminhos, então uma resposta perdida nunca vira repetição.
 * Devolve a resposta do servidor, ou null se ficou na fila.
 */
export function useRegistrar() {
  const { online, marcarOffline } = useServidor()
  const { perfil } = useAuth()
  const { filaDisponivel } = useSincronizacao()
  return useCallback(
    async <T extends Exclude<OperacaoOffline['tipo'], 'venda' | 'movimento_caixa'>>(
      tipo: T,
      dados: Dados<T>,
      { chave, conferir }: Opcoes = {}
    ): Promise<RespostaEnvio | null> => {
      const op = criarOperacao(tipo, perfil!, dados, chave)
      // depende de algo que ainda não foi enviado? então entra na fila, na ordem
      if (online && !precisaEsperar(op, await window.adega.fila.listar(), resolverId)) {
        try {
          const r = await comLimiteDeTempo(enviarOperacao(op, true), 15_000)
          void atualizarCopiaLocal(true)
          return r
        } catch (e) {
          if (!ehErroDeRede(e)) throw e
          marcarOffline()
        }
      }
      if (!filaDisponivel) {
        throw new Error('A criptografia do Windows não está disponível; não é possível guardar operações sem internet.')
      }
      await conferir?.()
      await enfileirar(op)
      return null
    },
    [online, marcarOffline, perfil, filaDisponivel]
  )
}

export const AVISO_NA_FILA = 'Salvo neste computador. Será enviado quando a conexão voltar.'

const NOME_CADASTRO = { produtos: 'Produto', categorias: 'Categoria', clientes: 'Cliente', fornecedores: 'Fornecedor' }

function descrever(op: OperacaoOffline): string {
  switch (op.tipo) {
    case 'venda':
      return `Venda — ${formatarReais(op.dados.totalCentavos)} (${op.dados.itens.length} item(ns))`
    case 'movimento_caixa':
      return `${op.dados.tipo === 'sangria' ? 'Sangria' : 'Suprimento'} — ${formatarReais(op.dados.valorCentavos)}`
    case 'abertura_caixa':
      return `Abertura de caixa — ${formatarReais(op.dados.valorInicialCentavos)}`
    case 'fechamento_caixa':
      return `Fechamento de caixa — ${formatarReais(op.dados.contados.dinheiro)} em dinheiro`
    case 'cancelamento':
      return `${op.dados.eraFinalizada ? 'Cancelamento de venda' : 'Descarte de pedido'} — ${formatarReais(op.dados.totalCentavos)}`
    case 'devolucao':
      return `Devolução — ${formatarReais(op.dados.valorCentavos)}`
    case 'cadastro':
      return `${NOME_CADASTRO[op.dados.tabela]} ${op.dados.novo ? '(novo)' : '(edição)'} — ${op.dados.nome}`
  }
}

/** Faixa de status exibida no topo de todas as telas. */
export function FaixaConexao() {
  const { online } = useConexao()
  const { sessaoConfirmada, usuarioId } = useAuth()
  const { pendentes, sincronizando, filaDisponivel } = useSincronizacao()
  const [aberto, setAberto] = useState(false)
  const comErro = pendentes.filter((p) => p.status === 'erro').length
  const aguardando = pendentes.length - comErro

  let texto: ReactNode = null
  let classe = 'faixa-info'
  if (!online) {
    classe = 'faixa-alerta'
    texto = (
      <>
        <b>Sem internet.</b> Vendas, caixa, cancelamentos, devoluções e cadastros continuam funcionando e ficam salvos
        neste computador{aguardando > 0 ? ` (${aguardando} aguardando envio)` : ''}.
        {!filaDisponivel && ' ATENÇÃO: a criptografia do Windows não está disponível — não é possível guardar vendas offline.'}
      </>
    )
  } else if (usuarioId && !sessaoConfirmada) {
    classe = 'faixa-alerta'
    texto = 'Reconectando ao servidor…'
  } else if (sincronizando) {
    texto = `Enviando ${aguardando} operação(ões) feita(s) sem internet…`
  } else if (comErro > 0) {
    classe = 'faixa-alerta'
    texto = `${comErro} operação(ões) feita(s) sem internet não foram aceitas pelo servidor e precisam de conferência.`
  } else if (aguardando > 0) {
    texto = `${aguardando} operação(ões) aguardando envio.`
  }
  if (!texto) return null

  return (
    <>
      <div className={`faixa ${classe} linha`}>
        <span style={{ flex: 1 }}>{texto}</span>
        {pendentes.length > 0 && (
          <button className="btn btn-peq" onClick={() => setAberto(true)}>
            Ver pendências ({pendentes.length})
          </button>
        )}
      </div>
      {aberto && <ModalPendencias aoFechar={() => setAberto(false)} />}
    </>
  )
}

function ModalPendencias({ aoFechar }: { aoFechar(): void }) {
  const { online } = useConexao()
  const { pode, perfil, sessaoConfirmada } = useAuth()
  const { pendentes, sincronizando, sincronizarAgora, recarregar } = useSincronizacao()
  const { ocupado, executar } = useAcao()
  const { avisar } = useAvisos()
  const [descartando, setDescartando] = useState<OperacaoOffline | null>(null)
  const gestor = pode('admin', 'gerente')

  return (
    <Modal
      titulo="Operações feitas sem internet"
      aoFechar={aoFechar}
      largura={820}
      rodape={
        <>
          <button className="btn" onClick={aoFechar}>
            Fechar
          </button>
          <button
            className="btn btn-primario"
            disabled={!online || !sessaoConfirmada || sincronizando}
            onClick={() => void sincronizarAgora()}
          >
            {sincronizando ? 'Enviando…' : 'Enviar agora'}
          </button>
        </>
      }
    >
      <p className="muted" style={{ fontSize: 13 }}>
        Estas operações estão salvas (criptografadas) neste computador e só saem da lista depois que o servidor
        confirma o recebimento. Reenviar nunca duplica. Uma operação que depende de outra recusada espera até que ela seja
        resolvida.
      </p>
      <div className="tabela-wrap">
        <table className="tabela">
          <thead>
            <tr>
              <th>Quando</th>
              <th>Operação</th>
              <th>Usuário</th>
              <th>Situação</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {pendentes.map((op) => (
              <tr key={op.id}>
                <td>{formatarDataHora(op.criadaEm)}</td>
                <td>{descrever(op)}</td>
                <td>{op.operadorNome}</td>
                <td>
                  {op.status === 'erro' ? (
                    <span className="etiqueta etiqueta-erro" title={op.erro}>
                      Recusada: {op.erro}
                    </span>
                  ) : op.operadorId !== perfil?.id && !gestor ? (
                    <span className="etiqueta etiqueta-alerta">Aguardando login de {op.operadorNome} ou de um gerente</span>
                  ) : (
                    <span className="etiqueta etiqueta-info">Aguardando envio</span>
                  )}
                </td>
                <td>
                  {op.status === 'erro' && (
                    <div className="acoes" style={{ justifyContent: 'flex-end' }}>
                      <button
                        className="btn btn-peq"
                        disabled={ocupado}
                        onClick={() =>
                          executar(async () => {
                            await window.adega.fila.atualizar(op.id, { status: 'pendente', erro: undefined })
                            await recarregar()
                          })
                        }
                      >
                        Tentar de novo
                      </button>
                      {gestor && (
                        <button
                          className="btn btn-peq btn-perigo"
                          disabled={!online || !sessaoConfirmada}
                          title={online ? '' : 'Precisa de internet para registrar o descarte na auditoria'}
                          onClick={() => setDescartando(op)}
                        >
                          Descartar
                        </button>
                      )}
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!pendentes.length && <div className="vazio">Nada pendente</div>}
      </div>
      {descartando && (
        <ConfirmarComMotivo
          titulo="Descartar operação"
          texto={
            <>
              <b>{descrever(descartando)}</b> de {formatarDataHora(descartando.criadaEm)} será removida deste computador
              sem entrar no caixa e no estoque. O descarte e todos os dados da operação ficam registrados na auditoria.
              Use apenas se a operação estiver realmente errada ou duplicada.
              {dependentes(descartando, pendentes).length > 0 && (
                <b>
                  {' '}
                  Atenção: {dependentes(descartando, pendentes).length} outra(s) operação(ões) da lista dependem desta e
                  também não poderão ser enviadas.
                </b>
              )}
            </>
          }
          rotuloBotao="Descartar"
          perigo
          aoFechar={() => setDescartando(null)}
          aoConfirmar={async (motivo) => {
            await rpc('registrar_descarte_offline', {
              p_chave: descartando.id,
              p_tipo: descartando.tipo,
              p_dados: descartando,
              p_motivo: motivo
            })
            await window.adega.fila.remover(descartando.id)
            await recarregar()
            avisar('Operação descartada e registrada na auditoria.')
          }}
        />
      )}
    </Modal>
  )
}

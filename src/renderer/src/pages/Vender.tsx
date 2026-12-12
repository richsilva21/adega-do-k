import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { buscarTodos, q, rpc, sb } from '@/lib/supabase'
import { formatarReais, percentualDe } from '@/lib/dinheiro'
import { imprimirVenda } from '@/lib/vendas'
import { useAuth } from '@/lib/auth'
import { comLimiteDeTempo, estaOnline, useConexao } from '@/lib/conexao'
import { configLoja } from '@/lib/configuracoes'
import { htmlComprovanteVenda } from '@/lib/comprovante'
import { CACHE, ehErroDeRede, enfileirarVenda, gravarCache, lerCache, type CaixaEmCache } from '@/lib/offline'
import { useSincronizacao } from '@/components/Sincronizador'
import type { DadosVendaOffline } from '../../../shared/tipos-ipc'
import { FORMAS, NOME_FORMA, type Forma, type Pagamento, type Pessoa, type Produto, type Venda, type VendaItem } from '@/lib/tipos'
import { CampoDinheiro, Campo, Modal, useAcao, useAvisos } from '@/components/ui'
import { Filete } from '@/components/Marca'
import { Minus, Plus, Printer, Search, Trash2, X } from 'lucide-react'

interface ItemCarrinho {
  produto_id: number
  nome: string
  preco_centavos: number
  quantidade: number
  estoque: number
}

const normalizar = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')

/**
 * Rascunho da venda em andamento. Fica fora do componente para não se perder quando o
 * atendente troca de tela (ex.: vai abrir o caixa com o cliente esperando). É por usuário
 * e só vive enquanto o programa está aberto.
 */
interface Rascunho {
  usuarioId: string
  carrinho: ItemCarrinho[]
  desconto: number | null
  clienteId: number | null
  observacao: string
  pedidoId: number | null
  assinaturaSalva: string | null
}
let rascunho: Rascunho | null = null

/** Há venda em andamento no PDV? (usado antes de substituir o carrinho por um pedido salvo) */
export function haVendaEmAndamento(): boolean {
  return !!rascunho && rascunho.carrinho.length > 0
}

export function Vender() {
  const { avisar, erro } = useAvisos()
  const { perfil } = useAuth()
  const inicial = rascunho && rascunho.usuarioId === perfil?.id ? rascunho : null
  const [params, setParams] = useSearchParams()
  const [produtos, setProdutos] = useState<Produto[]>([])
  const [clientes, setClientes] = useState<Pessoa[]>([])
  const [caixa, setCaixa] = useState<CaixaEmCache | null | undefined>(undefined)
  const [busca, setBusca] = useState('')
  const [selecionado, setSelecionado] = useState(0)
  const [carrinho, setCarrinho] = useState<ItemCarrinho[]>(inicial?.carrinho ?? [])
  const [desconto, setDesconto] = useState<number | null>(inicial?.desconto ?? 0)
  const [clienteId, setClienteId] = useState<number | null>(inicial?.clienteId ?? null)
  const [observacao, setObservacao] = useState(inicial?.observacao ?? '')
  const [pedidoId, setPedidoId] = useState<number | null>(inicial?.pedidoId ?? null)
  const [assinaturaSalva, setAssinaturaSalva] = useState<string | null>(inicial?.assinaturaSalva ?? null)
  const [pagando, setPagando] = useState(false)
  const [concluida, setConcluida] = useState<{
    id: number | null
    troco: number
    offline?: { chave: string; dados: DadosVendaOffline; criadaEm: string }
  } | null>(null)
  const buscaRef = useRef<HTMLInputElement>(null)
  const { ocupado, executar } = useAcao()
  const { online, marcarOffline } = useConexao()
  const { filaDisponivel } = useSincronizacao()
  const caixaAberto = !!caixa

  // Preço alterado (neste ou em outro computador) com o produto já no carrinho:
  // o carrinho passa a mostrar o preço do cadastro, que é o que o servidor cobra.
  useEffect(() => {
    if (!produtos.length || !carrinho.length) return
    const atual = (i: ItemCarrinho) => produtos.find((x) => x.id === i.produto_id)
    const desatualizados = carrinho.filter((i) => {
      const p = atual(i)
      return p && (p.preco_centavos !== i.preco_centavos || p.estoque !== i.estoque)
    })
    if (!desatualizados.length) return
    setCarrinho((c) =>
      c.map((i) => {
        const p = atual(i)
        return p ? { ...i, preco_centavos: p.preco_centavos, estoque: p.estoque } : i
      })
    )
    const precos = desatualizados
      .filter((i) => atual(i)!.preco_centavos !== i.preco_centavos)
      .map((i) => `${i.nome}: ${formatarReais(atual(i)!.preco_centavos)}`)
    if (precos.length) avisar(`Preço atualizado no carrinho — ${precos.join('; ')}`, 'info')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [produtos])

  useEffect(() => {
    if (!perfil) return
    rascunho = { usuarioId: perfil.id, carrinho, desconto, clienteId, observacao, pedidoId, assinaturaSalva }
  }, [perfil, carrinho, desconto, clienteId, observacao, pedidoId, assinaturaSalva])

  // ----------------------------------------------------------- dados
  // Online: busca no servidor e atualiza a cópia local. Sem internet: usa a cópia local.
  const carregarProdutos = useCallback(async () => {
    if (!estaOnline()) {
      setProdutos((await lerCache<Produto[]>(CACHE.produtos)) ?? [])
      return
    }
    try {
      const lista = await buscarTodos<Produto>((de, ate) =>
        sb().from('produtos').select('*').eq('ativo', true).order('nome').range(de, ate)
      )
      setProdutos(lista)
      await gravarCache(CACHE.produtos, lista)
    } catch (e) {
      if (!ehErroDeRede(e)) throw e
      marcarOffline()
      setProdutos((await lerCache<Produto[]>(CACHE.produtos)) ?? [])
    }
  }, [marcarOffline])

  const carregarClientes = useCallback(async () => {
    if (!estaOnline()) {
      setClientes((await lerCache<Pessoa[]>(CACHE.clientes)) ?? [])
      return
    }
    try {
      const lista = await buscarTodos<Pessoa>((de, ate) =>
        sb().from('clientes').select('*').eq('ativo', true).order('nome').range(de, ate)
      )
      setClientes(lista)
      await gravarCache(CACHE.clientes, lista)
    } catch (e) {
      if (!ehErroDeRede(e)) throw e
      setClientes((await lerCache<Pessoa[]>(CACHE.clientes)) ?? [])
    }
  }, [])

  const verificarCaixa = useCallback(async () => {
    if (!estaOnline()) {
      setCaixa(await lerCache<CaixaEmCache>(CACHE.caixa))
      return
    }
    try {
      const r = await q<{ id: number; aberto_em: string }[]>(
        sb().from('caixas').select('id, aberto_em').eq('status', 'aberto')
      )
      const c = r[0] ? { id: Number(r[0].id), aberto_em: r[0].aberto_em, confirmadoEm: new Date().toISOString() } : null
      setCaixa(c)
      await gravarCache(CACHE.caixa, c)
    } catch (e) {
      if (!ehErroDeRede(e)) throw e
      setCaixa(await lerCache<CaixaEmCache>(CACHE.caixa))
    }
  }, [])

  useEffect(() => {
    Promise.all([carregarProdutos(), verificarCaixa(), carregarClientes(), configLoja().catch(() => null)]).catch(erro)
    if (!online) return

    // Atualização ao vivo: preços/estoque alterados em outro computador
    const canal = sb()
      .channel(`pdv-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'produtos' }, () => void carregarProdutos().catch(() => {}))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'caixas' }, () => void verificarCaixa().catch(() => {}))
      .subscribe()
    return () => {
      void sb().removeChannel(canal)
    }
  }, [carregarProdutos, verificarCaixa, carregarClientes, erro, online])

  // Edição de pedido em aberto vindo da tela Pedidos (?pedido=ID)
  useEffect(() => {
    const id = Number(params.get('pedido'))
    if (!id) return
    executar(async () => {
      const venda = await q<Venda>(sb().from('vendas').select('*').eq('id', id).single())
      if (venda.status !== 'aberta') throw new Error('Este pedido não está mais em aberto.')
      const itens = await q<VendaItem[]>(sb().from('venda_itens').select('*').eq('venda_id', id).order('id'))
      const prods = await q<Produto[]>(sb().from('produtos').select('*').in('id', itens.map((i) => i.produto_id)))
      setCarrinho(
        itens.map((i) => {
          const p = prods.find((x) => x.id === i.produto_id)
          return {
            produto_id: i.produto_id,
            nome: i.descricao,
            preco_centavos: p?.preco_centavos ?? i.preco_unitario_centavos,
            quantidade: i.quantidade,
            estoque: p?.estoque ?? 0
          }
        })
      )
      setDesconto(Number(venda.desconto_centavos))
      setClienteId(venda.cliente_id)
      setObservacao(venda.observacao ?? '')
      setPedidoId(id)
      setAssinaturaSalva(null)
      avisar(`Pedido #${id} carregado para edição.`, 'info')
    }).finally(() => setParams({}, { replace: true }))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ----------------------------------------------------------- busca
  const resultados = useMemo(() => {
    const termo = normalizar(busca.replace(/^\d+\s*[*xX]\s*/, '').trim())
    if (!termo) return produtos.slice(0, 60)
    return produtos
      .filter(
        (p) =>
          p.codigo_barras === termo ||
          normalizar(p.nome).includes(termo) ||
          normalizar(p.marca ?? '').includes(termo) ||
          (p.codigo_barras ?? '').startsWith(termo)
      )
      .slice(0, 60)
  }, [busca, produtos])

  useEffect(() => setSelecionado(0), [busca])

  const adicionar = (p: Produto, qtd = 1) => {
    setCarrinho((c) => {
      const existente = c.find((i) => i.produto_id === p.id)
      if (existente) return c.map((i) => (i.produto_id === p.id ? { ...i, quantidade: i.quantidade + qtd } : i))
      return [...c, { produto_id: p.id, nome: p.nome, preco_centavos: p.preco_centavos, quantidade: qtd, estoque: p.estoque }]
    })
    setBusca('')
    buscaRef.current?.focus()
  }

  /** Enter na busca: "3*789..." adiciona 3 unidades; código de barras exato tem prioridade. */
  const confirmarBusca = () => {
    const m = busca.match(/^(\d+)\s*[*xX]\s*(.*)$/)
    const qtd = m ? Math.max(1, Number(m[1])) : 1
    const termo = (m ? m[2] : busca).trim()
    if (!termo && !m) return
    const exato = produtos.find((p) => p.codigo_barras && p.codigo_barras === termo)
    // Um código lido pelo leitor (só números, 8+ dígitos) que não existe NÃO pode cair no
    // primeiro produto da lista de busca: seria vender o produto errado.
    if (!exato && /^\d{8,}$/.test(termo)) {
      avisar(`Código de barras ${termo} não cadastrado`, 'erro')
      setBusca('')
      return
    }
    const alvo = exato ?? resultados[selecionado]
    if (alvo) adicionar(alvo, qtd)
    else avisar(`Produto "${termo}" não encontrado`, 'erro')
  }

  // ----------------------------------------------------------- totais
  const subtotal = carrinho.reduce((s, i) => s + i.preco_centavos * i.quantidade, 0)
  const descontoValido = Math.min(Math.max(desconto ?? 0, 0), subtotal)
  const total = subtotal - descontoValido
  const assinatura = JSON.stringify([carrinho.map((i) => [i.produto_id, i.quantidade]), descontoValido, clienteId, observacao])

  const limpar = () => {
    setCarrinho([])
    setDesconto(0)
    setClienteId(null)
    setObservacao('')
    setPedidoId(null)
    setAssinaturaSalva(null)
    setBusca('')
    buscaRef.current?.focus()
  }

  /** Grava (cria/atualiza) o pedido no servidor; só regrava se algo mudou. */
  const salvarPedido = async (): Promise<number> => {
    if (pedidoId && assinaturaSalva === assinatura) return pedidoId
    const id = await rpc<number>('salvar_pedido', {
      p_venda_id: pedidoId,
      p_itens: carrinho.map((i) => ({ produto_id: i.produto_id, quantidade: i.quantidade })),
      p_desconto_centavos: descontoValido,
      p_cliente_id: clienteId,
      p_observacao: observacao || null
    })
    setPedidoId(Number(id))
    setAssinaturaSalva(assinatura)
    return Number(id)
  }

  /** Antes de cobrar: o servidor calcula o total pelo preço do cadastro; se diferir da tela, não cobra. */
  const conferirTotal = async (id: number) => {
    const [salvo] = await q<{ total_centavos: number }[]>(sb().from('vendas').select('total_centavos').eq('id', id))
    if (salvo && Number(salvo.total_centavos) !== total) {
      setAssinaturaSalva(null)
      void carregarProdutos().catch(() => {})
      throw new Error(
        `O preço de algum produto mudou: o total agora é ${formatarReais(salvo.total_centavos)}. Confira o carrinho e receba de novo`
      )
    }
  }

  const guardarPedido = () =>
    executar(async () => {
      const id = await salvarPedido()
      avisar(`Pedido #${id} salvo em aberto. Retome em Pedidos.`)
      limpar()
    })

  // ----------------------------------------------------------- atalhos
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (pagando || concluida) return
      if (e.key === 'F2') {
        e.preventDefault()
        buscaRef.current?.focus()
      } else if (e.key === 'F4' && carrinho.length) {
        e.preventDefault()
        if (caixaAberto) setPagando(true)
        else avisar(online ? 'Abra o caixa antes de receber' : 'Sem caixa aberto conhecido neste computador', 'erro')
      } else if (e.key === 'F6' && carrinho.length && online) {
        e.preventDefault()
        void guardarPedido()
      }
    }
    window.addEventListener('keydown', tecla)
    return () => window.removeEventListener('keydown', tecla)
  })

  return (
    <div className="pdv">
      <section className="pdv-esq">
        <div className="topo">
          <h1>Vender</h1>
          {pedidoId && <span className="etiqueta etiqueta-info">Pedido #{pedidoId}</span>}
          <span className="espaco" />
          <div className="dica-atalhos">
            <span>
              <kbd>F2</kbd> buscar
            </span>
            <span>
              <kbd>F4</kbd> receber
            </span>
            <span>
              <kbd>F6</kbd> salvar pedido
            </span>
            <span>
              <kbd>3*</kbd> quantidade
            </span>
          </div>
        </div>
        {caixa === null && online && (
          <div className="faixa faixa-info">
            Nenhum caixa aberto. Dá para montar e salvar pedidos; para receber, <Link to="/caixa">abra o caixa</Link>
          </div>
        )}
        {caixa === null && !online && (
          <div className="faixa faixa-alerta">
            Sem internet e sem caixa aberto conhecido neste computador: não é possível receber até a conexão voltar
          </div>
        )}
        <div className="busca">
          <Search size={20} strokeWidth={1.5} aria-hidden />
        <input
          ref={buscaRef}
          autoFocus
          className="busca-grande"
          placeholder="Código de barras, nome ou marca"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              confirmarBusca()
            } else if (e.key === 'ArrowDown') {
              e.preventDefault()
              setSelecionado((s) => Math.min(s + 1, resultados.length - 1))
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              setSelecionado((s) => Math.max(s - 1, 0))
            } else if (e.key === 'Escape') {
              setBusca('')
            }
          }}
        />
        </div>
        <div className="resultados">
          {resultados.map((p, i) => (
            <button key={p.id} className={`produto-btn ${i === selecionado ? 'sel' : ''}`} onClick={() => adicionar(p)}>
              <span>{p.nome}</span>
              <small>{[p.marca, p.codigo_barras].filter(Boolean).join(' · ') || '—'}</small>
              <span className="preco num" style={{ textAlign: 'left' }}>
                {formatarReais(p.preco_centavos)}
              </span>
              <small className={p.estoque <= p.estoque_minimo ? 'neg' : ''}>{p.estoque} em estoque</small>
            </button>
          ))}
          {!resultados.length && <div className="vazio">Nenhum produto encontrado</div>}
        </div>
      </section>

      <aside className="pdv-dir">
        <div className="pdv-dir-cab">
          <h2>Itens</h2>
          <span className="muted mono">{carrinho.reduce((s, i) => s + i.quantidade, 0)} un.</span>
        </div>
        <div className="carrinho">
          {carrinho.map((i) => (
            <div key={i.produto_id} className="item-carrinho">
              <span className="nome">{i.nome}</span>
              <span className="num">{formatarReais(i.preco_centavos * i.quantidade)}</span>
              <div className="qtd">
                <button
                  className="btn btn-peq"
                  aria-label="Diminuir"
                  onClick={() =>
                    setCarrinho((c) =>
                      c.map((x) => (x.produto_id === i.produto_id ? { ...x, quantidade: Math.max(1, x.quantidade - 1) } : x))
                    )
                  }
                >
                  <Minus size={16} strokeWidth={1.5} />
                </button>
                <input
                  value={i.quantidade}
                  aria-label={`Quantidade de ${i.nome}`}
                  onFocus={(e) => e.target.select()}
                  inputMode="numeric"
                  onChange={(e) => {
                    const n = Math.max(1, Math.min(9999, Number(e.target.value.replace(/\D/g, '')) || 1))
                    setCarrinho((c) => c.map((x) => (x.produto_id === i.produto_id ? { ...x, quantidade: n } : x)))
                  }}
                />
                <button
                  className="btn btn-peq"
                  aria-label="Aumentar"
                  onClick={() =>
                    setCarrinho((c) => c.map((x) => (x.produto_id === i.produto_id ? { ...x, quantidade: x.quantidade + 1 } : x)))
                  }
                >
                  <Plus size={16} strokeWidth={1.5} />
                </button>
                <span className="muted num" style={{ marginLeft: 4 }}>
                  × {formatarReais(i.preco_centavos)}
                </span>
              </div>
              <div className="acoes" style={{ justifyContent: 'flex-end', alignItems: 'center' }}>
                {i.quantidade > i.estoque && <span className="etiqueta etiqueta-alerta">{i.estoque} em estoque</span>}
                <button
                  className="btn-icone"
                  title="Remover item"
                  aria-label="Remover item"
                  onClick={() => setCarrinho((c) => c.filter((x) => x.produto_id !== i.produto_id))}
                >
                  <Trash2 size={16} strokeWidth={1.5} />
                </button>
              </div>
            </div>
          ))}
          {!carrinho.length && <div className="vazio">Leia o código de barras ou escolha um produto</div>}
        </div>

        <div className="linha">
          <Campo rotulo="Desconto">
            <CampoDinheiro valor={desconto} aoMudar={setDesconto} />
          </Campo>
          <div className="acoes">
            {[5, 10].map((p) => (
              <button key={p} className="btn btn-peq" onClick={() => setDesconto(percentualDe(subtotal, p))}>
                {p}%
              </button>
            ))}
          </div>
        </div>
        <Campo rotulo="Cliente (opcional)">
          <select value={clienteId ?? ''} onChange={(e) => setClienteId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">Consumidor final</option>
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
                {c.telefone ? ` · ${c.telefone}` : ''}
              </option>
            ))}
          </select>
        </Campo>
        <Campo rotulo="Observação">
          <input value={observacao} onChange={(e) => setObservacao(e.target.value)} maxLength={300} />
        </Campo>

        <div className="total-bloco">
          <Filete coroa />
          {descontoValido > 0 && (
            <div className="subtotais num">
              <span>Subtotal {formatarReais(subtotal)}</span>
              <span>Desconto − {formatarReais(descontoValido)}</span>
            </div>
          )}
          <div className="total-grande num">
            <span>Total</span>
            <span>{formatarReais(total)}</span>
          </div>
        </div>
        <button
          className="btn btn-sucesso btn-grande"
          disabled={!carrinho.length || ocupado || !caixaAberto}
          onClick={() => setPagando(true)}
        >
          Receber pagamento <kbd>F4</kbd>
        </button>
        <div className="acoes">
          <button
            className="btn"
            disabled={!carrinho.length || ocupado || !online}
            title={online ? '' : 'Salvar pedido em aberto precisa de internet'}
            onClick={() => void guardarPedido()}
          >
            Salvar pedido <kbd>F6</kbd>
          </button>
          <button
            className="btn btn-perigo"
            disabled={!carrinho.length || ocupado}
            onClick={() => {
              if (pedidoId) avisar(`O pedido #${pedidoId} continua salvo em aberto. Cancele-o em Pedidos, se for o caso.`, 'info')
              limpar()
            }}
          >
            Limpar
          </button>
        </div>
      </aside>

      {pagando && (
        <ModalPagamento
          total={total}
          aoFechar={() => {
            setPagando(false)
            buscaRef.current?.focus()
          }}
          aoConfirmar={async (pagamentos, chave) => {
            const pago = pagamentos.reduce((s, p) => s + p.valor_centavos, 0)

            // Grava a venda na fila local. A chave é a mesma da tentativa online: se o
            // servidor chegou a registrar a venda, o envio posterior não a duplica.
            const registrarOffline = async (idPedido: number | null) => {
              if (!caixa) throw new Error('Sem internet e sem caixa aberto conhecido neste computador.')
              if (!filaDisponivel) {
                throw new Error('A criptografia do Windows não está disponível; não é possível guardar a venda offline.')
              }
              if (perfil?.papel === 'operador') {
                const loja = await configLoja()
                if (descontoValido > Math.floor((subtotal * loja.desconto_maximo_operador_pct) / 100)) {
                  throw new Error(`Desconto acima de ${loja.desconto_maximo_operador_pct}% exige um gerente.`)
                }
              }
              const dados: DadosVendaOffline = {
                caixaId: caixa.id,
                pedidoId: idPedido,
                itens: carrinho.map((i) => ({
                  produto_id: i.produto_id,
                  descricao: i.nome,
                  quantidade: i.quantidade,
                  preco_unitario_centavos: i.preco_centavos
                })),
                descontoCentavos: descontoValido,
                pagamentos,
                clienteId,
                clienteNome: clientes.find((c) => c.id === clienteId)?.nome ?? null,
                observacao: observacao || null,
                subtotalCentavos: subtotal,
                totalCentavos: total,
                trocoCentavos: pago - total
              }
              const op = await enfileirarVenda({ id: chave, perfil: perfil!, dados })
              // estoque estimado na cópia local, até a sincronização
              const atualizados = produtos.map((p) => {
                const it = carrinho.find((i) => i.produto_id === p.id)
                return it ? { ...p, estoque: p.estoque - it.quantidade } : p
              })
              setProdutos(atualizados)
              await gravarCache(CACHE.produtos, atualizados)
              setConcluida({ id: null, troco: pago - total, offline: { chave, dados, criadaEm: op.criadaEm } })
            }

            if (!online) {
              await registrarOffline(pedidoId)
            } else {
              let idPedido = pedidoId
              try {
                idPedido = await comLimiteDeTempo(salvarPedido(), 15_000)
                await comLimiteDeTempo(conferirTotal(idPedido), 15_000)
                await comLimiteDeTempo(
                  rpc('finalizar_venda', { p_venda_id: idPedido, p_pagamentos: pagamentos, p_chave: chave }),
                  15_000
                )
                setConcluida({ id: idPedido, troco: pago - total })
                void carregarProdutos().catch(() => {})
              } catch (e) {
                if (!ehErroDeRede(e)) throw e
                marcarOffline()
                await registrarOffline(idPedido)
              }
            }
            setPagando(false)
            limpar()
          }}
        />
      )}

      {concluida && (
        <Modal
          titulo={concluida.id ? `Venda #${concluida.id} concluída` : 'Venda registrada sem internet'}
          aoFechar={() => {
            setConcluida(null)
            buscaRef.current?.focus()
          }}
          rodape={
            <>
              <button
                className="btn"
                onClick={() =>
                  executar(async () => {
                    if (concluida.id) return imprimirVenda(concluida.id)
                    const o = concluida.offline!
                    const loja = await configLoja()
                    const r = await window.adega.imprimir(
                      htmlComprovanteVenda({
                        estabelecimento: loja.nome_estabelecimento,
                        rodape: loja.rodape_comprovante,
                        identificacao: `OFFLINE ${o.chave.slice(0, 8).toUpperCase()}`,
                        venda: {
                          id: 0,
                          status: 'finalizada',
                          cliente_id: o.dados.clienteId,
                          caixa_id: o.dados.caixaId,
                          subtotal_centavos: o.dados.subtotalCentavos,
                          desconto_centavos: o.dados.descontoCentavos,
                          total_centavos: o.dados.totalCentavos,
                          troco_centavos: o.dados.trocoCentavos,
                          observacao: o.dados.observacao,
                          criado_por: perfil?.id ?? '',
                          criado_em: o.criadaEm,
                          finalizada_em: o.criadaEm,
                          cancelada_em: null,
                          motivo_cancelamento: null
                        },
                        itens: o.dados.itens.map((i, n) => ({
                          id: n,
                          venda_id: 0,
                          produto_id: i.produto_id,
                          descricao: i.descricao,
                          quantidade: i.quantidade,
                          preco_unitario_centavos: i.preco_unitario_centavos,
                          desconto_centavos: 0,
                          total_centavos: i.quantidade * i.preco_unitario_centavos,
                          quantidade_devolvida: 0
                        })),
                        pagamentos: o.dados.pagamentos,
                        cliente: o.dados.clienteNome,
                        operador: perfil?.nome
                      })
                    )
                    if (!r.ok && r.erro !== 'Impressão cancelada.') throw new Error(`Falha ao imprimir: ${r.erro}`)
                  })
                }
                disabled={ocupado}
              >
                <Printer size={16} strokeWidth={1.5} />
                Imprimir comprovante
              </button>
              <button
                className="btn btn-primario"
                autoFocus
                onClick={() => {
                  setConcluida(null)
                  buscaRef.current?.focus()
                }}
              >
                Nova venda (Enter)
              </button>
            </>
          }
        >
          {concluida.troco > 0 ? (
            <div className="total-grande">
              <span>Troco</span>
              <span>{formatarReais(concluida.troco)}</span>
            </div>
          ) : (
            <p>Pagamento registrado.</p>
          )}
          {concluida.offline && (
            <div className="faixa faixa-alerta">
              Sem internet: a venda foi salva neste computador e será enviada automaticamente quando a conexão voltar.
              Ela recebe o número definitivo no envio.
            </div>
          )}
        </Modal>
      )}
    </div>
  )
}

function ModalPagamento(props: {
  total: number
  aoFechar(): void
  aoConfirmar(pagamentos: Pagamento[], chave: string): Promise<void>
}) {
  // A chave é fixa durante o modal: repetir após falha de rede não duplica a venda.
  const [chave] = useState(() => crypto.randomUUID())
  const [pagamentos, setPagamentos] = useState<Pagamento[]>([])
  const [valor, setValor] = useState<number | null>(props.total)
  const { ocupado, executar } = useAcao()
  const valorRef = useRef<HTMLInputElement>(null)

  const pago = pagamentos.reduce((s, p) => s + p.valor_centavos, 0)
  const restante = Math.max(props.total - pago, 0)
  const pagoDinheiro = pagamentos.filter((p) => p.forma === 'dinheiro').reduce((s, p) => s + p.valor_centavos, 0)
  const troco = Math.max(pago - props.total, 0)
  const trocoInvalido = troco > pagoDinheiro
  const pronto = pago >= props.total && !trocoInvalido

  const adicionar = (forma: Forma) => {
    const v = valor ?? 0
    if (v <= 0) return
    // cartão e Pix não dão troco: lança no máximo o que falta
    const lancar = forma === 'dinheiro' ? v : Math.min(v, restante)
    if (lancar <= 0) return
    setPagamentos((l) => [...l, { forma, valor_centavos: lancar }])
    const novoRestante = Math.max(restante - lancar, 0)
    setValor(novoRestante || null)
    valorRef.current?.focus()
  }

  const enviando = useRef(false)
  const confirmar = () => {
    // a trava por ref vale já no mesmo instante; o estado 'ocupado' só depois do redesenho
    if (!pronto || ocupado || enviando.current) return
    enviando.current = true
    void executar(() => props.aoConfirmar(pagamentos, chave)).finally(() => {
      enviando.current = false
    })
  }

  return (
    <Modal
      titulo="Receber pagamento"
      aoFechar={() => !ocupado && props.aoFechar()}
      largura={620}
      rodape={
        <>
          <button className="btn" onClick={props.aoFechar} disabled={ocupado}>
            Voltar
          </button>
          <button className="btn btn-sucesso btn-grande" disabled={!pronto || ocupado} onClick={confirmar}>
            {ocupado ? 'Registrando…' : 'Concluir venda'}
          </button>
        </>
      }
    >
      <div className="grade">
        <div className="indicador">
          <span>Total</span>
          <strong>{formatarReais(props.total)}</strong>
        </div>
        <div className="indicador">
          <span>Falta</span>
          <strong className={restante ? 'neg' : ''}>{formatarReais(restante)}</strong>
        </div>
        <div className="indicador">
          <span>Troco</span>
          <strong className={troco ? 'pos' : ''}>{formatarReais(troco)}</strong>
        </div>
      </div>
      {props.total > 0 && (
        <>
          <Campo rotulo="Valor recebido" dica="Digite o valor e escolha a forma. Enter = dinheiro. Pode combinar formas.">
            <CampoDinheiro
              ref={valorRef}
              autoFocus
              valor={valor}
              aoMudar={setValor}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  if (pronto && (!valor || valor === 0)) confirmar()
                  else adicionar('dinheiro')
                }
              }}
            />
          </Campo>
          <div className="formas">
            {FORMAS.map((f) => (
              <button key={f} className="btn" onClick={() => adicionar(f)} disabled={ocupado}>
                {NOME_FORMA[f].replace('Cartão de ', '')}
              </button>
            ))}
          </div>
        </>
      )}
      {pagamentos.length > 0 && (
        <div className="tabela-wrap">
          <table className="tabela">
            <tbody>
              {pagamentos.map((p, i) => (
                <tr key={i}>
                  <td>{NOME_FORMA[p.forma]}</td>
                  <td className="num">{formatarReais(p.valor_centavos)}</td>
                  <td style={{ width: 40 }}>
                    <button
                      className="btn-icone"
                      onClick={() => setPagamentos((l) => l.filter((_, j) => j !== i))}
                      disabled={ocupado}
                      aria-label="Remover pagamento"
                    >
                      <X size={16} strokeWidth={1.5} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {trocoInvalido && <div className="falha">Troco só pode sair de pagamento em dinheiro. Ajuste os valores.</div>}
      <p className="muted" style={{ fontSize: 13 }}>
        Cartão e Pix são apenas registrados aqui: confirme a aprovação na maquininha ou no app do banco antes de concluir.
      </p>
    </Modal>
  )
}

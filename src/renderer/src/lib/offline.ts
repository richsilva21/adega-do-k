/** Operações e dados para uso sem internet. */
import { rpc } from './supabase'
import type { DadosCadastro, OperacaoOffline, PerfilLocal, TabelaCadastro } from '../../../shared/tipos-ipc'
import type { RespostaEnvio } from './sincronizacao'

export { ehErroDeRede } from './sincronizacao'

// ---------------------------------------------------------------------------
// Cache local (cópia dos dados do servidor para consulta offline)
// Guarda só o que veio do servidor; o efeito das operações pendentes é somado na
// leitura (lib/projecao.ts), para nunca contar a mesma operação duas vezes.
// ---------------------------------------------------------------------------
export const CACHE = {
  produtos: 'produtos',
  clientes: 'clientes',
  categorias: 'categorias',
  fornecedores: 'fornecedores',
  resumoCaixa: 'resumo-caixa',
  vendas: 'vendas-recentes',
  configLoja: 'config-loja',
  perfil: (id: string) => `perfil:${id}`
}

export async function lerCache<T>(chave: string): Promise<T | null> {
  try {
    return await window.adega.cache.obter<T>(chave)
  } catch {
    return null
  }
}

export async function gravarCache(chave: string, valor: unknown): Promise<void> {
  try {
    await window.adega.cache.gravar(chave, valor)
  } catch (e) {
    console.warn('Não foi possível atualizar o cache local', e)
  }
}

// ---------------------------------------------------------------------------
// Ids provisórios (negativos) de registros criados sem internet
// ---------------------------------------------------------------------------
const definitivos = new Map<number, number>()

export async function carregarIds(): Promise<void> {
  for (const [local, id] of Object.entries(await window.adega.ids.listar())) definitivos.set(Number(local), id)
}

/** Id definitivo, se o servidor já tiver confirmado; senão o próprio id. */
export function resolverId(id: number): number {
  return id < 0 ? (definitivos.get(id) ?? id) : id
}

let ultimoId = 0
export function novoIdLocal(): number {
  const n = Date.now() * 1000 + Math.floor(Math.random() * 1000)
  ultimoId = n > ultimoId ? n : ultimoId + 1
  return -ultimoId
}

/** "#152", ou "(a enviar)" enquanto o servidor não deu o número. */
export function numeroDe(id: number): string {
  const n = resolverId(Number(id))
  return n > 0 ? `#${n}` : '(a enviar)'
}

// ---------------------------------------------------------------------------
// Fila
// ---------------------------------------------------------------------------
export type Dados<T extends OperacaoOffline['tipo']> = Extract<OperacaoOffline, { tipo: T }>['dados']

export function criarOperacao<T extends OperacaoOffline['tipo']>(
  tipo: T,
  perfil: PerfilLocal,
  dados: Dados<T>,
  /** chave da tentativa online, quando houve: impede a operação de valer duas vezes */
  id: string = crypto.randomUUID()
): OperacaoOffline {
  return {
    id,
    tipo,
    criadaEm: new Date().toISOString(),
    operadorId: perfil.id,
    operadorNome: perfil.nome,
    status: 'pendente',
    tentativas: 0,
    dados
  } as unknown as OperacaoOffline
}

export async function enfileirar(op: OperacaoOffline): Promise<void> {
  await window.adega.fila.adicionar(op)
  await Promise.all([...ouvintes].map((fn) => fn()))
}

const semMudanca = (a: unknown, b: unknown) => (a ?? null) === (b ?? null)

/** Monta a operação de cadastro: novo leva tudo; edição leva só o que mudou e o valor anterior. */
export function dadosCadastro(
  tabela: TabelaCadastro,
  atual: { id: number } | null,
  campos: Record<string, unknown>,
  estoqueInicial = 0
): DadosCadastro | null {
  const nome = String(campos.nome ?? (atual as { nome?: string } | null)?.nome ?? '')
  if (!atual) return { tabela, registroId: novoIdLocal(), novo: true, nome, campos, base: {}, estoqueInicial }
  const antes = atual as unknown as Record<string, unknown>
  const mudou = Object.keys(campos).filter((k) => !semMudanca(campos[k], antes[k]))
  if (!mudou.length) return null
  return {
    tabela,
    registroId: atual.id,
    novo: false,
    nome,
    campos: Object.fromEntries(mudou.map((k) => [k, campos[k] ?? null])),
    base: Object.fromEntries(mudou.map((k) => [k, antes[k] ?? null])),
    estoqueInicial: 0
  }
}

/**
 * Envia uma operação ao servidor (idempotente pela chave = op.id).
 * aoVivo = feita agora, com internet: valem as regras estritas e o horário do servidor.
 */
export async function enviarOperacao(op: OperacaoOffline, aoVivo = false): Promise<RespostaEnvio> {
  const r = resolverId
  const quem = { p_realizada_em: op.criadaEm, p_operador_id: op.operadorId }
  switch (op.tipo) {
    case 'venda': {
      const d = op.dados
      return rpc('registrar_venda_offline', {
        p_chave: op.id,
        p_caixa_id: r(d.caixaId),
        p_itens: d.itens.map((i) => ({
          produto_id: r(i.produto_id),
          quantidade: i.quantidade,
          preco_unitario_centavos: i.preco_unitario_centavos
        })),
        p_pagamentos: d.pagamentos,
        p_desconto_centavos: d.descontoCentavos,
        p_cliente_id: d.clienteId === null ? null : r(d.clienteId),
        p_observacao: d.observacao,
        p_pedido_id: d.pedidoId,
        ...quem
      })
    }
    case 'movimento_caixa':
      return rpc('registrar_movimento_caixa_offline', {
        p_chave: op.id,
        p_caixa_id: r(op.dados.caixaId),
        p_tipo: op.dados.tipo,
        p_valor_centavos: op.dados.valorCentavos,
        p_motivo: op.dados.motivo,
        p_realizado_em: op.criadaEm,
        p_operador_id: op.operadorId
      })
    case 'abertura_caixa':
      return rpc('registrar_abertura_caixa_offline', {
        p_online: aoVivo,
        p_chave: op.id,
        p_valor_inicial_centavos: op.dados.valorInicialCentavos,
        p_observacao: op.dados.observacao,
        ...quem
      })
    case 'fechamento_caixa':
      return rpc('registrar_fechamento_caixa_offline', {
        p_online: aoVivo,
        p_chave: op.id,
        p_caixa_id: r(op.dados.caixaId),
        p_contados: op.dados.contados,
        p_observacao: op.dados.observacao,
        ...quem
      })
    case 'cancelamento':
      return rpc('registrar_cancelamento_offline', {
        p_online: aoVivo,
        p_chave: op.id,
        p_venda_id: r(op.dados.vendaId),
        p_motivo: op.dados.motivo,
        ...quem
      })
    case 'devolucao':
      return rpc('registrar_devolucao_offline', {
        p_online: aoVivo,
        p_chave: op.id,
        p_venda_id: r(op.dados.vendaId),
        p_caixa_id: r(op.dados.caixaId),
        p_itens: op.dados.itens.map((i) => ({
          indice: i.indice,
          quantidade: i.quantidade,
          retorna_estoque: i.retornaEstoque
        })),
        p_forma_reembolso: op.dados.forma,
        p_motivo: op.dados.motivo,
        p_valor_informado: op.dados.valorCentavos,
        ...quem
      })
    case 'cadastro': {
      const d = op.dados
      const campos = { ...d.campos }
      const base = { ...d.base }
      for (const c of [campos, base]) {
        for (const k of ['categoria_id', 'fornecedor_id']) if (typeof c[k] === 'number') c[k] = r(c[k] as number)
      }
      return rpc('registrar_cadastro_offline', {
        p_online: aoVivo,
        p_chave: op.id,
        p_tabela: d.tabela,
        p_id: d.novo ? null : r(d.registroId),
        p_dados: campos,
        p_base: base,
        p_estoque_inicial: d.estoqueInicial,
        ...quem
      })
    }
  }
}

/** Guarda em disco o id definitivo do registro criado pela operação. */
export async function confirmarEnvio(op: OperacaoOffline, resposta: RespostaEnvio): Promise<void> {
  let local: number | undefined
  let id: unknown
  if (op.tipo === 'venda') [local, id] = [op.dados.vendaLocalId, resposta.venda_id]
  else if (op.tipo === 'abertura_caixa') [local, id] = [op.dados.caixaLocalId, resposta.caixa_id]
  else if (op.tipo === 'cadastro' && op.dados.novo) [local, id] = [op.dados.registroId, resposta.id]
  if (local === undefined) return
  const definitivo = Number(id)
  if (!Number.isSafeInteger(definitivo) || definitivo <= 0) throw new Error('Resposta inesperada do servidor.')
  await window.adega.ids.gravar(local, definitivo)
  definitivos.set(local, definitivo)
}

// Notifica o sincronizador de que a fila mudou (nova operação).
const ouvintes = new Set<() => unknown>()
export function aoMudarFila(fn: () => unknown): () => void {
  ouvintes.add(fn)
  return () => ouvintes.delete(fn)
}

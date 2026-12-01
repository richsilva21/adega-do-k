/** Operações e dados para uso sem internet. */
import { rpc } from './supabase'
import type {
  DadosMovimentoCaixaOffline,
  DadosVendaOffline,
  OperacaoOffline
} from '../../../shared/tipos-ipc'
import type { Perfil } from './tipos'

export { ehErroDeRede } from './sincronizacao'

// ---------------------------------------------------------------------------
// Cache local (cópia dos dados para consulta offline)
// ---------------------------------------------------------------------------
export const CACHE = {
  produtos: 'produtos',
  clientes: 'clientes',
  caixa: 'caixa-aberto',
  resumoCaixa: 'resumo-caixa',
  configLoja: 'config-loja',
  perfil: (id: string) => `perfil:${id}`
}

export interface CaixaEmCache {
  id: number
  aberto_em: string
  /** quando esta informação foi confirmada pelo servidor */
  confirmadoEm: string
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
// Fila
// ---------------------------------------------------------------------------
type Novo<T> = { id: string; perfil: Perfil; dados: T }

export async function enfileirarVenda({ id, perfil, dados }: Novo<DadosVendaOffline>): Promise<OperacaoOffline> {
  const op: OperacaoOffline = {
    id,
    tipo: 'venda',
    criadaEm: new Date().toISOString(),
    operadorId: perfil.id,
    operadorNome: perfil.nome,
    status: 'pendente',
    tentativas: 0,
    dados
  }
  await window.adega.fila.adicionar(op)
  avisarMudancaNaFila()
  return op
}

export async function enfileirarMovimentoCaixa({
  id,
  perfil,
  dados
}: Novo<DadosMovimentoCaixaOffline>): Promise<OperacaoOffline> {
  const op: OperacaoOffline = {
    id,
    tipo: 'movimento_caixa',
    criadaEm: new Date().toISOString(),
    operadorId: perfil.id,
    operadorNome: perfil.nome,
    status: 'pendente',
    tentativas: 0,
    dados
  }
  await window.adega.fila.adicionar(op)
  avisarMudancaNaFila()
  return op
}

/** Envia uma operação ao servidor (idempotente pela chave = op.id). */
export async function enviarOperacao(op: OperacaoOffline): Promise<unknown> {
  if (op.tipo === 'venda') {
    const d = op.dados
    return rpc('registrar_venda_offline', {
      p_chave: op.id,
      p_caixa_id: d.caixaId,
      p_itens: d.itens.map((i) => ({
        produto_id: i.produto_id,
        quantidade: i.quantidade,
        preco_unitario_centavos: i.preco_unitario_centavos
      })),
      p_pagamentos: d.pagamentos,
      p_desconto_centavos: d.descontoCentavos,
      p_cliente_id: d.clienteId,
      p_observacao: d.observacao,
      p_realizada_em: op.criadaEm,
      p_operador_id: op.operadorId,
      p_pedido_id: d.pedidoId
    })
  }
  const d = op.dados
  return rpc('registrar_movimento_caixa_offline', {
    p_chave: op.id,
    p_caixa_id: d.caixaId,
    p_tipo: d.tipo,
    p_valor_centavos: d.valorCentavos,
    p_motivo: d.motivo,
    p_realizado_em: op.criadaEm,
    p_operador_id: op.operadorId
  })
}

// Notifica o sincronizador de que a fila mudou (nova operação).
const ouvintes = new Set<() => void>()
export function aoMudarFila(fn: () => void): () => void {
  ouvintes.add(fn)
  return () => ouvintes.delete(fn)
}
function avisarMudancaNaFila() {
  ouvintes.forEach((fn) => fn())
}

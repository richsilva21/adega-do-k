import { q, sb } from './supabase'
import { configLoja } from './configuracoes'
import { htmlComprovanteVenda } from './comprovante'
import { comLimiteDeTempo, estaOnline } from './conexao'
import { CACHE, ehErroDeRede, lerCache, resolverId } from './offline'
import { projetarVendas, type VendaLocal } from './projecao'
import type { Pagamento, ResultadoVenda, Venda, VendaItem } from './tipos'

export interface VendaCompleta extends VendaLocal {
  resultado: ResultadoVenda | null
}

/** Vendas recentes guardadas neste computador + operações ainda não enviadas. */
export async function vendasLocais(): Promise<VendaLocal[]> {
  const [copia, ops] = await Promise.all([lerCache<VendaLocal[]>(CACHE.vendas), window.adega.fila.listar()])
  return projetarVendas(copia ?? [], ops, resolverId)
}

/** Venda como este computador a vê, com ou sem internet. */
export async function obterVenda(idInformado: number): Promise<VendaCompleta> {
  const id = resolverId(Number(idInformado))
  if (id > 0 && estaOnline()) {
    try {
      const v = await comLimiteDeTempo(carregarVenda(id), 15_000)
      const local = projetarVendas([v], await window.adega.fila.listar(), resolverId).find((x) => Number(x.venda.id) === id)
      if (local) return { ...local, resultado: v.resultado }
    } catch (e) {
      if (!ehErroDeRede(e)) throw e
    }
  }
  const v = (await vendasLocais()).find((x) => Number(x.venda.id) === id)
  if (!v) throw new Error('Esta venda não está guardada neste computador. Consulte-a quando a internet voltar.')
  return { ...v, resultado: null }
}

async function carregarVenda(id: number): Promise<VendaCompleta> {
  const [venda, itens, pagamentos, devolucoes] = await Promise.all([
    q<Venda>(sb().from('vendas').select('*').eq('id', id).single()),
    q<VendaItem[]>(sb().from('venda_itens').select('*').eq('venda_id', id).order('id')),
    q<Pagamento[]>(sb().from('venda_pagamentos').select('*').eq('venda_id', id).order('id')),
    q<VendaLocal['devolucoes']>(sb().from('devolucoes').select('*').eq('venda_id', id).order('id'))
  ])
  const [cliente, operador, resultado] = await Promise.all([
    venda.cliente_id
      ? q<{ nome: string } | null>(sb().from('clientes').select('nome').eq('id', venda.cliente_id).maybeSingle())
      : Promise.resolve(null),
    q<{ nome: string } | null>(
      sb().from('perfis').select('nome').eq('id', (venda as Venda & { finalizada_por?: string }).finalizada_por ?? venda.criado_por).maybeSingle()
    ),
    venda.status === 'finalizada'
      ? q<ResultadoVenda | null>(sb().from('vendas_resultado').select('*').eq('venda_id', id).maybeSingle())
      : Promise.resolve(null)
  ])
  return {
    venda,
    itens,
    pagamentos,
    devolucoes,
    cliente: cliente?.nome ?? null,
    operador: operador?.nome ?? null,
    resultado
  }
}

export async function imprimirVenda(id: number): Promise<void> {
  const [v, loja] = await Promise.all([obterVenda(id), configLoja()])
  const r = await window.adega.imprimir(
    htmlComprovanteVenda({
      estabelecimento: loja.nome_estabelecimento,
      rodape: loja.rodape_comprovante,
      identificacao: Number(v.venda.id) > 0 ? undefined : v.codigo,
      venda: v.venda,
      itens: v.itens,
      pagamentos: v.pagamentos,
      cliente: v.cliente,
      operador: v.operador ?? undefined
    })
  )
  if (!r.ok && r.erro !== 'Impressão cancelada.') throw new Error(`Falha ao imprimir: ${r.erro ?? 'desconhecida'}`)
}

export const STATUS_VENDA: Record<Venda['status'], { rotulo: string; classe: string }> = {
  aberta: { rotulo: 'Em aberto', classe: 'etiqueta-info' },
  finalizada: { rotulo: 'Finalizada', classe: 'etiqueta-ok' },
  cancelada: { rotulo: 'Cancelada', classe: 'etiqueta-erro' }
}

import { q, sb } from './supabase'
import { configLoja } from './configuracoes'
import { htmlComprovanteVenda } from './comprovante'
import type { Pagamento, ResultadoVenda, Venda, VendaItem } from './tipos'

export interface VendaCompleta {
  venda: Venda
  itens: VendaItem[]
  pagamentos: Pagamento[]
  devolucoes: { id: number; valor_centavos: number; forma_reembolso: string; motivo: string; criado_em: string }[]
  cliente: string | null
  operador: string | null
  resultado: ResultadoVenda | null
}

export async function carregarVenda(id: number): Promise<VendaCompleta> {
  const [venda, itens, pagamentos, devolucoes] = await Promise.all([
    q<Venda>(sb().from('vendas').select('*').eq('id', id).single()),
    q<VendaItem[]>(sb().from('venda_itens').select('*').eq('venda_id', id).order('id')),
    q<Pagamento[]>(sb().from('venda_pagamentos').select('*').eq('venda_id', id).order('id')),
    q<VendaCompleta['devolucoes']>(sb().from('devolucoes').select('*').eq('venda_id', id).order('id'))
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
  const [v, loja] = await Promise.all([carregarVenda(id), configLoja()])
  const r = await window.adega.imprimir(
    htmlComprovanteVenda({
      estabelecimento: loja.nome_estabelecimento,
      rodape: loja.rodape_comprovante,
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

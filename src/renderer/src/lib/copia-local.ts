/**
 * Cópia local dos dados do servidor, renovada em segundo plano enquanto há internet. Sem ela,
 * ao cair a conexão, só haveria dados das telas que alguém tivesse aberto.
 */
import type { OperacaoOffline } from '../../../shared/tipos-ipc'
import { configLoja } from './configuracoes'
import { comLimiteDeTempo, estaOnline } from './conexao'
import { CACHE, ehErroDeRede, gravarCache, lerCache, resolverId } from './offline'
import { comDisponivel, projetarCadastro, projetarCaixa, projetarProdutos, projetarVendas, type VendaLocal } from './projecao'
import { buscarTodos, q, rpc, sb } from './supabase'
import type { Categoria, Pagamento, Pessoa, Produto, ResumoCaixa, Venda, VendaItem } from './tipos'

const DIAS_DE_VENDAS = 7
const LIMITE_VENDAS = 300

export interface ResumoEmCache {
  resumo: ResumoCaixa
  /** quando o servidor informou estes valores */
  em: string
}

/** Busca no servidor e guarda a cópia. */
export async function baixarTabela<T>(tabela: 'produtos' | 'categorias' | 'clientes' | 'fornecedores'): Promise<T[]> {
  const colunas =
    tabela === 'produtos'
      ? '*, componentes:produto_componentes!produto_componentes_produto_id_fkey(componente_id, quantidade, em_doses)'
      : '*'
  const lista = await buscarTodos<T>((de, ate) => sb().from(tabela).select(colunas as '*').order('nome').range(de, ate))
  await gravarCache(CACHE[tabela], lista)
  return lista
}

export async function baixarResumoCaixa(): Promise<ResumoEmCache | null> {
  const resumo = await rpc<ResumoCaixa | null>('resumo_caixa', { p_caixa_id: null })
  const r = resumo ? { resumo, em: new Date().toISOString() } : null
  await gravarCache(CACHE.resumoCaixa, r)
  return r
}

async function baixarVendas(): Promise<void> {
  type Linha = Venda & {
    finalizada_por: string | null
    clientes: { nome: string } | null
    venda_itens: VendaItem[]
    venda_pagamentos: Pagamento[]
    devolucoes: VendaLocal['devolucoes']
  }
  const desde = new Date(Date.now() - DIAS_DE_VENDAS * 864e5).toISOString()
  const [linhas, perfis] = await Promise.all([
    q<Linha[]>(
      sb()
        .from('vendas')
        .select('*, clientes(nome), venda_itens(*), venda_pagamentos(*), devolucoes(*)')
        .or(`status.eq.aberta,criado_em.gte.${desde}`)
        .order('id', { ascending: false })
        .limit(LIMITE_VENDAS)
    ),
    q<{ id: string; nome: string }[]>(sb().from('perfis').select('id, nome'))
  ])
  const nomes = new Map(perfis.map((p) => [p.id, p.nome]))
  const vendas: VendaLocal[] = linhas.map(({ clientes, venda_itens, venda_pagamentos, devolucoes, ...venda }) => ({
    venda,
    // a posição do item identifica o item na devolução offline: mesma ordem do servidor
    itens: [...venda_itens].sort((a, b) => a.id - b.id),
    pagamentos: venda_pagamentos,
    devolucoes,
    cliente: clientes?.nome ?? null,
    operador: nomes.get(venda.finalizada_por ?? venda.criado_por) ?? null
  }))
  await gravarCache(CACHE.vendas, vendas)
}

let emAndamento: Promise<void> | null = null

/**
 * Renova toda a cópia. Uma parte com falha não impede as outras.
 * aposMudanca: a renovação já em curso pode ter lido os dados antigos; faz outra em seguida.
 */
export function atualizarCopiaLocal(aposMudanca = false): Promise<void> {
  if (emAndamento && aposMudanca) return emAndamento.then(() => atualizarCopiaLocal())
  emAndamento ??= Promise.allSettled([
    baixarTabela('produtos'),
    baixarTabela('categorias'),
    baixarTabela('clientes'),
    baixarTabela('fornecedores'),
    baixarResumoCaixa(),
    baixarVendas(),
    configLoja(true)
  ])
    .then((r) => r.forEach((x) => x.status === 'rejected' && console.warn('Cópia local', x.reason)))
    .finally(() => {
      emAndamento = null
    })
  return emAndamento
}

/** Após uma venda online: o caixa e a venda já ficam certos se a internet cair em seguida. */
export async function incorporarVendaOnline(op: OperacaoOffline): Promise<void> {
  const vendas = (await lerCache<VendaLocal[]>(CACHE.vendas)) ?? []
  await gravarCache(CACHE.vendas, projetarVendas(vendas, [op], resolverId))
  await baixarResumoCaixa().catch(() => undefined)
}

/** Servidor quando dá; senão a cópia. Devolve também se os dados vieram da cópia. */
async function servidorOuCopia<T>(baixar: () => Promise<T>, copia: () => Promise<T>, aoCair: () => void) {
  if (!estaOnline()) return { dados: await copia(), daCopia: true }
  try {
    return { dados: await comLimiteDeTempo(baixar(), 20_000), daCopia: false }
  } catch (e) {
    if (!ehErroDeRede(e)) throw e
    aoCair()
    return { dados: await copia(), daCopia: true }
  }
}

type Linha = { produtos: Produto; categorias: Categoria; clientes: Pessoa; fornecedores: Pessoa }

/** Cadastro como este computador o vê: servidor (ou cópia) + operações ainda não enviadas. */
export async function carregarCadastro<T extends keyof Linha>(tabela: T, aoCair: () => void): Promise<Linha[T][]> {
  const { dados } = await servidorOuCopia<Linha[T][]>(
    () => baixarTabela<Linha[T]>(tabela),
    async () => (await lerCache<Linha[T][]>(CACHE[tabela])) ?? [],
    aoCair
  )
  const ops = await window.adega.fila.listar()
  return tabela === 'produtos'
    ? (comDisponivel(projetarProdutos(dados as Produto[], ops, resolverId)) as Linha[T][])
    : projetarCadastro(tabela, dados, ops, resolverId)
}

/** Caixa aberto como este computador o vê. copiaDe = horário dos dados, se vierem da cópia. */
export async function carregarCaixa(aoCair: () => void): Promise<{ resumo: ResumoCaixa | null; copiaDe: string | null }> {
  const { dados, daCopia } = await servidorOuCopia<ResumoEmCache | null>(
    baixarResumoCaixa,
    () => lerCache<ResumoEmCache>(CACHE.resumoCaixa),
    aoCair
  )
  const ops = await window.adega.fila.listar()
  return { resumo: projetarCaixa(dados?.resumo ?? null, ops, resolverId), copiaDe: daCopia ? (dados?.em ?? '') : null }
}

/**
 * Operações que acabaram de ser aceitas saem da fila; até a cópia ser renovada, o efeito
 * delas precisa estar na cópia (a internet pode cair de novo neste instante).
 */
export async function incorporarNaCopia(ops: OperacaoOffline[]): Promise<void> {
  const [produtos, categorias, clientes, fornecedores, caixa, vendas] = await Promise.all([
    lerCache<Produto[]>(CACHE.produtos),
    lerCache<Categoria[]>(CACHE.categorias),
    lerCache<Pessoa[]>(CACHE.clientes),
    lerCache<Pessoa[]>(CACHE.fornecedores),
    lerCache<ResumoEmCache>(CACHE.resumoCaixa),
    lerCache<VendaLocal[]>(CACHE.vendas)
  ])
  const resumo = projetarCaixa(caixa?.resumo ?? null, ops, resolverId)
  await gravarCache(CACHE.produtos, projetarProdutos(produtos ?? [], ops, resolverId))
  await gravarCache(CACHE.categorias, projetarCadastro('categorias', categorias ?? [], ops, resolverId))
  await gravarCache(CACHE.clientes, projetarCadastro('clientes', clientes ?? [], ops, resolverId))
  await gravarCache(CACHE.fornecedores, projetarCadastro('fornecedores', fornecedores ?? [], ops, resolverId))
  await gravarCache(CACHE.resumoCaixa, resumo ? { resumo, em: caixa?.em ?? new Date().toISOString() } : null)
  await gravarCache(CACHE.vendas, projetarVendas(vendas ?? [], ops, resolverId))
}

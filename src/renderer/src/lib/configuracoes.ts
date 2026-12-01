import { q, sb } from './supabase'
import { CACHE, ehErroDeRede, gravarCache, lerCache } from './offline'
import { estaOnline } from './conexao'

export interface ConfigLoja {
  nome_estabelecimento: string
  rodape_comprovante: string
  desconto_maximo_operador_pct: number
}

const PADRAO: ConfigLoja = {
  nome_estabelecimento: 'Adega',
  rodape_comprovante: 'Documento sem valor fiscal.',
  desconto_maximo_operador_pct: 10
}

let cache: ConfigLoja | null = null

/** Configurações da loja; sem internet usa a última cópia guardada no computador. */
export async function configLoja(forcar = false): Promise<ConfigLoja> {
  if (cache && !forcar) return cache
  if (!estaOnline()) return (await lerCache<ConfigLoja>(CACHE.configLoja)) ?? PADRAO
  try {
    const linhas = await q<{ chave: string; valor: unknown }[]>(sb().from('configuracoes').select('chave, valor'))
    const c: ConfigLoja = { ...PADRAO }
    for (const l of linhas) (c as unknown as Record<string, unknown>)[l.chave] = l.valor
    c.desconto_maximo_operador_pct = Number(c.desconto_maximo_operador_pct)
    cache = c
    await gravarCache(CACHE.configLoja, c)
    return c
  } catch (e) {
    if (!ehErroDeRede(e)) throw e
    return (await lerCache<ConfigLoja>(CACHE.configLoja)) ?? PADRAO
  }
}

export async function salvarConfigLoja(chave: keyof ConfigLoja, valor: string | number) {
  await q(sb().from('configuracoes').update({ valor }).eq('chave', chave).select())
  cache = null
}

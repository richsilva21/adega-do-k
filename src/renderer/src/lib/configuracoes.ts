import { q, sb } from './supabase'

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

export async function configLoja(forcar = false): Promise<ConfigLoja> {
  if (cache && !forcar) return cache
  const linhas = await q<{ chave: string; valor: unknown }[]>(sb().from('configuracoes').select('chave, valor'))
  cache = { ...PADRAO }
  for (const l of linhas) (cache as unknown as Record<string, unknown>)[l.chave] = l.valor
  return cache
}

export async function salvarConfigLoja(chave: keyof ConfigLoja, valor: string | number) {
  await q(sb().from('configuracoes').update({ valor }).eq('chave', chave).select())
  cache = null
}

/** Dinheiro é sempre tratado em centavos inteiros. Nunca usar float para somar valores. */

const fmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })

export function formatarReais(centavos: number | string | null | undefined): string {
  const n = Number(centavos ?? 0)
  return fmt.format(n / 100)
}

/**
 * Converte texto digitado ("12", "12,5", "1.234,56", "R$ 10,00", "12.50") em centavos.
 * Devolve null se o texto não for um valor válido.
 */
export function paraCentavos(texto: string): number | null {
  let s = String(texto ?? '').replace(/R\$|\s/g, '').trim()
  if (!s) return null
  const negativo = s.startsWith('-')
  if (negativo) s = s.slice(1)
  if (!/^[\d.,]+$/.test(s)) return null

  const ultimaVirgula = s.lastIndexOf(',')
  const ultimoPonto = s.lastIndexOf('.')
  let inteiro: string
  let decimal = ''
  if (ultimaVirgula >= 0) {
    // vírgula é o separador decimal; pontos são de milhar
    inteiro = s.slice(0, ultimaVirgula).replace(/\./g, '')
    decimal = s.slice(ultimaVirgula + 1)
    if (decimal.includes('.')) return null
  } else if (ultimoPonto >= 0 && s.length - ultimoPonto - 1 <= 2 && s.indexOf('.') === ultimoPonto) {
    // um único ponto com até 2 casas: decimal ("12.50")
    inteiro = s.slice(0, ultimoPonto)
    decimal = s.slice(ultimoPonto + 1)
  } else {
    inteiro = s.replace(/\./g, '')
  }
  if (!/^\d*$/.test(inteiro) || !/^\d{0,2}$/.test(decimal)) return null
  if (!inteiro && !decimal) return null
  const valor = Number(inteiro || '0') * 100 + Number((decimal + '00').slice(0, 2))
  if (!Number.isSafeInteger(valor)) return null
  return negativo ? -valor : valor
}

/** Valor em centavos para exibir num campo editável ("12,50"). */
export function centavosParaCampo(centavos: number | null | undefined): string {
  if (centavos === null || centavos === undefined) return ''
  const n = Math.abs(Number(centavos))
  const s = `${Math.floor(n / 100)},${String(n % 100).padStart(2, '0')}`
  return Number(centavos) < 0 ? `-${s}` : s
}

/** Percentual (0–100) de um valor em centavos, arredondado ao centavo. */
export function percentualDe(centavos: number, pct: number): number {
  return Math.round((centavos * pct) / 100)
}

/** "4,98" ou "4.98" -> 4.98 (percentual com até 3 casas). null se inválido. */
export function paraPercentual(texto: string): number | null {
  const s = String(texto ?? '').replace('%', '').trim().replace(',', '.')
  if (!/^\d{1,3}(\.\d{1,3})?$/.test(s)) return null
  return Number(s)
}

/** 4.98 -> "4,98" */
export function percentualParaCampo(v: number | string | null | undefined): string {
  if (v === null || v === undefined || v === '') return ''
  return String(Number(v)).replace('.', ',')
}

const FUSO = 'America/Sao_Paulo'

const fData = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit', year: 'numeric' })
const fDataHora = new Intl.DateTimeFormat('pt-BR', {
  timeZone: FUSO,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit'
})

export function formatarData(v: string | Date | null | undefined): string {
  if (!v) return ''
  // datas puras (aaaa-mm-dd) não devem sofrer conversão de fuso
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const [a, m, d] = v.split('-')
    return `${d}/${m}/${a}`
  }
  return fData.format(new Date(v))
}

export function formatarDataHora(v: string | Date | null | undefined): string {
  return v ? fDataHora.format(new Date(v)) : ''
}

/** Data de hoje (aaaa-mm-dd) no fuso da loja. */
export function hojeISO(): string {
  return new Date().toLocaleDateString('sv-SE', { timeZone: FUSO })
}

export function inicioDoMesISO(): string {
  return hojeISO().slice(0, 8) + '01'
}

/** Início do dia local em ISO UTC, para filtros de timestamptz. */
export function inicioDoDiaUTC(dataISO: string): string {
  return new Date(`${dataISO}T00:00:00-03:00`).toISOString()
}

export function fimDoDiaUTC(dataISO: string): string {
  return new Date(`${dataISO}T23:59:59.999-03:00`).toISOString()
}

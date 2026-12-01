/** Converte erros do Supabase/PostgreSQL/rede em mensagens claras para o balcão. */
export function mensagemErro(e: unknown): string {
  if (!e) return 'Erro desconhecido.'
  const err = e as { message?: string; code?: string; details?: string; status?: number; name?: string }
  const msg = err.message ?? String(e)

  if (/Failed to fetch|NetworkError|fetch failed|ERR_INTERNET|ERR_NAME_NOT_RESOLVED|Load failed/i.test(msg)) {
    return 'Sem conexão com o servidor. Verifique a internet e tente novamente.'
  }
  if (/Invalid login credentials/i.test(msg)) return 'Usuário ou senha incorretos.'
  if (/User is banned|banned/i.test(msg)) return 'Conta desativada. Fale com o administrador.'
  if (/JWT expired|invalid JWT|refresh_token/i.test(msg)) return 'Sua sessão expirou. Entre novamente.'
  if (/Email not confirmed/i.test(msg)) return 'Conta ainda não confirmada.'

  switch (err.code) {
    case '23505':
      if (/codigo_barras/.test(msg + (err.details ?? ''))) return 'Já existe um produto com esse código de barras.'
      if (/categorias_nome/.test(msg)) return 'Já existe uma categoria com esse nome.'
      return 'Registro duplicado.'
    case '23503':
      return 'Registro relacionado não encontrado.'
    case '23514':
      return 'Valor fora do permitido. Confira os campos.'
    case '42501':
      // mensagens das nossas funções já vêm em português
      return /permission denied|row-level security/i.test(msg) ? 'Você não tem permissão para esta operação.' : msg
    case 'PGRST301':
      return 'Sua sessão expirou. Entre novamente.'
  }
  return msg
}

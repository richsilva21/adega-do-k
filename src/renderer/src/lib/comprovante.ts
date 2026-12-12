import { formatarReais } from './dinheiro'
import { formatarDataHora } from './datas'
import { NOME_FORMA, type Forma, type Pagamento, type ResumoCaixa, type Venda, type VendaItem } from './tipos'

export function escapar(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

const ESTILO = `
  @page { margin: 4mm; }
  body { font-family: 'Consolas', 'Courier New', monospace; font-size: 12px; width: 72mm; margin: 0; color: #000; }
  h1 { font-size: 15px; text-align: center; margin: 0 0 4px; }
  .c { text-align: center; } .r { text-align: right; }
  hr { border: 0; border-top: 1px dashed #000; margin: 6px 0; }
  table { width: 100%; border-collapse: collapse; } td { vertical-align: top; padding: 1px 0; }
  .t { font-weight: bold; font-size: 14px; }
  .p { font-size: 10px; }
`

function pagina(corpo: string) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>Comprovante</title><style>${ESTILO}</style></head><body>${corpo}</body></html>`
}

export interface DadosComprovante {
  estabelecimento: string
  rodape: string
  venda: Venda
  itens: VendaItem[]
  pagamentos: Pagamento[]
  operador?: string
  cliente?: string | null
  /** Substitui "Nº <id>" (ex.: venda offline ainda sem número definitivo). */
  identificacao?: string
}

export function htmlComprovanteVenda(d: DadosComprovante): string {
  const { venda: v } = d
  const itens = d.itens
    .map(
      (i) => `<tr><td colspan="2">${escapar(i.descricao)}</td></tr>
      <tr><td>${i.quantidade} x ${formatarReais(i.preco_unitario_centavos)}${
        Number(i.desconto_centavos) ? ` - desc. ${formatarReais(i.desconto_centavos)}` : ''
      }</td><td class="r">${formatarReais(i.total_centavos)}</td></tr>`
    )
    .join('')
  const pags = d.pagamentos
    .map((p) => `<tr><td>${escapar(NOME_FORMA[p.forma as Forma] ?? p.forma)}</td><td class="r">${formatarReais(p.valor_centavos)}</td></tr>`)
    .join('')
  return pagina(`
    <h1>${escapar(d.estabelecimento)}</h1>
    <div class="c">COMPROVANTE DE VENDA ${d.identificacao ? escapar(d.identificacao) : `Nº ${v.id}`}</div>
    <div class="c p">${escapar(formatarDataHora(v.finalizada_em ?? v.criado_em))}</div>
    ${v.status === 'cancelada' ? '<div class="c t">*** VENDA CANCELADA ***</div>' : ''}
    ${v.status === 'aberta' ? '<div class="c t">*** PEDIDO EM ABERTO — NÃO PAGO ***</div>' : ''}
    <hr><table>${itens}</table><hr>
    <table>
      <tr><td>Subtotal</td><td class="r">${formatarReais(v.subtotal_centavos)}</td></tr>
      ${Number(v.desconto_centavos) ? `<tr><td>Desconto</td><td class="r">- ${formatarReais(v.desconto_centavos)}</td></tr>` : ''}
      <tr class="t"><td>TOTAL</td><td class="r">${formatarReais(v.total_centavos)}</td></tr>
    </table>
    ${pags ? `<hr><table>${pags}${Number(v.troco_centavos) ? `<tr><td>Troco</td><td class="r">${formatarReais(v.troco_centavos)}</td></tr>` : ''}</table>` : ''}
    <hr>
    ${d.cliente ? `<div class="p">Cliente: ${escapar(d.cliente)}</div>` : ''}
    ${d.operador ? `<div class="p">Atendente: ${escapar(d.operador)}</div>` : ''}
    <div class="c p" style="margin-top:6px">${escapar(d.rodape)}</div>
  `)
}

export function htmlFechamentoCaixa(estabelecimento: string, r: ResumoCaixa): string {
  const linhas = r.conferencia
    .map(
      (c) => `<tr><td>${escapar(NOME_FORMA[c.forma])}</td><td class="r">${formatarReais(c.esperado_centavos)}</td>
      <td class="r">${formatarReais(c.contado_centavos)}</td><td class="r">${formatarReais(c.diferenca_centavos)}</td></tr>`
    )
    .join('')
  const dif = r.conferencia.reduce((s, c) => s + Number(c.diferenca_centavos), 0)
  return pagina(`
    <h1>${escapar(estabelecimento)}</h1>
    <div class="c">FECHAMENTO DE CAIXA ${Number(r.caixa.id) > 0 ? `Nº ${r.caixa.id}` : '(SEM INTERNET)'}</div>
    <hr>
    <div class="p">Abertura: ${escapar(formatarDataHora(r.caixa.aberto_em))} — ${escapar(r.caixa.aberto_por_nome)}</div>
    <div class="p">Fechamento: ${escapar(formatarDataHora(r.caixa.fechado_em))} — ${escapar(r.caixa.fechado_por_nome)}</div>
    <div class="p">Valor inicial: ${formatarReais(r.caixa.valor_inicial_centavos)}</div>
    <div class="p">Vendas: ${r.vendas.quantidade} (${formatarReais(r.vendas.total_centavos)}) · Canceladas: ${r.vendas.canceladas}</div>
    <hr>
    <table><tr><td></td><td class="r">Esperado</td><td class="r">Contado</td><td class="r">Dif.</td></tr>${linhas}</table>
    <hr><div class="t">Diferença total: ${formatarReais(dif)}</div>
    ${r.caixa.observacao_fechamento ? `<div class="p">Obs.: ${escapar(r.caixa.observacao_fechamento)}</div>` : ''}
    <br><br><div class="c p">_______________________________<br>Assinatura</div>
  `)
}

import { useState } from 'react'
import { q, sb } from '@/lib/supabase'
import { formatarReais } from '@/lib/dinheiro'
import { formatarData, formatarDataHora, hojeISO, inicioDoMesISO } from '@/lib/datas'
import { baixarArquivo, centavosCsv, gerarCsv } from '@/lib/csv'
import { NOME_FORMA, type Forma } from '@/lib/tipos'
import { Campo, Carregando, Falha, Vazio, useDados } from '@/components/ui'

type Aba = 'resultado' | 'vendas' | 'produtos' | 'formas' | 'estoque' | 'caixa' | 'fechamentos' | 'offline'
const ABAS: { id: Aba; rotulo: string }[] = [
  { id: 'resultado', rotulo: 'Resultado' },
  { id: 'vendas', rotulo: 'Vendas por dia' },
  { id: 'produtos', rotulo: 'Mais vendidos' },
  { id: 'formas', rotulo: 'Formas de pagamento' },
  { id: 'estoque', rotulo: 'Estoque baixo' },
  { id: 'caixa', rotulo: 'Movimentações de caixa' },
  { id: 'fechamentos', rotulo: 'Aberturas e fechamentos' },
  { id: 'offline', rotulo: 'Feitas sem internet' }
]

type Linha = Record<string, any>

interface Coluna {
  titulo: string
  campo: string
  tipo?: 'dinheiro' | 'data' | 'dataHora' | 'forma' | 'num' | 'divergencias'
  total?: boolean
}

const COLUNAS: Record<Aba, Coluna[]> = {
  resultado: [
    { titulo: 'Dia', campo: 'dia', tipo: 'data' },
    { titulo: 'Vendas', campo: 'vendas', tipo: 'num', total: true },
    { titulo: 'Vendido', campo: 'bruto_centavos', tipo: 'dinheiro', total: true },
    { titulo: 'Devoluções', campo: 'devolvido_centavos', tipo: 'dinheiro', total: true },
    { titulo: 'Taxas', campo: 'taxas_centavos', tipo: 'dinheiro', total: true },
    { titulo: 'Líquido', campo: 'liquido_centavos', tipo: 'dinheiro', total: true },
    { titulo: 'Custo', campo: 'custo_centavos', tipo: 'dinheiro', total: true },
    { titulo: 'Lucro', campo: 'lucro_centavos', tipo: 'dinheiro', total: true }
  ],
  vendas: [
    { titulo: 'Dia', campo: 'dia', tipo: 'data' },
    { titulo: 'Vendas', campo: 'vendas', tipo: 'num', total: true },
    { titulo: 'Canceladas', campo: 'canceladas', tipo: 'num', total: true },
    { titulo: 'Bruto', campo: 'subtotal_centavos', tipo: 'dinheiro', total: true },
    { titulo: 'Descontos', campo: 'desconto_centavos', tipo: 'dinheiro', total: true },
    { titulo: 'Total vendido', campo: 'total_centavos', tipo: 'dinheiro', total: true },
    { titulo: 'Devoluções', campo: 'devolvido_centavos', tipo: 'dinheiro', total: true }
  ],
  produtos: [
    { titulo: 'Produto', campo: 'nome' },
    { titulo: 'Quantidade', campo: 'quantidade', tipo: 'num', total: true },
    { titulo: 'Devolvida', campo: 'devolvida', tipo: 'num', total: true },
    { titulo: 'Faturamento', campo: 'total_centavos', tipo: 'dinheiro', total: true }
  ],
  formas: [
    { titulo: 'Forma', campo: 'forma', tipo: 'forma' },
    { titulo: 'Vendas', campo: 'vendas', tipo: 'num' },
    { titulo: 'Recebido', campo: 'recebido_centavos', tipo: 'dinheiro', total: true },
    { titulo: 'Troco', campo: 'troco_centavos', tipo: 'dinheiro', total: true },
    { titulo: 'Devoluções', campo: 'devolvido_centavos', tipo: 'dinheiro', total: true },
    { titulo: 'Taxas', campo: 'taxas_centavos', tipo: 'dinheiro', total: true },
    { titulo: 'Líquido', campo: 'liquido_centavos', tipo: 'dinheiro', total: true }
  ],
  estoque: [
    { titulo: 'Produto', campo: 'nome' },
    { titulo: 'Categoria', campo: 'categoria' },
    { titulo: 'Marca', campo: 'marca' },
    { titulo: 'Estoque', campo: 'estoque', tipo: 'num' },
    { titulo: 'Mínimo', campo: 'estoque_minimo', tipo: 'num' },
    { titulo: 'Repor', campo: 'faltam', tipo: 'num', total: true }
  ],
  caixa: [
    { titulo: 'Data', campo: 'criado_em', tipo: 'dataHora' },
    { titulo: 'Caixa', campo: 'caixa_id' },
    { titulo: 'Tipo', campo: 'tipo' },
    { titulo: 'Forma', campo: 'forma', tipo: 'forma' },
    { titulo: 'Valor', campo: 'valor_centavos', tipo: 'dinheiro' },
    { titulo: 'Descrição', campo: 'descricao' },
    { titulo: 'Usuário', campo: 'usuario' }
  ],
  fechamentos: [
    { titulo: 'Caixa', campo: 'caixa_id' },
    { titulo: 'Abertura', campo: 'aberto_em', tipo: 'dataHora' },
    { titulo: 'Aberto por', campo: 'aberto_por' },
    { titulo: 'Fechamento', campo: 'fechado_em', tipo: 'dataHora' },
    { titulo: 'Fechado por', campo: 'fechado_por' },
    { titulo: 'Inicial', campo: 'valor_inicial_centavos', tipo: 'dinheiro' },
    { titulo: 'Esperado', campo: 'esperado_centavos', tipo: 'dinheiro', total: true },
    { titulo: 'Contado', campo: 'contado_centavos', tipo: 'dinheiro', total: true },
    { titulo: 'Diferença', campo: 'diferenca_centavos', tipo: 'dinheiro', total: true }
  ],
  offline: [
    { titulo: 'Tipo', campo: 'tipo' },
    { titulo: 'Nº', campo: 'registro_id' },
    { titulo: 'Realizada em', campo: 'realizada_em', tipo: 'dataHora' },
    { titulo: 'Enviada em', campo: 'sincronizada_em', tipo: 'dataHora' },
    { titulo: 'Usuário', campo: 'usuario' },
    { titulo: 'Valor', campo: 'valor_centavos', tipo: 'dinheiro', total: true },
    { titulo: 'Conferir', campo: 'divergencias', tipo: 'divergencias' }
  ]
}

/** Texto legível das divergências de uma operação offline. */
function descreverDivergencias(d: Record<string, any> | null): string {
  if (!d || !Object.keys(d).length) return 'OK'
  const partes: string[] = []
  if (d.estoque_negativo) {
    partes.push('Estoque negativo: ' + d.estoque_negativo.map((x: any) => `${x.nome} (${x.saldo})`).join(', '))
  }
  if (d.precos_diferentes) {
    partes.push(
      'Preço diferente: ' +
        d.precos_diferentes.map((x: any) => `${x.nome} ${formatarReais(x.cobrado)} × cadastro ${formatarReais(x.cadastro)}`).join(', ')
    )
  }
  if (d.desconto_acima_limite) partes.push('Desconto acima do limite do operador')
  if (d.caixa_ja_fechado) partes.push('Caixa já estava fechado no envio')
  if (d.sangria_acima_do_esperado !== undefined) partes.push('Sangria acima do dinheiro esperado')
  if (d.horario_informado !== undefined) partes.push('Horário do computador inválido; usado o horário do envio')
  if (d.caixa_ja_aberto) {
    const c = d.caixa_ja_aberto
    partes.push(
      `Outro computador já tinha aberto o caixa #${c.caixa_id} com ${formatarReais(c.valor_inicial_registrado)}; aqui foram contados ${formatarReais(c.valor_inicial_contado)}`
    )
  }
  if (d.fechamento_nao_aplicado) {
    const f = d.fechamento_nao_aplicado
    const motivo: Record<string, string> = {
      caixa_ja_fechado: 'o caixa já estava fechado',
      caixa_usado_por_outro_computador: 'outro computador também usou este caixa',
      movimento_depois_da_contagem: 'houve movimento depois da contagem'
    }
    const contado = Object.entries(f.contados ?? {})
      .filter(([, v]) => Number(v))
      .map(([k, v]) => `${NOME_FORMA[k as Forma] ?? k} ${formatarReais(Number(v))}`)
    partes.push(`Fechamento não aplicado: ${motivo[f.motivo] ?? f.motivo}. Contado: ${contado.join(', ') || formatarReais(0)}`)
  }
  if (d.venda_ja_cancelada) partes.push('A venda já estava cancelada')
  if (d.reembolso_em_outro_caixa !== undefined) partes.push(`Reembolso lançado no caixa #${d.reembolso_em_outro_caixa}`)
  if (d.reembolso_acima_do_esperado !== undefined) partes.push('Reembolso acima do dinheiro esperado')
  if (d.valor_devolvido) {
    partes.push(`Entregue ${formatarReais(d.valor_devolvido.entregue)} × calculado ${formatarReais(d.valor_devolvido.calculado)}`)
  }
  if (d.cadastro_ja_existia) partes.push(`Já existia em outro computador (#${d.cadastro_ja_existia.id}); mantido o que existia`)
  if (d.estoque_inicial_nao_lancado !== undefined) partes.push(`Estoque inicial de ${d.estoque_inicial_nao_lancado} não lançado`)
  if (d.alterado_em_outro_computador) {
    partes.push(
      'Alterado em outro computador e mantido: ' +
        Object.entries<any>(d.alterado_em_outro_computador)
          .map(([k, v]) => `${k.replace('_centavos', '').replace('_', ' ')} (aqui: ${k.endsWith('_centavos') ? formatarReais(v.informado_offline) : String(v.informado_offline ?? 'vazio')})`)
          .join(', ')
    )
  }
  if (d.cliente_nao_encontrado !== undefined) partes.push('Cliente não encontrado')
  return partes.join(' · ') || JSON.stringify(d)
}

const TIPO_CAIXA: Record<string, string> = {
  abertura: 'Abertura',
  suprimento: 'Suprimento',
  sangria: 'Sangria',
  devolucao: 'Devolução',
  venda: 'Venda',
  abertura_caixa: 'Abertura de caixa',
  fechamento_caixa: 'Fechamento de caixa',
  cancelamento: 'Cancelamento',
  cadastro: 'Cadastro'
}

function exibir(c: Coluna, v: any): string {
  if (v === null || v === undefined) return '—'
  switch (c.tipo) {
    case 'divergencias':
      return descreverDivergencias(v)
    case 'dinheiro':
      return formatarReais(v)
    case 'data':
      return formatarData(v)
    case 'dataHora':
      return formatarDataHora(v)
    case 'forma':
      return NOME_FORMA[v as Forma] ?? v
    default:
      return c.campo === 'tipo' ? (TIPO_CAIXA[v] ?? v) : String(v)
  }
}

function paraCsv(c: Coluna, v: any): string | number {
  if (v === null || v === undefined) return ''
  if (c.tipo === 'dinheiro') return centavosCsv(v)
  return exibir(c, v)
}

async function consultar(aba: Aba, de: string, ate: string): Promise<Linha[]> {
  const datas = { p_de: de, p_ate: ate }
  switch (aba) {
    case 'resultado':
      return q(sb().rpc('rel_resultado', datas))
    case 'vendas':
      return q(sb().rpc('rel_vendas_periodo', datas))
    case 'produtos':
      return q(sb().rpc('rel_produtos_mais_vendidos', { ...datas, p_limite: 100 }))
    case 'formas':
      return q(sb().rpc('rel_formas_pagamento', datas))
    case 'estoque':
      return q(sb().rpc('rel_estoque_baixo'))
    case 'caixa':
      return q(sb().rpc('rel_movimentos_caixa', datas))
    case 'fechamentos':
      return q(sb().rpc('rel_fechamentos', datas))
    case 'offline':
      return q(sb().rpc('rel_operacoes_offline', datas))
  }
}

export function Relatorios() {
  const [aba, setAba] = useState<Aba>('resultado')
  const [de, setDe] = useState(inicioDoMesISO())
  const [ate, setAte] = useState(hojeISO())
  const { dados, carregando, falha, recarregar } = useDados(() => consultar(aba, de, ate), [aba, de, ate])
  const colunas = COLUNAS[aba]
  const temTotal = colunas.some((c) => c.total)

  const exportar = () => {
    if (!dados) return
    baixarArquivo(
      `relatorio-${aba}-${de}-a-${ate}.csv`,
      gerarCsv(
        colunas.map((c) => c.titulo),
        dados.map((l) => colunas.map((c) => paraCsv(c, l[c.campo])))
      )
    )
  }

  return (
    <>
      <div className="topo">
        <h1>Relatórios</h1>
        <span className="espaco" />
        <button className="btn" onClick={exportar} disabled={!dados?.length}>
          Exportar CSV
        </button>
      </div>
      <div className="abas">
        {ABAS.map((a) => (
          <button key={a.id} className={aba === a.id ? 'ativa' : ''} onClick={() => setAba(a.id)}>
            {a.rotulo}
          </button>
        ))}
      </div>
      {aba !== 'estoque' && (
        <div className="linha">
          <Campo rotulo="De">
            <input type="date" value={de} onChange={(e) => setDe(e.target.value)} />
          </Campo>
          <Campo rotulo="Até">
            <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} />
          </Campo>
          <div className="acoes" style={{ alignSelf: 'flex-end' }}>
            <button
              className="btn btn-peq"
              onClick={() => {
                setDe(hojeISO())
                setAte(hojeISO())
              }}
            >
              Hoje
            </button>
            <button
              className="btn btn-peq"
              onClick={() => {
                setDe(inicioDoMesISO())
                setAte(hojeISO())
              }}
            >
              Este mês
            </button>
          </div>
        </div>
      )}
      {falha && <Falha texto={falha} tentar={recarregar} />}
      {carregando && !dados ? (
        <Carregando />
      ) : (
        <div className="tabela-wrap">
          <table className="tabela">
            <thead>
              <tr>
                {colunas.map((c) => (
                  <th key={c.campo} className={c.tipo === 'dinheiro' || c.tipo === 'num' ? 'num' : ''}>
                    {c.titulo}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(dados ?? []).map((l, i) => (
                <tr key={i}>
                  {colunas.map((c) => (
                    <td
                      key={c.campo}
                      className={`${c.tipo === 'dinheiro' || c.tipo === 'num' ? 'num' : ''} ${
                        ((c.campo === 'diferenca_centavos' || c.campo === 'lucro_centavos') && Number(l[c.campo]) < 0) ||
                        (c.tipo === 'divergencias' && l.com_divergencia)
                          ? 'neg'
                          : ''
                      }`}
                    >
                      {exibir(c, l[c.campo])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            {temTotal && !!dados?.length && (
              <tfoot>
                <tr>
                  {colunas.map((c, i) => (
                    <td key={c.campo} className={c.tipo === 'dinheiro' || c.tipo === 'num' ? 'num' : ''}>
                      {c.total
                        ? exibir(
                            c,
                            dados.reduce((s, l) => s + Number(l[c.campo] ?? 0), 0)
                          )
                        : i === 0
                          ? 'Total'
                          : ''}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
          {!dados?.length && <Vazio>Sem dados no período</Vazio>}
        </div>
      )}
    </>
  )
}

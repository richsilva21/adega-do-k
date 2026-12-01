import { useState } from 'react'
import { q, sb } from '@/lib/supabase'
import { fimDoDiaUTC, formatarDataHora, hojeISO, inicioDoDiaUTC } from '@/lib/datas'
import { Campo, Carregando, Falha, Modal, Vazio, useDados } from '@/components/ui'

interface Registro {
  id: number
  criado_em: string
  usuario_id: string | null
  acao: string
  entidade: string | null
  entidade_id: string | null
  detalhes: unknown
}

export function Auditoria() {
  const [de, setDe] = useState(hojeISO())
  const [ate, setAte] = useState(hojeISO())
  const [acao, setAcao] = useState('')
  const [detalhe, setDetalhe] = useState<Registro | null>(null)

  const { dados, carregando, falha, recarregar } = useDados(async () => {
    let c = sb()
      .from('auditoria')
      .select('*')
      .gte('criado_em', inicioDoDiaUTC(de))
      .lte('criado_em', fimDoDiaUTC(ate))
      .order('id', { ascending: false })
      .limit(1000)
    if (acao.trim()) c = c.ilike('acao', `%${acao.trim()}%`)
    const [registros, perfis] = await Promise.all([
      q<Registro[]>(c),
      q<{ id: string; nome: string }[]>(sb().from('perfis').select('id, nome'))
    ])
    const nomes = new Map(perfis.map((p) => [p.id, p.nome]))
    return registros.map((r) => ({ ...r, usuario: r.usuario_id ? nomes.get(r.usuario_id) ?? r.usuario_id : 'Sistema' }))
  }, [de, ate, acao])

  return (
    <>
      <div className="topo">
        <h1>Auditoria</h1>
        <span className="muted">Registro imutável das ações relevantes (até 1000 por consulta).</span>
      </div>
      <div className="linha">
        <Campo rotulo="De">
          <input type="date" value={de} onChange={(e) => setDe(e.target.value)} />
        </Campo>
        <Campo rotulo="Até">
          <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} />
        </Campo>
        <Campo rotulo="Ação contém">
          <input value={acao} onChange={(e) => setAcao(e.target.value)} placeholder="ex.: venda, caixa, usuario" />
        </Campo>
      </div>
      {falha && <Falha texto={falha} tentar={recarregar} />}
      {carregando && !dados ? (
        <Carregando />
      ) : (
        <div className="tabela-wrap">
          <table className="tabela">
            <thead>
              <tr>
                <th>Data</th>
                <th>Usuário</th>
                <th>Ação</th>
                <th>Registro</th>
              </tr>
            </thead>
            <tbody>
              {(dados ?? []).map((r) => (
                <tr key={r.id} className="clicavel" onClick={() => setDetalhe(r)}>
                  <td>{formatarDataHora(r.criado_em)}</td>
                  <td>{r.usuario}</td>
                  <td>{r.acao}</td>
                  <td>
                    {r.entidade} {r.entidade_id ? `#${r.entidade_id}` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!dados?.length && <Vazio>Nenhum registro.</Vazio>}
        </div>
      )}
      {detalhe && (
        <Modal titulo={`Auditoria #${detalhe.id}`} aoFechar={() => setDetalhe(null)} largura={760}>
          <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, margin: 0 }}>{JSON.stringify(detalhe.detalhes, null, 2)}</pre>
        </Modal>
      )}
    </>
  )
}

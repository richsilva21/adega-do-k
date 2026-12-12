import { useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import { q, sb } from '@/lib/supabase'
import { formatarReais } from '@/lib/dinheiro'
import { formatarDataHora } from '@/lib/datas'
import { useAuth, useServidor } from '@/lib/auth'
import { carregarCadastro } from '@/lib/copia-local'
import { dadosCadastro } from '@/lib/offline'
import { AVISO_NA_FILA, useRegistrar, useSincronizacao } from '@/components/Sincronizador'
import { STATUS_VENDA } from '@/lib/vendas'
import type { Pessoa, Venda } from '@/lib/tipos'
import { Campo, Carregando, Falha, Modal, Vazio, useAcao, useAvisos, useDados } from '@/components/ui'

type Tipo = 'clientes' | 'fornecedores'

/** Cadastro de clientes ou fornecedores, com histórico. */
export function Pessoas({ tipo }: { tipo: Tipo }) {
  const { pode } = useAuth()
  const { online, marcarOffline } = useServidor()
  const { pendentes } = useSincronizacao()
  const podeEditar = tipo === 'clientes' || pode('admin', 'gerente')
  const { dados, carregando, falha, recarregar } = useDados(
    () => carregarCadastro(tipo, marcarOffline),
    [tipo, online, pendentes]
  )
  const [busca, setBusca] = useState('')
  const [inativos, setInativos] = useState(false)
  const [editando, setEditando] = useState<Pessoa | 'novo' | null>(null)
  const [historico, setHistorico] = useState<Pessoa | null>(null)
  const titulo = tipo === 'clientes' ? 'Clientes' : 'Fornecedores'

  const lista = useMemo(() => {
    const t = busca.trim().toLowerCase()
    return (dados ?? []).filter(
      (p) =>
        (inativos || p.ativo) &&
        (!t ||
          p.nome.toLowerCase().includes(t) ||
          (p.documento ?? '').includes(t) ||
          (p.telefone ?? '').includes(t) ||
          (p.email ?? '').toLowerCase().includes(t))
    )
  }, [dados, busca, inativos])

  return (
    <>
      <div className="topo">
        <h1>{titulo}</h1>
        <span className="espaco" />
        {podeEditar && (
          <button className="btn btn-primario" onClick={() => setEditando('novo')}>
            <Plus size={16} strokeWidth={1.5} />
            Novo
          </button>
        )}
      </div>
      <div className="linha">
        <Campo rotulo="Buscar">
          <input autoFocus value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome, documento ou telefone" />
        </Campo>
        <label className="check" style={{ alignSelf: 'flex-end', paddingBottom: 10 }}>
          <input type="checkbox" checked={inativos} onChange={(e) => setInativos(e.target.checked)} /> Mostrar inativos
        </label>
      </div>
      {falha && <Falha texto={falha} tentar={recarregar} />}
      {carregando && !dados ? (
        <Carregando />
      ) : (
        <div className="tabela-wrap">
          <table className="tabela">
            <thead>
              <tr>
                <th>Nome</th>
                <th>{tipo === 'clientes' ? 'CPF/CNPJ' : 'CNPJ/CPF'}</th>
                <th>Telefone</th>
                <th>E-mail</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {lista.map((p) => (
                <tr key={p.id} className={p.ativo ? '' : 'inativo'}>
                  <td>
                    {p.nome}
                    {p.contato && <div className="muted" style={{ fontSize: 12 }}>Contato: {p.contato}</div>}
                  </td>
                  <td>{p.documento ?? '—'}</td>
                  <td>{p.telefone ?? '—'}</td>
                  <td>{p.email ?? '—'}</td>
                  <td>
                    <div className="acoes" style={{ justifyContent: 'flex-end' }}>
                      <button
                        className="btn btn-peq"
                        disabled={!online || p.id < 0}
                        title={online ? '' : 'O histórico precisa de internet'}
                        onClick={() => setHistorico(p)}
                      >
                        Histórico
                      </button>
                      {podeEditar && (
                        <button className="btn btn-peq" onClick={() => setEditando(p)}>
                          Editar
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!lista.length && <Vazio>Nenhum cadastro</Vazio>}
        </div>
      )}
      {editando && (
        <FormPessoa
          tipo={tipo}
          pessoa={editando === 'novo' ? null : editando}
          aoFechar={() => setEditando(null)}
          aoSalvar={() => {
            setEditando(null)
            void recarregar()
          }}
        />
      )}
      {historico &&
        (tipo === 'clientes' ? (
          <HistoricoCliente cliente={historico} aoFechar={() => setHistorico(null)} />
        ) : (
          <HistoricoFornecedor fornecedor={historico} aoFechar={() => setHistorico(null)} />
        ))}
    </>
  )
}

function FormPessoa(props: { tipo: Tipo; pessoa: Pessoa | null; aoFechar(): void; aoSalvar(): void }) {
  const p = props.pessoa
  const [f, setF] = useState({
    nome: p?.nome ?? '',
    documento: p?.documento ?? '',
    telefone: p?.telefone ?? '',
    email: p?.email ?? '',
    contato: p?.contato ?? '',
    observacoes: p?.observacoes ?? '',
    ativo: p?.ativo ?? true
  })
  const { ocupado, executar } = useAcao()
  const { avisar } = useAvisos()
  const registrar = useRegistrar()
  const [chave] = useState(() => crypto.randomUUID())
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }))
  const emailValido = !f.email.trim() || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())

  const salvar = () =>
    executar(async () => {
      const dados: Record<string, unknown> = {
        nome: f.nome.trim(),
        documento: f.documento.trim() || null,
        telefone: f.telefone.trim() || null,
        email: f.email.trim() || null,
        observacoes: f.observacoes.trim() || null,
        ativo: f.ativo
      }
      if (props.tipo === 'fornecedores') dados.contato = f.contato.trim() || null
      const op = dadosCadastro(props.tipo, p, dados)
      const r = op && (await registrar('cadastro', op, { chave }))
      avisar(op && !r ? AVISO_NA_FILA : 'Cadastro salvo.')
      props.aoSalvar()
    })

  return (
    <Modal
      titulo={`${p ? 'Editar' : 'Novo'} ${props.tipo === 'clientes' ? 'cliente' : 'fornecedor'}`}
      aoFechar={props.aoFechar}
      largura={640}
      rodape={
        <>
          <button className="btn" onClick={props.aoFechar}>
            Cancelar
          </button>
          <button className="btn btn-primario" disabled={!f.nome.trim() || !emailValido || ocupado} onClick={salvar}>
            Salvar
          </button>
        </>
      }
    >
      <div className="form">
        <Campo rotulo="Nome" largo>
          <input autoFocus value={f.nome} onChange={set('nome')} maxLength={160} />
        </Campo>
        <Campo rotulo="CPF/CNPJ">
          <input value={f.documento} onChange={set('documento')} maxLength={20} />
        </Campo>
        <Campo rotulo="Telefone">
          <input value={f.telefone} onChange={set('telefone')} maxLength={30} />
        </Campo>
        <Campo rotulo="E-mail" dica={emailValido ? undefined : 'E-mail inválido'}>
          <input value={f.email} onChange={set('email')} maxLength={160} />
        </Campo>
        {props.tipo === 'fornecedores' && (
          <Campo rotulo="Pessoa de contato">
            <input value={f.contato} onChange={set('contato')} maxLength={120} />
          </Campo>
        )}
        <Campo rotulo="Observações" largo>
          <textarea rows={3} value={f.observacoes} onChange={set('observacoes')} maxLength={1000} />
        </Campo>
        <label className="check campo-largo">
          <input type="checkbox" checked={f.ativo} onChange={(e) => setF((x) => ({ ...x, ativo: e.target.checked }))} /> Ativo
        </label>
      </div>
      <p className="muted" style={{ fontSize: 12 }}>
        Dados pessoais são protegidos pela LGPD: registre apenas o necessário para o atendimento.
      </p>
    </Modal>
  )
}

function HistoricoCliente({ cliente, aoFechar }: { cliente: Pessoa; aoFechar(): void }) {
  const { dados, falha, recarregar } = useDados(
    () => q<Venda[]>(sb().from('vendas').select('*').eq('cliente_id', cliente.id).order('id', { ascending: false }).limit(300)),
    [cliente.id]
  )
  const total = (dados ?? []).filter((v) => v.status === 'finalizada').reduce((s, v) => s + Number(v.total_centavos), 0)
  return (
    <Modal titulo={`Compras — ${cliente.nome}`} aoFechar={aoFechar} largura={720}>
      {falha && <Falha texto={falha} tentar={recarregar} />}
      {!dados ? (
        <Carregando />
      ) : (
        <>
          <div className="indicador">
            <span>Total comprado (finalizadas)</span>
            <strong>{formatarReais(total)}</strong>
          </div>
          <div className="tabela-wrap">
            <table className="tabela">
              <tbody>
                {dados.map((v) => (
                  <tr key={v.id}>
                    <td>#{v.id}</td>
                    <td>{formatarDataHora(v.finalizada_em ?? v.criado_em)}</td>
                    <td>
                      <span className={`etiqueta ${STATUS_VENDA[v.status].classe}`}>{STATUS_VENDA[v.status].rotulo}</span>
                    </td>
                    <td className="num">{formatarReais(v.total_centavos)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!dados.length && <Vazio>Nenhuma compra registrada</Vazio>}
          </div>
        </>
      )}
    </Modal>
  )
}

function HistoricoFornecedor({ fornecedor, aoFechar }: { fornecedor: Pessoa; aoFechar(): void }) {
  const { dados, falha, recarregar } = useDados(
    () =>
      q<
        {
          id: number
          quantidade: number
          custo_unitario_centavos: number | null
          motivo: string | null
          criado_em: string
          produtos: { nome: string } | null
        }[]
      >(
        sb()
          .from('movimentos_estoque')
          .select('*, produtos(nome)')
          .eq('fornecedor_id', fornecedor.id)
          .order('id', { ascending: false })
          .limit(300)
      ),
    [fornecedor.id]
  )
  return (
    <Modal titulo={`Entradas — ${fornecedor.nome}`} aoFechar={aoFechar} largura={760}>
      {falha && <Falha texto={falha} tentar={recarregar} />}
      {!dados ? (
        <Carregando />
      ) : (
        <div className="tabela-wrap">
          <table className="tabela">
            <thead>
              <tr>
                <th>Data</th>
                <th>Produto</th>
                <th className="num">Qtd</th>
                <th className="num">Custo un.</th>
                <th>Obs.</th>
              </tr>
            </thead>
            <tbody>
              {dados.map((m) => (
                <tr key={m.id}>
                  <td>{formatarDataHora(m.criado_em)}</td>
                  <td>{m.produtos?.nome}</td>
                  <td className="num">{m.quantidade}</td>
                  <td className="num">{m.custo_unitario_centavos !== null ? formatarReais(m.custo_unitario_centavos) : '—'}</td>
                  <td>{m.motivo}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!dados.length && <Vazio>Nenhuma entrada registrada para este fornecedor</Vazio>}
        </div>
      )}
    </Modal>
  )
}

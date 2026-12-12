import { useMemo, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { q, rpc, sb } from '@/lib/supabase'
import { formatarReais } from '@/lib/dinheiro'
import { formatarDataHora } from '@/lib/datas'
import { useAuth, useServidor } from '@/lib/auth'
import { carregarCadastro } from '@/lib/copia-local'
import { dadosCadastro } from '@/lib/offline'
import { AVISO_NA_FILA, useRegistrar, useSincronizacao } from '@/components/Sincronizador'
import { baixarArquivo, centavosCsv, gerarCsv } from '@/lib/csv'
import type { Categoria, Componente, Pessoa, Produto } from '@/lib/tipos'
import { Campo, CampoDinheiro, Carregando, Falha, Modal, Vazio, useAcao, useAvisos, useDados } from '@/components/ui'

interface Cadastros {
  produtos: Produto[]
  categorias: Categoria[]
  fornecedores: Pessoa[]
}

async function carregarCadastros(aoCair: () => void): Promise<Cadastros> {
  const [produtos, categorias, fornecedores] = await Promise.all([
    carregarCadastro('produtos', aoCair),
    carregarCadastro('categorias', aoCair),
    carregarCadastro('fornecedores', aoCair)
  ])
  return { produtos, categorias, fornecedores: fornecedores.filter((f) => f.ativo) }
}

const TIPOS_MOV: Record<string, string> = {
  entrada: 'Entrada',
  perda: 'Perda',
  ajuste: 'Ajuste',
  venda: 'Venda',
  cancelamento_venda: 'Cancelamento',
  devolucao: 'Devolução'
}

export function Produtos() {
  const { pode } = useAuth()
  const gestor = pode('admin', 'gerente')
  const { online, marcarOffline } = useServidor()
  const { pendentes } = useSincronizacao()
  const { dados, carregando, falha, recarregar } = useDados(() => carregarCadastros(marcarOffline), [online, pendentes])
  const [busca, setBusca] = useState('')
  const [categoria, setCategoria] = useState('')
  const [filtro, setFiltro] = useState<'ativos' | 'baixo' | 'inativos' | 'todos'>('ativos')
  const [editando, setEditando] = useState<Produto | 'novo' | null>(null)
  const [movimentando, setMovimentando] = useState<Produto | null>(null)
  const [compondo, setCompondo] = useState<Produto | null>(null)
  const [historico, setHistorico] = useState<Produto | null>(null)
  const [categoriasAberto, setCategoriasAberto] = useState(false)

  const lista = useMemo(() => {
    const t = busca.trim().toLowerCase()
    return (dados?.produtos ?? []).filter((p) => {
      if (filtro === 'ativos' && !p.ativo) return false
      if (filtro === 'inativos' && p.ativo) return false
      if (filtro === 'baixo' && !(p.ativo && !p.componentes?.length && p.estoque <= p.estoque_minimo)) return false
      if (categoria && String(p.categoria_id) !== categoria) return false
      if (!t) return true
      return (
        p.nome.toLowerCase().includes(t) || (p.marca ?? '').toLowerCase().includes(t) || (p.codigo_barras ?? '').includes(t)
      )
    })
  }, [dados, busca, categoria, filtro])

  const nomeCategoria = (id: number | null) => dados?.categorias.find((c) => c.id === id)?.nome ?? '—'

  const exportar = () => {
    baixarArquivo(
      'produtos.csv',
      gerarCsv(
        ['Código de barras', 'Nome', 'Categoria', 'Marca', ...(gestor ? ['Custo'] : []), 'Preço', 'Estoque', 'Estoque mínimo', 'Ativo'],
        lista.map((p) => [
          p.codigo_barras,
          p.nome,
          nomeCategoria(p.categoria_id),
          p.marca,
          ...(gestor ? [centavosCsv(p.custo_centavos)] : []),
          centavosCsv(p.preco_centavos),
          p.estoque,
          p.estoque_minimo,
          p.ativo ? 'Sim' : 'Não'
        ])
      )
    )
  }

  return (
    <>
      <div className="topo">
        <h1>Produtos e estoque</h1>
        <span className="espaco" />
        <button className="btn" onClick={exportar} disabled={!lista.length}>
          Exportar CSV
        </button>
        {gestor && (
          <>
            <button className="btn" onClick={() => setCategoriasAberto(true)}>
              Categorias
            </button>
            <button className="btn btn-primario" onClick={() => setEditando('novo')}>
              <Plus size={16} strokeWidth={1.5} />
              Novo produto
            </button>
          </>
        )}
      </div>
      <div className="linha">
        <Campo rotulo="Buscar">
          <input autoFocus value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome, marca ou código" />
        </Campo>
        <Campo rotulo="Categoria">
          <select value={categoria} onChange={(e) => setCategoria(e.target.value)}>
            <option value="">Todas</option>
            {dados?.categorias.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </select>
        </Campo>
        <Campo rotulo="Mostrar">
          <select value={filtro} onChange={(e) => setFiltro(e.target.value as typeof filtro)}>
            <option value="ativos">Ativos</option>
            <option value="baixo">Estoque baixo</option>
            <option value="inativos">Inativos</option>
            <option value="todos">Todos</option>
          </select>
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
                <th>Produto</th>
                <th>Categoria</th>
                <th>Código</th>
                {gestor && <th className="num">Custo</th>}
                <th className="num">Preço</th>
                <th className="num">Estoque</th>
                <th className="num">Mínimo</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {lista.map((p) => (
                <tr key={p.id} className={p.ativo ? '' : 'inativo'}>
                  <td>
                    {p.nome}
                    {!!p.componentes?.length && (
                      <div className="muted" style={{ fontSize: 12 }}>
                        {descreverComponentes(p, dados?.produtos ?? [])}
                      </div>
                    )}
                    {p.marca && <div className="muted" style={{ fontSize: 12 }}>{p.marca}</div>}
                  </td>
                  <td>{nomeCategoria(p.categoria_id)}</td>
                  <td>{p.codigo_barras ?? '—'}</td>
                  {gestor && <td className="num">{formatarReais(p.custo_centavos)}</td>}
                  <td className="num">{formatarReais(p.preco_centavos)}</td>
                  <td className="num">
                    {p.estoque <= p.estoque_minimo && p.ativo ? (
                      <span className="etiqueta etiqueta-alerta">{p.estoque}</span>
                    ) : (
                      p.estoque
                    )}
                    {!!p.doses_por_unidade && (
                      <div className="muted" style={{ fontSize: 12 }}>
                        {p.doses_abertas ? `+ ${p.doses_abertas} ${p.doses_abertas === 1 ? 'dose' : 'doses'}` : `rende ${p.doses_por_unidade}`}
                      </div>
                    )}
                  </td>
                  <td className="num">{p.estoque_minimo}</td>
                  <td>
                    <div className="acoes" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap' }}>
                      <button
                        className="btn btn-peq"
                        disabled={!online || p.id < 0}
                        title={online ? '' : 'O histórico precisa de internet'}
                        onClick={() => setHistorico(p)}
                      >
                        Histórico
                      </button>
                      {gestor && (
                        <>
                          <button
                            className="btn btn-peq"
                            disabled={!online || p.id < 0 || !!p.componentes?.length}
                            title={
                              !online
                                ? 'Entrada, perda e ajuste de estoque precisam de internet'
                                : p.componentes?.length
                                  ? 'O estoque vem dos itens que compõem o produto'
                                  : ''
                            }
                            onClick={() => setMovimentando(p)}
                          >
                            Estoque
                          </button>
                          <button
                            className="btn btn-peq"
                            disabled={!online || p.id < 0}
                            title={online ? 'Pack, combo ou dose: de que este produto é feito' : 'A composição precisa de internet'}
                            onClick={() => setCompondo(p)}
                          >
                            Composição
                          </button>
                          <button className="btn btn-peq" onClick={() => setEditando(p)}>
                            Editar
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!lista.length && <Vazio>Nenhum produto</Vazio>}
        </div>
      )}

      {editando && dados && (
        <FormProduto
          produto={editando === 'novo' ? null : editando}
          cadastros={dados}
          aoFechar={() => setEditando(null)}
          aoSalvar={() => {
            setEditando(null)
            void recarregar()
          }}
        />
      )}
      {movimentando && dados && (
        <MovimentarEstoque
          produto={movimentando}
          fornecedores={dados.fornecedores}
          aoFechar={() => setMovimentando(null)}
          aoSalvar={() => {
            setMovimentando(null)
            void recarregar()
          }}
        />
      )}
      {compondo && dados && (
        <Composicao
          produto={compondo}
          produtos={dados.produtos}
          aoFechar={() => setCompondo(null)}
          aoSalvar={() => {
            setCompondo(null)
            void recarregar()
          }}
        />
      )}
      {historico && <HistoricoProduto produto={historico} aoFechar={() => setHistorico(null)} />}
      {categoriasAberto && dados && (
        <GerirCategorias
          categorias={dados.categorias}
          aoFechar={() => setCategoriasAberto(false)}
          aoMudar={() => void recarregar()}
        />
      )}
    </>
  )
}

function FormProduto(props: { produto: Produto | null; cadastros: Cadastros; aoFechar(): void; aoSalvar(): void }) {
  const p = props.produto
  const [nome, setNome] = useState(p?.nome ?? '')
  const [categoriaId, setCategoriaId] = useState<string>(p?.categoria_id ? String(p.categoria_id) : '')
  const [marca, setMarca] = useState(p?.marca ?? '')
  const [codigo, setCodigo] = useState(p?.codigo_barras ?? '')
  const [custo, setCusto] = useState<number | null>(p?.custo_centavos ?? 0)
  const [preco, setPreco] = useState<number | null>(p?.preco_centavos ?? null)
  const [minimo, setMinimo] = useState(String(p?.estoque_minimo ?? 0))
  const [fornecedorId, setFornecedorId] = useState<string>(p?.fornecedor_id ? String(p.fornecedor_id) : '')
  const [ativo, setAtivo] = useState(p?.ativo ?? true)
  const [estoqueInicial, setEstoqueInicial] = useState('0')
  const { ocupado, executar } = useAcao()
  const { avisar } = useAvisos()
  const registrar = useRegistrar()
  const [chave] = useState(() => crypto.randomUUID())

  const margem = preco && custo !== null && preco > 0 ? Math.round(((preco - custo) / preco) * 1000) / 10 : null
  const valido = nome.trim() && preco !== null && preco >= 0 && (custo ?? 0) >= 0 && Number(minimo) >= 0

  const salvar = () =>
    executar(async () => {
      const dados = {
        nome: nome.trim(),
        categoria_id: categoriaId ? Number(categoriaId) : null,
        marca: marca.trim() || null,
        codigo_barras: codigo.trim() || null,
        custo_centavos: custo ?? 0,
        preco_centavos: preco,
        estoque_minimo: Math.max(0, Math.floor(Number(minimo) || 0)),
        fornecedor_id: fornecedorId ? Number(fornecedorId) : null,
        ativo
      }
      const igual = dados.codigo_barras && props.cadastros.produtos.find((x) => x.codigo_barras === dados.codigo_barras && x.id !== p?.id)
      if (igual) throw new Error(`O produto "${igual.nome}" já usa esse código de barras.`)
      const op = dadosCadastro('produtos', p, dados, p ? 0 : Math.max(0, Math.floor(Number(estoqueInicial) || 0)))
      const r = op && (await registrar('cadastro', op, { chave }))
      avisar(op && !r ? AVISO_NA_FILA : 'Produto salvo.')
      props.aoSalvar()
    })

  return (
    <Modal
      titulo={p ? 'Editar produto' : 'Novo produto'}
      aoFechar={props.aoFechar}
      largura={680}
      rodape={
        <>
          <button className="btn" onClick={props.aoFechar}>
            Cancelar
          </button>
          <button className="btn btn-primario" disabled={!valido || ocupado} onClick={salvar}>
            Salvar
          </button>
        </>
      }
    >
      <div className="form">
        <Campo rotulo="Nome" largo>
          <input autoFocus value={nome} onChange={(e) => setNome(e.target.value)} maxLength={160} />
        </Campo>
        <Campo rotulo="Código de barras" dica="Pode usar o leitor neste campo.">
          <input value={codigo} onChange={(e) => setCodigo(e.target.value)} maxLength={64} />
        </Campo>
        <Campo rotulo="Marca">
          <input value={marca} onChange={(e) => setMarca(e.target.value)} maxLength={120} />
        </Campo>
        <Campo rotulo="Categoria">
          <select value={categoriaId} onChange={(e) => setCategoriaId(e.target.value)}>
            <option value="">— Sem categoria —</option>
            {props.cadastros.categorias
              .filter((c) => c.ativo || String(c.id) === categoriaId)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nome}
                </option>
              ))}
          </select>
        </Campo>
        <Campo rotulo="Fornecedor principal">
          <select value={fornecedorId} onChange={(e) => setFornecedorId(e.target.value)}>
            <option value="">—</option>
            {props.cadastros.fornecedores.map((f) => (
              <option key={f.id} value={f.id}>
                {f.nome}
              </option>
            ))}
          </select>
        </Campo>
        <Campo rotulo="Custo" dica={p?.componentes?.length ? 'Soma do custo dos itens da composição.' : undefined}>
          {p?.componentes?.length ? (
            <input value={formatarReais(custo ?? 0)} disabled />
          ) : (
            <CampoDinheiro valor={custo} aoMudar={setCusto} />
          )}
        </Campo>
        <Campo rotulo="Preço de venda" dica={margem !== null ? `Margem: ${margem.toLocaleString('pt-BR')}%` : undefined}>
          <CampoDinheiro valor={preco} aoMudar={setPreco} />
        </Campo>
        <Campo rotulo="Estoque mínimo">
          <input type="number" min={0} value={minimo} onChange={(e) => setMinimo(e.target.value)} />
        </Campo>
        {p ? (
          <Campo rotulo="Estoque atual" dica={p.componentes?.length ? 'Quantos dá para montar com os itens.' : 'Altere pelo botão Estoque (entrada, perda ou ajuste).'}>
            <input value={p.estoque} disabled />
          </Campo>
        ) : (
          <Campo rotulo="Estoque inicial">
            <input type="number" min={0} value={estoqueInicial} onChange={(e) => setEstoqueInicial(e.target.value)} />
          </Campo>
        )}
        <label className="check campo-largo">
          <input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} /> Produto ativo (aparece na
          venda)
        </label>
      </div>
    </Modal>
  )
}

/** "15 × Skol 269ml" · "1 dose de Gin + 1 × Red Bull" */
function descreverComponentes(p: Produto, produtos: Produto[]): string {
  return (p.componentes ?? [])
    .map((c) => {
      const nome = produtos.find((x) => x.id === c.componente_id)?.nome ?? '?'
      return c.em_doses ? `${c.quantidade} ${c.quantidade === 1 ? 'dose' : 'doses'} de ${nome}` : `${c.quantidade} × ${nome}`
    })
    .join(' + ')
}

function Composicao(props: { produto: Produto; produtos: Produto[]; aoFechar(): void; aoSalvar(): void }) {
  const p = props.produto
  const [itens, setItens] = useState<Componente[]>(p.componentes ?? [])
  const [rende, setRende] = useState(p.doses_por_unidade ? String(p.doses_por_unidade) : '')
  const { ocupado, executar } = useAcao()
  const { avisar } = useAvisos()
  const usadoEm = props.produtos.filter((x) => x.componentes?.some((c) => c.componente_id === p.id))
  const opcoes = props.produtos.filter(
    (x) =>
      x.id > 0 &&
      x.id !== p.id &&
      !x.componentes?.length &&
      (x.ativo || itens.some((i) => i.componente_id === x.id)) // um item inativo já usado continua na lista
  )
  const rendimento = rende.trim() ? Math.floor(Number(rende)) : null
  const mudar = (n: number, campos: Partial<Componente>) =>
    setItens((l) => l.map((i, k) => (k === n ? { ...i, ...campos } : i)))
  const repetido = new Set(itens.map((i) => i.componente_id)).size !== itens.length
  const valido =
    !repetido &&
    itens.every((i) => i.componente_id && i.quantidade >= 1 && i.quantidade <= 999) &&
    (itens.length > 0 || rendimento === null || (rendimento >= 2 && rendimento <= 500))

  const salvar = () =>
    executar(async () => {
      await rpc('salvar_composicao', {
        p_produto_id: p.id,
        p_componentes: itens,
        p_doses_por_unidade: itens.length ? null : rendimento
      })
      avisar('Composição salva.')
      props.aoSalvar()
    })

  return (
    <Modal
      titulo={`Composição — ${p.nome}`}
      aoFechar={props.aoFechar}
      largura={680}
      rodape={
        <>
          <button className="btn" onClick={props.aoFechar}>
            Cancelar
          </button>
          <button className="btn btn-primario" disabled={!valido || ocupado} onClick={salvar}>
            Salvar
          </button>
        </>
      }
    >
      {usadoEm.length > 0 ? (
        <p className="muted">Faz parte de: {usadoEm.map((x) => x.nome).join(', ')}.</p>
      ) : (
        <>
          <p className="muted">
            Para pack, combo ou dose, diga o que sai do estoque a cada venda. Garrafas e latas avulsas ficam sem itens.
          </p>
          {itens.map((i, n) => {
            const item = props.produtos.find((x) => x.id === i.componente_id)
            return (
              <div key={n} className="linha">
                <input
                  type="number"
                  min={1}
                  max={999}
                  aria-label="Quantidade"
                  value={i.quantidade || ''}
                  onChange={(e) => mudar(n, { quantidade: Math.floor(Number(e.target.value)) })}
                  style={{ width: 80 }}
                />
                <select
                  aria-label="Unidade ou dose"
                  value={i.em_doses ? 'dose' : 'un'}
                  onChange={(e) => mudar(n, { em_doses: e.target.value === 'dose' })}
                  style={{ width: 110 }}
                >
                  <option value="un">unidade</option>
                  {(item?.doses_por_unidade || i.em_doses) && <option value="dose">dose</option>}
                </select>
                <select
                  aria-label="Item"
                  value={i.componente_id || ''}
                  onChange={(e) => mudar(n, { componente_id: Number(e.target.value), em_doses: false })}
                  style={{ flex: 1 }}
                >
                  <option value="">Escolha o item</option>
                  {opcoes.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.nome}
                    </option>
                  ))}
                </select>
                <button
                  className="btn-icone"
                  title="Remover item"
                  aria-label="Remover item"
                  onClick={() => setItens((l) => l.filter((_, k) => k !== n))}
                >
                  <Trash2 size={16} strokeWidth={1.5} />
                </button>
              </div>
            )
          })}
          <div>
            <button
              className="btn"
              onClick={() => setItens((l) => [...l, { componente_id: 0, quantidade: 1, em_doses: false }])}
            >
              <Plus size={16} strokeWidth={1.5} />
              Adicionar item
            </button>
          </div>
          {repetido && <div className="falha">O mesmo item aparece duas vezes.</div>}
        </>
      )}
      {!itens.length && (
        <Campo rotulo="Quantas doses rende a garrafa" dica="Só para bebidas vendidas em dose. Deixe vazio nas demais.">
          <input type="number" min={2} max={500} value={rende} onChange={(e) => setRende(e.target.value)} />
        </Campo>
      )}
    </Modal>
  )
}

function MovimentarEstoque(props: { produto: Produto; fornecedores: Pessoa[]; aoFechar(): void; aoSalvar(): void }) {
  const [tipo, setTipo] = useState<'entrada' | 'perda' | 'ajuste' | 'aberta'>('entrada')
  const [qtd, setQtd] = useState('')
  const [custo, setCusto] = useState<number | null>(null)
  const [fornecedorId, setFornecedorId] = useState(props.produto.fornecedor_id ? String(props.produto.fornecedor_id) : '')
  const [motivo, setMotivo] = useState('')
  const { ocupado, executar } = useAcao()
  const { avisar } = useAvisos()
  const n = Math.floor(Number(qtd))
  const valido =
    qtd !== '' && n >= 0 && (tipo === 'ajuste' || tipo === 'aberta' || n > 0) && (tipo === 'entrada' || motivo.trim().length >= 3)
  const novoSaldo = tipo === 'entrada' ? props.produto.estoque + n : tipo === 'perda' ? props.produto.estoque - n : n

  return (
    <Modal
      titulo={`Estoque — ${props.produto.nome}`}
      aoFechar={props.aoFechar}
      rodape={
        <>
          <button className="btn" onClick={props.aoFechar}>
            Cancelar
          </button>
          <button
            className="btn btn-primario"
            disabled={!valido || ocupado}
            onClick={() =>
              executar(async () => {
                if (tipo === 'aberta') {
                  await rpc('ajustar_garrafa_aberta', { p_produto_id: props.produto.id, p_doses_abertas: n, p_motivo: motivo })
                } else {
                  await rpc('movimentar_estoque', {
                    p_produto_id: props.produto.id,
                    p_tipo: tipo,
                    p_quantidade: n,
                    p_motivo: motivo || null,
                    p_custo_unitario_centavos: tipo === 'entrada' ? custo : null,
                    p_fornecedor_id: tipo === 'entrada' && fornecedorId ? Number(fornecedorId) : null
                  })
                }
                avisar('Estoque atualizado.')
                props.aoSalvar()
              })
            }
          >
            Registrar
          </button>
        </>
      }
    >
      <div className="abas">
        {(['entrada', 'perda', 'ajuste'] as const).map((t) => (
          <button key={t} className={tipo === t ? 'ativa' : ''} onClick={() => setTipo(t)}>
            {TIPOS_MOV[t]}
          </button>
        ))}
        {!!props.produto.doses_por_unidade && (
          <button className={tipo === 'aberta' ? 'ativa' : ''} onClick={() => setTipo('aberta')}>
            Garrafa aberta
          </button>
        )}
      </div>
      <div className="form">
        <Campo
          rotulo={
            tipo === 'aberta' ? 'Doses que restam na garrafa aberta' : tipo === 'ajuste' ? 'Quantidade contada (novo saldo)' : 'Quantidade'
          }
          dica={tipo === 'aberta' ? `No sistema: ${props.produto.doses_abertas ?? 0} de ${props.produto.doses_por_unidade}` : `Saldo atual: ${props.produto.estoque} → ${Number.isFinite(novoSaldo) && qtd !== '' ? novoSaldo : '?'}`}
        >
          <input autoFocus type="number" min={0} value={qtd} onChange={(e) => setQtd(e.target.value)} />
        </Campo>
        {tipo === 'entrada' && (
          <>
            <Campo rotulo="Custo unitário (opcional)" dica="Atualiza o custo do produto.">
              <CampoDinheiro valor={custo} aoMudar={setCusto} />
            </Campo>
            <Campo rotulo="Fornecedor" largo>
              <select value={fornecedorId} onChange={(e) => setFornecedorId(e.target.value)}>
                <option value="">—</option>
                {props.fornecedores.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.nome}
                  </option>
                ))}
              </select>
            </Campo>
          </>
        )}
        <Campo rotulo={tipo === 'entrada' ? 'Observação / nota fiscal' : 'Motivo (obrigatório)'} largo>
          <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={300} />
        </Campo>
      </div>
      {novoSaldo < 0 && <div className="falha">O estoque não pode ficar negativo.</div>}
    </Modal>
  )
}

function HistoricoProduto({ produto, aoFechar }: { produto: Produto; aoFechar(): void }) {
  const { dados, falha, recarregar } = useDados(
    () =>
      q<
        {
          id: number
          tipo: string
          quantidade: number
          estoque_resultante: number
          doses: number
          doses_abertas_resultante: number
          motivo: string | null
          criado_em: string
          custo_unitario_centavos: number | null
          perfis: { nome: string } | null
          fornecedores: { nome: string } | null
        }[]
      >(
        sb()
          .from('movimentos_estoque')
          .select('*, perfis(nome), fornecedores(nome)')
          .eq('produto_id', produto.id)
          .order('id', { ascending: false })
          .limit(300)
      ),
    [produto.id]
  )
  return (
    <Modal titulo={`Movimentações — ${produto.nome}`} aoFechar={aoFechar} largura={860}>
      {falha && <Falha texto={falha} tentar={recarregar} />}
      {!dados ? (
        <Carregando />
      ) : (
        <div className="tabela-wrap">
          <table className="tabela">
            <thead>
              <tr>
                <th>Data</th>
                <th>Tipo</th>
                <th className="num">Qtd</th>
                <th className="num">Saldo</th>
                <th>Detalhe</th>
                <th>Usuário</th>
              </tr>
            </thead>
            <tbody>
              {dados.map((m) => (
                <tr key={m.id}>
                  <td>{formatarDataHora(m.criado_em)}</td>
                  <td>{TIPOS_MOV[m.tipo] ?? m.tipo}</td>
                  <td className={`num ${(m.doses || m.quantidade) < 0 ? 'neg' : 'pos'}`}>
                    {(m.doses || m.quantidade) > 0 ? '+' : ''}
                    {m.doses ? `${m.doses} ${Math.abs(m.doses) === 1 ? 'dose' : 'doses'}` : m.quantidade}
                  </td>
                  <td className="num">
                    {m.estoque_resultante}
                    {m.doses_abertas_resultante > 0 && ` + ${m.doses_abertas_resultante} ds`}
                  </td>
                  <td>
                    {[m.motivo, m.fornecedores?.nome, m.custo_unitario_centavos !== null ? `custo ${formatarReais(m.custo_unitario_centavos)}` : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </td>
                  <td>{m.perfis?.nome}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!dados.length && <Vazio>Sem movimentações</Vazio>}
        </div>
      )}
    </Modal>
  )
}

function GerirCategorias(props: { categorias: Categoria[]; aoFechar(): void; aoMudar(): void }) {
  const [nova, setNova] = useState('')
  const { ocupado, executar } = useAcao()
  const { avisar } = useAvisos()
  const registrar = useRegistrar()
  const salvar = async (c: Categoria | null, campos: Partial<Categoria>) => {
    if (!c && props.categorias.some((x) => x.nome.toLowerCase() === campos.nome!.toLowerCase())) {
      throw new Error('Já existe uma categoria com esse nome.')
    }
    const op = dadosCadastro('categorias', c, campos)
    if (op && !(await registrar('cadastro', op))) avisar(AVISO_NA_FILA)
  }
  return (
    <Modal titulo="Categorias" aoFechar={props.aoFechar}>
      <div className="linha">
        <input
          autoFocus
          placeholder="Nova categoria"
          value={nova}
          onChange={(e) => setNova(e.target.value)}
          maxLength={80}
          style={{ flex: 1 }}
        />
        <button
          className="btn btn-primario"
          disabled={!nova.trim() || ocupado}
          onClick={() =>
            executar(async () => {
              await salvar(null, { nome: nova.trim() })
              setNova('')
              props.aoMudar()
            })
          }
        >
          Adicionar
        </button>
      </div>
      <div className="tabela-wrap">
        <table className="tabela">
          <tbody>
            {props.categorias.map((c) => (
              <tr key={c.id} className={c.ativo ? '' : 'inativo'}>
                <td>{c.nome}</td>
                <td className="num">
                  <button
                    className="btn btn-peq"
                    disabled={ocupado}
                    onClick={() =>
                      executar(async () => {
                        await salvar(c, { ativo: !c.ativo })
                        props.aoMudar()
                      })
                    }
                  >
                    {c.ativo ? 'Desativar' : 'Reativar'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  )
}

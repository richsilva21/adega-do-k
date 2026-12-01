import { useState } from 'react'
import { Plus } from 'lucide-react'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { loginParaEmail, q, sb } from '@/lib/supabase'
import { formatarDataHora } from '@/lib/datas'
import { useAuth } from '@/lib/auth'
import { NOME_PAPEL, type Papel, type Perfil } from '@/lib/tipos'
import { Campo, Carregando, Falha, Modal, useAcao, useAvisos, useDados } from '@/components/ui'

/** Chama a Edge Function admin-usuarios (única que usa a chave de serviço, no servidor). */
async function adminUsuarios(corpo: Record<string, unknown>) {
  const { data, error } = await sb().functions.invoke('admin-usuarios', { body: corpo })
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const det = await error.context.json().catch(() => null)
      throw new Error(det?.erro ?? 'Falha ao processar a solicitação.')
    }
    throw error
  }
  return data
}

const regraSenha = (s: string) => s.length >= 8 && /[A-Za-z]/.test(s) && /\d/.test(s)

export function Usuarios() {
  const { perfil } = useAuth()
  const { dados, carregando, falha, recarregar } = useDados(() =>
    q<Perfil[]>(sb().from('perfis').select('*').order('nome'))
  )
  const [editando, setEditando] = useState<Perfil | 'novo' | null>(null)
  const [senhaDe, setSenhaDe] = useState<Perfil | null>(null)

  return (
    <>
      <div className="topo">
        <h1>Usuários</h1>
        <span className="espaco" />
        <button className="btn btn-primario" onClick={() => setEditando('novo')}>
          <Plus size={16} strokeWidth={1.5} />
          Novo usuário
        </button>
      </div>
      <div className="texto-ajuda">
        <b>Administrador</b>: tudo. <b>Gerente</b>: cadastros, estoque, cancelamentos, devoluções e relatórios.{' '}
        <b>Operador</b>: vendas, caixa (abrir, suprimento, sangria, fechar), clientes e consulta de produtos.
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
                <th>Login</th>
                <th>Perfil</th>
                <th>Situação</th>
                <th>Criado em</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {(dados ?? []).map((u) => (
                <tr key={u.id} className={u.ativo ? '' : 'inativo'}>
                  <td>
                    {u.nome} {u.id === perfil?.id && <span className="etiqueta">você</span>}
                  </td>
                  <td>{u.login}</td>
                  <td>{NOME_PAPEL[u.papel]}</td>
                  <td>
                    <span className={`etiqueta ${u.ativo ? 'etiqueta-ok' : 'etiqueta-erro'}`}>{u.ativo ? 'Ativo' : 'Inativo'}</span>
                  </td>
                  <td>{formatarDataHora(u.criado_em)}</td>
                  <td>
                    <div className="acoes" style={{ justifyContent: 'flex-end' }}>
                      <button className="btn btn-peq" onClick={() => setSenhaDe(u)}>
                        Redefinir senha
                      </button>
                      <button className="btn btn-peq" onClick={() => setEditando(u)}>
                        Editar
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editando && (
        <FormUsuario
          usuario={editando === 'novo' ? null : editando}
          aoFechar={() => setEditando(null)}
          aoSalvar={() => {
            setEditando(null)
            void recarregar()
          }}
        />
      )}
      {senhaDe && <RedefinirSenha usuario={senhaDe} aoFechar={() => setSenhaDe(null)} />}
    </>
  )
}

function FormUsuario(props: { usuario: Perfil | null; aoFechar(): void; aoSalvar(): void }) {
  const u = props.usuario
  const [nome, setNome] = useState(u?.nome ?? '')
  const [login, setLogin] = useState(u?.login ?? '')
  const [papel, setPapel] = useState<Papel>(u?.papel ?? 'operador')
  const [ativo, setAtivo] = useState(u?.ativo ?? true)
  const [senha, setSenha] = useState('')
  const { ocupado, executar } = useAcao()
  const { avisar } = useAvisos()
  const loginValido = /^[a-z0-9._-]{3,40}$/.test(login.trim().toLowerCase()) || login.includes('@')
  const valido = nome.trim() && (u ? true : loginValido && regraSenha(senha))

  return (
    <Modal
      titulo={u ? `Editar ${u.nome}` : 'Novo usuário'}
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
                if (u) {
                  await adminUsuarios({ acao: 'atualizar', id: u.id, nome, papel, ativo })
                } else {
                  const l = login.trim().toLowerCase()
                  await adminUsuarios({ acao: 'criar', login: l, email: loginParaEmail(l), nome, papel, senha })
                }
                avisar('Usuário salvo.')
                props.aoSalvar()
              })
            }
          >
            Salvar
          </button>
        </>
      }
    >
      <Campo rotulo="Nome">
        <input autoFocus value={nome} onChange={(e) => setNome(e.target.value)} maxLength={120} />
      </Campo>
      <Campo rotulo="Login" dica={u ? 'O login não pode ser alterado.' : 'Ex.: maria (letras, números, ponto ou hífen) ou um e-mail.'}>
        <input value={login} onChange={(e) => setLogin(e.target.value)} disabled={!!u} maxLength={160} />
      </Campo>
      <Campo rotulo="Perfil">
        <select value={papel} onChange={(e) => setPapel(e.target.value as Papel)}>
          {(['operador', 'gerente', 'admin'] as Papel[]).map((p) => (
            <option key={p} value={p}>
              {NOME_PAPEL[p]}
            </option>
          ))}
        </select>
      </Campo>
      {!u && (
        <Campo rotulo="Senha inicial" dica="Mínimo de 8 caracteres, com letras e números. Entregue ao usuário pessoalmente.">
          <input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="new-password" />
        </Campo>
      )}
      {u && (
        <label className="check">
          <input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} /> Ativo (desmarque para bloquear o
          acesso; o histórico é mantido)
        </label>
      )}
    </Modal>
  )
}

function RedefinirSenha({ usuario, aoFechar }: { usuario: Perfil; aoFechar(): void }) {
  const [senha, setSenha] = useState('')
  const [confirma, setConfirma] = useState('')
  const { ocupado, executar } = useAcao()
  const { avisar } = useAvisos()
  return (
    <Modal
      titulo={`Redefinir senha — ${usuario.nome}`}
      aoFechar={aoFechar}
      rodape={
        <>
          <button className="btn" onClick={aoFechar}>
            Cancelar
          </button>
          <button
            className="btn btn-primario"
            disabled={!regraSenha(senha) || senha !== confirma || ocupado}
            onClick={() =>
              executar(async () => {
                await adminUsuarios({ acao: 'redefinir_senha', id: usuario.id, senha })
                avisar('Senha redefinida.')
                aoFechar()
              })
            }
          >
            Redefinir
          </button>
        </>
      }
    >
      <Campo rotulo="Nova senha" dica="Mínimo de 8 caracteres, com letras e números.">
        <input autoFocus type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="new-password" />
      </Campo>
      <Campo rotulo="Confirme a nova senha">
        <input type="password" value={confirma} onChange={(e) => setConfirma(e.target.value)} autoComplete="new-password" />
      </Campo>
    </Modal>
  )
}

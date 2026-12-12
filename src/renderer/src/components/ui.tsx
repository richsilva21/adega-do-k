import {
  forwardRef,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type InputHTMLAttributes
} from 'react'
import { X } from 'lucide-react'
import { centavosParaCampo, paraCentavos } from '@/lib/dinheiro'
import { mensagemErro } from '@/lib/erros'

// ---------------------------------------------------------------------------
// Avisos (toasts)
// ---------------------------------------------------------------------------
type TipoAviso = 'ok' | 'erro' | 'info'
interface Aviso {
  id: number
  tipo: TipoAviso
  texto: string
}
interface CtxAvisos {
  avisar(texto: string, tipo?: TipoAviso): void
  erro(e: unknown): void
}
const AvisosCtx = createContext<CtxAvisos | null>(null)

export function ProvedorAvisos({ children }: { children: ReactNode }) {
  const [lista, setLista] = useState<Aviso[]>([])
  const seq = useRef(0)
  const avisar = useCallback((texto: string, tipo: TipoAviso = 'ok') => {
    const id = ++seq.current
    setLista((l) => [...l, { id, tipo, texto }])
    setTimeout(() => setLista((l) => l.filter((a) => a.id !== id)), tipo === 'erro' ? 7000 : 3500)
  }, [])
  const erro = useCallback((e: unknown) => avisar(mensagemErro(e), 'erro'), [avisar])
  return (
    <AvisosCtx.Provider value={{ avisar, erro }}>
      {children}
      <div className="avisos" role="status" aria-live="polite">
        {lista.map((a) => (
          <div key={a.id} className={`aviso aviso-${a.tipo}`} onClick={() => setLista((l) => l.filter((x) => x.id !== a.id))}>
            {a.texto}
          </div>
        ))}
      </div>
    </AvisosCtx.Provider>
  )
}

export function useAvisos(): CtxAvisos {
  const c = useContext(AvisosCtx)
  if (!c) throw new Error('useAvisos fora do provedor')
  return c
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------
export function Modal(props: {
  titulo: string
  aoFechar(): void
  children: ReactNode
  rodape?: ReactNode
  largura?: number
}) {
  const fundoRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      // com uma janela sobre a outra, o Esc fecha só a de cima
      const abertas = document.querySelectorAll('.modal-fundo')
      if (abertas[abertas.length - 1] !== fundoRef.current) return
      e.stopPropagation()
      props.aoFechar()
    }
    window.addEventListener('keydown', tecla, true)
    return () => window.removeEventListener('keydown', tecla, true)
  }, [props])
  return (
    <div ref={fundoRef} className="modal-fundo" onMouseDown={(e) => e.target === e.currentTarget && props.aoFechar()}>
      <div className="modal" style={{ maxWidth: props.largura ?? 560 }} role="dialog" aria-modal="true" aria-label={props.titulo}>
        <div className="modal-cab">
          <h2>{props.titulo}</h2>
          <button className="btn-icone" onClick={props.aoFechar} aria-label="Fechar">
            <X size={18} strokeWidth={1.5} />
          </button>
        </div>
        <div className="modal-corpo">{props.children}</div>
        {props.rodape && <div className="modal-rodape">{props.rodape}</div>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// Campos
// ---------------------------------------------------------------------------
export function Campo(props: { rotulo: string; children: ReactNode; dica?: string; largo?: boolean }) {
  return (
    <label className={`campo ${props.largo ? 'campo-largo' : ''}`}>
      <span className="campo-rotulo">{props.rotulo}</span>
      {props.children}
      {props.dica && <span className="campo-dica">{props.dica}</span>}
    </label>
  )
}

/** Campo de valor em reais que trabalha internamente em centavos. */
export const CampoDinheiro = forwardRef<
  HTMLInputElement,
  { valor: number | null; aoMudar(c: number | null): void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>
>(function CampoDinheiro(props, ref) {
  const { valor, aoMudar, ...resto } = props
  const [texto, setTexto] = useState(centavosParaCampo(valor))
  const ultimo = useRef(valor)
  useEffect(() => {
    if (valor !== ultimo.current) {
      ultimo.current = valor
      setTexto(centavosParaCampo(valor))
    }
  }, [valor])
  return (
    <div className="dinheiro">
      <span>R$</span>
      <input
        ref={ref}
        inputMode="decimal"
        autoComplete="off"
        {...resto}
        value={texto}
        onChange={(e) => {
          setTexto(e.target.value)
          const c = paraCentavos(e.target.value)
          ultimo.current = c
          aoMudar(c)
        }}
        onBlur={(e) => {
          if (ultimo.current !== null) setTexto(centavosParaCampo(ultimo.current))
          resto.onBlur?.(e)
        }}
      />
    </div>
  )
})

// ---------------------------------------------------------------------------
// Confirmação com motivo (cancelamentos, perdas etc.)
// ---------------------------------------------------------------------------
export function ConfirmarComMotivo(props: {
  titulo: string
  texto: ReactNode
  rotuloBotao: string
  perigo?: boolean
  aoConfirmar(motivo: string): Promise<void>
  aoFechar(): void
}) {
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const { erro } = useAvisos()
  const confirmar = async () => {
    setOcupado(true)
    try {
      await props.aoConfirmar(motivo)
      props.aoFechar()
    } catch (e) {
      erro(e)
    } finally {
      setOcupado(false)
    }
  }
  return (
    <Modal
      titulo={props.titulo}
      aoFechar={props.aoFechar}
      rodape={
        <>
          <button className="btn" onClick={props.aoFechar}>
            Voltar
          </button>
          <button
            className={`btn ${props.perigo ? 'btn-perigo' : 'btn-primario'}`}
            disabled={ocupado || motivo.trim().length < 3}
            onClick={confirmar}
          >
            {props.rotuloBotao}
          </button>
        </>
      }
    >
      <div className="mb">{props.texto}</div>
      <Campo rotulo="Motivo (obrigatório)">
        <textarea autoFocus rows={3} value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={500} />
      </Campo>
    </Modal>
  )
}

export function Vazio({ children }: { children: ReactNode }) {
  return <div className="vazio">{children}</div>
}

export function Carregando() {
  return <div className="vazio">Carregando…</div>
}

/** Executa uma ação assíncrona tratando estado "ocupado" e erros. */
export function useAcao() {
  const [ocupado, setOcupado] = useState(false)
  const { erro } = useAvisos()
  const executar = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
      setOcupado(true)
      try {
        return await fn()
      } catch (e) {
        erro(e)
        return undefined
      } finally {
        setOcupado(false)
      }
    },
    [erro]
  )
  return { ocupado, executar }
}

/** Carrega dados ao montar e expõe recarregar(). */
export function useDados<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [dados, setDados] = useState<T | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [falha, setFalha] = useState<string | null>(null)
  const ref = useRef(fn)
  ref.current = fn
  const ultima = useRef(0)
  const recarregar = useCallback(async () => {
    const vez = ++ultima.current
    setCarregando(true)
    try {
      const d = await ref.current()
      if (vez !== ultima.current) return // uma consulta mais nova já foi pedida
      setDados(d)
      setFalha(null)
    } catch (e) {
      if (vez === ultima.current) setFalha(mensagemErro(e))
    } finally {
      setCarregando(false)
    }
  }, [])
  useEffect(() => {
    void recarregar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  return { dados, carregando, falha, recarregar, setDados }
}

export function Falha({ texto, tentar }: { texto: string; tentar(): void }) {
  return (
    <div className="falha">
      <span>{texto}</span>
      <button className="btn" onClick={tentar}>
        Tentar novamente
      </button>
    </div>
  )
}

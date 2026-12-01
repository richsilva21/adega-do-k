import { useEffect, useState } from 'react'
import { Campo, useAvisos } from '@/components/ui'
import { LogoCompacto } from '@/components/Marca'

/** Primeira execução: informa o servidor (Supabase) desta loja. */
export function ConfigurarServidor({ aoSalvar }: { aoSalvar(): void }) {
  const [url, setUrl] = useState('')
  const [chave, setChave] = useState('')
  const [dominio, setDominio] = useState('adega.local')
  const [ocupado, setOcupado] = useState(false)
  const { avisar, erro } = useAvisos()

  useEffect(() => {
    window.adega.config.obter().then((c) => {
      setUrl(c.supabaseUrl || import.meta.env.VITE_SUPABASE_URL || '')
      setChave(c.supabaseAnonKey || import.meta.env.VITE_SUPABASE_ANON_KEY || '')
      setDominio(c.dominioLogin || import.meta.env.VITE_DOMINIO_LOGIN || 'adega.local')
    })
  }, [])

  const salvar = async () => {
    setOcupado(true)
    try {
      // valida que o servidor responde antes de gravar
      const resp = await fetch(`${url.replace(/\/+$/, '')}/auth/v1/health`, { headers: { apikey: chave.trim() } })
      if (!resp.ok) throw new Error(`O servidor respondeu ${resp.status}. Confira o endereço e a chave.`)
      await window.adega.config.gravar({ supabaseUrl: url, supabaseAnonKey: chave, dominioLogin: dominio })
      avisar('Servidor configurado.')
      aoSalvar()
    } catch (e) {
      erro(e)
    } finally {
      setOcupado(false)
    }
  }

  return (
    <div className="centro">
      <div className="login" style={{ maxWidth: 520 }}>
        <LogoCompacto />
        <h1>Configurar servidor</h1>
        <p className="texto-ajuda">
          Dados do projeto Supabase da loja, em Project Settings → API. Isso é feito uma vez por computador. Use a
          chave <b>pública</b> (anon ou publishable), nunca a chave de serviço.
        </p>
        <Campo rotulo="URL do projeto">
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://xxxx.supabase.co" />
        </Campo>
        <Campo rotulo="Chave pública (anon)">
          <textarea rows={3} value={chave} onChange={(e) => setChave(e.target.value)} />
        </Campo>
        <Campo rotulo="Domínio de login" dica="Igual em todos os computadores da loja. Ex.: adega.local">
          <input value={dominio} onChange={(e) => setDominio(e.target.value)} />
        </Campo>
        <button className="btn btn-primario btn-grande" disabled={ocupado || !url || !chave} onClick={salvar}>
          {ocupado ? 'Verificando…' : 'Salvar e conectar'}
        </button>
      </div>
    </div>
  )
}

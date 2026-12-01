/**
 * Identidade da Adega do K, redesenhada plana a partir do logo original:
 * "ADEGA" em caixa alta espaçada, o "do" entre dois filetes dourados com a coroa,
 * e o "K" serifado em dourado sólido. Sem brilhos, sem degradês.
 */

/** Coroa simples, do logo. Herda a cor do texto. */
export function Coroa({ largura = 14 }: { largura?: number }) {
  return (
    <svg width={largura} height={largura * 0.6} viewBox="0 0 20 12" aria-hidden="true" className="coroa">
      <path d="M1 3.2 5.4 6.4 10 0.8 14.6 6.4 19 3.2 17.4 10H2.6Z" fill="currentColor" />
      <rect x="2.6" y="10.6" width="14.8" height="1.4" rx="0.4" fill="currentColor" />
    </svg>
  )
}

/**
 * Assinatura: o filete dourado com o "do" (ou um rótulo) no meio, como no logo.
 * Usado só para marcar dinheiro: o total da venda e a conferência do caixa.
 */
export function Filete({ rotulo, coroa = false }: { rotulo?: string; coroa?: boolean }) {
  return (
    <div className="filete" role="presentation">
      <span className="filete-linha" />
      {coroa && <Coroa largura={12} />}
      {rotulo && <span className="filete-rotulo">{rotulo}</span>}
      <span className="filete-linha" />
    </div>
  )
}

/** Logo completo, para a tela de entrada. */
export function LogoCompleto() {
  return (
    <div className="logo-completo" aria-label="Adega do K">
      <span className="logo-adega">Adega</span>
      <span className="logo-do">
        <span className="filete-linha" />
        <span className="logo-do-centro">
          <Coroa largura={16} />
          <span>do</span>
        </span>
        <span className="filete-linha" />
      </span>
      <span className="logo-k">K</span>
    </div>
  )
}

/** Logo compacto, para o menu lateral. */
export function LogoCompacto() {
  return (
    <div className="logo-compacto" aria-label="Adega do K">
      <span className="logo-compacto-k">
        <Coroa largura={12} />
        <span>K</span>
      </span>
      <span className="logo-compacto-nome">Adega do K</span>
    </div>
  )
}

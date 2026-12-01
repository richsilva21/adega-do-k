import type { AdegaApi } from '../shared/tipos-ipc'

declare global {
  interface Window {
    adega: AdegaApi
  }
}

export {}

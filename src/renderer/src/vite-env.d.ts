/// <reference types="vite/client" />
/// <reference path="../../preload/index.d.ts" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string
  readonly VITE_SUPABASE_ANON_KEY?: string
  readonly VITE_DOMINIO_LOGIN?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

# Desenvolvimento local

## Pré-requisitos

- Windows 10/11, **Node.js 22 LTS ou mais novo** (`winget install OpenJS.NodeJS.LTS`)
- Git
- Um projeto Supabase configurado ([CONFIGURACAO-SUPABASE.md](CONFIGURACAO-SUPABASE.md))

## Primeira vez

```powershell
git clone https://github.com/SEU-USUARIO/adega-caixa.git
cd adega-caixa
npm install
copy .env.example .env      # preencha VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY
```

> **npm 11+** bloqueia scripts de instalação não aprovados. O `package.json` já aprova `electron` e `esbuild`
> (campo `allowScripts`). Se atualizar essas dependências, rode `npm install-scripts approve electron esbuild`.
>
> **Node 24+**: o instalador do Electron pode falhar silenciosamente ao extrair o binário
> (`Electron failed to install correctly`). Solução: extraia
> `%LOCALAPPDATA%\electron\Cache\<hash>\electron-vXX-win32-x64.zip` em `node_modules\electron\dist` e crie
> `node_modules\electron\path.txt` com o conteúdo `electron.exe`.

## Executar

```powershell
npm run dev        # abre o app com recarga automática da interface
```

## Testes

```powershell
npm test           # todos os testes
npm run typecheck  # tipos (main, preload e interface)
```

Os testes de banco (`test/banco/`) sobem um **PostgreSQL real em memória (PGlite)**, aplicam as migrações do
projeto sobre um “shim” mínimo do Supabase (schema `auth`, papéis `anon`/`authenticated`) e exercitam os fluxos
com RLS ativo: permissões, estoque, vendas, idempotência, cancelamento, devolução, caixa, relatórios e
imutabilidade.

**Regra:** toda mudança em dinheiro, caixa, estoque, permissões ou backup vem acompanhada de teste.

## Banco local completo (opcional)

Com Docker Desktop instalado é possível rodar o Supabase inteiro localmente:

```powershell
npx supabase start          # sobe Postgres, Auth, API em http://127.0.0.1:54321
npx supabase db reset       # aplica as migrações
npx supabase functions serve admin-usuarios
```

Use no `.env` a URL `http://127.0.0.1:54321` e a `anon key` exibida pelo `supabase start`.

## Convenções

- Interface em português do Brasil (R$ 0,00, dd/mm/aaaa, fuso America/Sao_Paulo).
- Dinheiro sempre em **centavos inteiros**.
- Regras de negócio e permissões ficam **no banco** (funções em `supabase/migrations`); a interface só esconde
  opções por conveniência.
- Mudança de esquema = **nova migração** com data no nome (`AAAAMMDDhhmmss_descricao.sql`).
- Commits pequenos e descritivos; atualize o `CHANGELOG.md`.

## Importar dados do sistema anterior (Python/SQLite)

```powershell
node scripts/importar-legado.mjs ..\adega\dados\adega.db --simular      # mostra o que seria importado
node scripts/importar-legado.mjs ..\adega\dados\adega.db                # importa (pede login de gerente/admin)
```

Importa categorias e produtos (com o estoque atual como entrada). Itens marcados como demonstração são ignorados,
a menos que se use `--incluir-demo`. Vendas e caixas antigos não são migrados.

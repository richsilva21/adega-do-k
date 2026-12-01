# Arquitetura

## Visão geral

```
 Computador do balcão (Windows)                         Nuvem (Supabase, região São Paulo)
┌────────────────────────────────────┐   HTTPS / WSS   ┌──────────────────────────────────────────┐
│ Electron                            │ ──────────────▶ │ Auth (GoTrue): contas, senhas bcrypt, JWT │
│  ├ main: janela, sessão (DPAPI),    │                 │ PostgREST: API REST sobre o PostgreSQL    │
│  │   impressão, atualização         │                 │ PostgreSQL                               │
│  ├ preload: ponte IPC restrita      │                 │  ├ RLS: quem pode ler/escrever o quê      │
│  └ renderer: React (sem Node)       │ ◀────────────── │  ├ funções SECURITY DEFINER (vendas, caixa│
└────────────────────────────────────┘   Realtime      │  │   estoque, relatórios) — transacionais │
                                                        │  ├ triggers de imutabilidade e auditoria  │
 GitHub                                                 │ Realtime: avisos de mudança entre máquinas│
  ├ Releases: instalador + atualizações automáticas     │ Edge Function admin-usuarios (chave de    │
  └ Actions: CI, release, backup diário criptografado   │   serviço fica só aqui)                   │
                                                        └──────────────────────────────────────────┘
```

## Tecnologias e por quê

| Camada | Escolha | Motivo |
|---|---|---|
| App desktop | **Electron 33 + React 18 + TypeScript**, build com electron-vite | Instalador Windows nativo, atualização automática pelo GitHub, interface rica e responsiva |
| Instalador | **electron-builder (NSIS)** | Instala por usuário sem exigir administrador; integra com `electron-updater` |
| Backend | **Supabase** (PostgreSQL gerenciado + Auth + Realtime + Edge Functions) | Conta permanente por usuário, dados centralizados, backups gerenciados, sem servidor próprio para manter |
| Regras de negócio | **Funções PL/pgSQL** no banco | Cada operação (vender, cancelar, fechar caixa…) é **uma transação**: ou grava tudo, ou nada. A regra vale para qualquer cliente, não só para a tela |
| Testes | **Vitest + PGlite** (PostgreSQL real em WebAssembly) | As migrações reais rodam nos testes, inclusive RLS e triggers, sem Docker |

## Autenticação

- Contas no **Supabase Auth** (senha com hash bcrypt, JWT de curta duração + refresh token).
- Login por **usuário** (ex.: `maria`) ou e-mail. O app converte `maria` → `maria@adega.local`
  (domínio configurável). Assim funcionários não precisam de e-mail real.
- **Cadastro público desligado.** Usuários são criados pelo administrador na tela *Usuários*, que chama a Edge
  Function `admin-usuarios`. Só ela usa a chave de serviço (guardada no Supabase, nunca no app).
- O **perfil** (`admin`/`gerente`/`operador`) fica em `public.perfis` e no `app_metadata` (que o usuário não
  consegue alterar). Mesmo que alguém crie uma conta por fora, o perfil nasce **inativo e sem acesso**.
- Desativar um usuário: perfil inativo (o banco nega tudo na hora) + bloqueio no Auth (não renova a sessão).
- A sessão fica no computador **criptografada pelo Windows (DPAPI, via `safeStorage`)**, por usuário do Windows.
  Se a criptografia não estiver disponível, a sessão não é gravada em disco.

## Autorização

Validada **no banco**, nunca só na tela:

| Recurso | Operador | Gerente | Admin |
|---|:-:|:-:|:-:|
| Vender, salvar/editar pedidos, descartar pedido em aberto | ✔ | ✔ | ✔ |
| Desconto acima do limite (padrão 10%) | | ✔ | ✔ |
| Abrir/fechar caixa, suprimento, sangria | ✔ | ✔ | ✔ |
| Consultar produtos, clientes; cadastrar/editar clientes | ✔ | ✔ | ✔ |
| Cancelar venda finalizada, devoluções | | ✔ | ✔ |
| Produtos, categorias, fornecedores, movimentos de estoque | | ✔ | ✔ |
| Relatórios (exceto estoque baixo) | | ✔ | ✔ |
| Usuários, auditoria, dados da loja | | | ✔ |

Mecanismos: RLS em todas as tabelas; `anon` sem acesso a nada; escrita direta só em cadastros simples (com
política por papel); a coluna `produtos.estoque` não pode ser alterada diretamente (privilégio por coluna) — só
por movimentos; funções sensíveis checam o papel com `exigir_papel()`.

## Integridade dos dados

- **Dinheiro em centavos** (`bigint`) em todo o sistema; nenhum `float`.
- **Estoque nunca negativo** (`check`), baixado na mesma transação da venda, em ordem de produto (evita deadlock
  entre dois balcões).
- **Preço vem do cadastro** no servidor: o app envia só produto e quantidade.
- **Idempotência**: cada finalização leva uma chave UUID. Se a rede cair e o operador tentar de novo, a venda não
  é duplicada.
- **Imutabilidade por trigger** (vale até para o dono do banco): vendas finalizadas só podem ser canceladas;
  pagamentos, movimentos de estoque, movimentos de caixa, devoluções, conferências e auditoria não podem ser
  alterados nem apagados; cadastros não são excluídos (são inativados).
- **Um caixa aberto por vez** (índice único parcial). Cancelamento só enquanto o caixa da venda está aberto;
  depois disso, devolução (que sai do caixa atual).

## Sincronização

- **Fonte única da verdade: o PostgreSQL no Supabase.** Não há cópia local dos dados, então não existe conflito
  de sincronização: todos os computadores leem e gravam no mesmo banco.
- Telas de venda e caixa assinam o **Realtime** (mudanças em produtos, caixas e vendas) e se atualizam sozinhas
  quando outro computador altera algo. Isso é só aviso: a verdade é sempre relida do banco.

### Modo sem internet (v0.2)

```
 PDV ──(online)──▶ salvar_pedido + finalizar_venda (chave UUID)
  │
  └─(sem internet ou falha de rede)──▶ fila local criptografada ──(internet voltou)──▶ registrar_venda_offline (mesma chave)
```

- **Conexão**: o app consulta `/auth/v1/health` (30 s online, 10 s offline) e também detecta falhas de rede nas
  próprias operações; `navigator.onLine` não é usado como verdade.
- **Cópia local** (`cache-offline.bin`): produtos ativos, clientes, caixa aberto, último resumo do caixa,
  configurações da loja e o perfil do usuário — atualizada a cada carga online.
- **Fila** (`fila-offline.bin`): vendas, suprimentos e sangrias feitos sem internet. Ambos os arquivos ficam em
  `%APPDATA%\Adega Caixa`, **criptografados com DPAPI** e gravados de forma atômica com `fsync` (resistem a
  queda de energia). Arquivo ilegível nunca é sobrescrito: uma cópia é preservada.
- **Sessão offline**: quem já estava logado continua trabalhando com a sessão guardada, mesmo após o token de
  acesso vencer; ao reconectar, a sessão é renovada e confirmada antes de qualquer envio.
- **Envio**: em ordem de criação, uma operação por vez, só sai da fila após confirmação do servidor. Erro de rede
  interrompe e tenta depois; recusa do servidor marca a operação como “erro” para um gerente tentar de novo ou
  descartar (o descarte vai para a auditoria). Operações de outro usuário só são enviadas por gerente/admin.
- **Sem duplicidade**: a chave da operação é a mesma da tentativa online. Se a venda chegou a ser gravada e só a
  resposta se perdeu, o envio offline devolve a venda existente.
- **Conflitos**: a venda offline já aconteceu, então o servidor a **aceita** e registra divergências
  (`vendas.divergencias`): estoque negativo, preço diferente do cadastro, desconto acima do limite, caixa já
  fechado, horário do computador impossível. Relatório: *Relatórios → Feitas sem internet*.
- Sem internet funcionam: venda, suprimento, sangria e consulta de produtos. Precisam de internet: login, abrir e
  fechar caixa (o fechamento exige a fila do caixa vazia naquele computador), cancelamento, devolução, cadastros,
  relatórios e usuários.

## Backup

1. **Supabase**: backups diários automáticos nos planos pagos (Pro: 7 dias; PITR opcional). O plano gratuito
   **não** inclui backups baixáveis.
2. **GitHub Actions** (`backup.yml`): todo dia faz `pg_dump` dos schemas `public` e `auth`, valida o arquivo,
   criptografa com AES-256 (GPG) e guarda por 30 dias como artefato.
3. **Manual**: `scripts/backup-local.ps1`.

Procedimento de restauração em [BACKUP.md](BACKUP.md).

## Instalação e atualização

- O release é disparado por **tag `vX.Y.Z`** → GitHub Actions gera o instalador `Adega-Caixa-Setup-X.Y.Z.exe` e
  publica no GitHub Releases junto com `latest.yml`.
- O app instalado verifica atualizações 10 s após abrir, baixa em segundo plano e instala ao fechar (ou na hora,
  pelo aviso na tela).
- Banco: migrações versionadas em `supabase/migrations`, aplicadas com `supabase db push`.

## Segurança do Electron

`contextIsolation`, `sandbox`, sem `nodeIntegration`; CSP restrita a `*.supabase.co`; navegação externa
bloqueada; IPC aceita só a janela principal; impressão em janela oculta **sem JavaScript**; instância única.

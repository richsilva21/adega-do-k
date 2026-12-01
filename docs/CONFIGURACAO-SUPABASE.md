# Configuração do Supabase (uma vez por loja)

O Supabase é o **serviço externo** do qual o sistema depende: guarda contas, dados e faz a sincronização.

## 1. Criar o projeto

1. Crie uma conta em <https://supabase.com> e um projeto novo.
   - **Região:** *South America (São Paulo)* — menor latência.
   - **Senha do banco:** gere uma senha forte e guarde-a num gerenciador de senhas (é usada só em backups/migrações).
2. Plano: o gratuito funciona, mas **não tem backup automático** e pausa após 7 dias **sem uso**. Para operação
   real, recomenda-se o plano **Pro** (backups diários). Veja [BACKUP.md](BACKUP.md).

## 2. Configurar a autenticação (obrigatório)

No painel: **Authentication → Sign In / Providers**

- **Allow new users to sign up: DESLIGADO.** Usuários são criados só pelo administrador no app.
- **Email provider: ligado**; **Confirm email: desligado** (não usamos e-mails reais).
- Em **Authentication → Policies/Passwords** (o nome pode variar): tamanho mínimo de senha **8** e exigir
  letras e números.
- Opcional: em **Authentication → Sessions**, defina tempo máximo de sessão (ex.: 12 h) se quiser login diário.

## 3. Aplicar o banco e publicar a função

No computador de desenvolvimento, dentro da pasta do projeto:

```powershell
npx supabase login
npx supabase link --project-ref SEU_PROJECT_REF      # pede a senha do banco
npx supabase db push                                 # aplica supabase/migrations
npx supabase functions deploy admin-usuarios         # publica a Edge Function
```

`SEU_PROJECT_REF` é o código do projeto (aparece na URL do painel e em *Project Settings → General*).
A função recebe automaticamente `SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY` do próprio
Supabase — **não coloque a chave de serviço em nenhum arquivo do projeto.**

## 4. Criar o primeiro administrador

1. Painel → **Authentication → Users → Add user → Create new user**
   - E-mail: `admin@adega.local` (ou `seu-login@SEU-DOMINIO`, conforme o domínio de login escolhido)
   - Senha forte; marque **Auto Confirm User**.
2. Painel → **SQL Editor**, execute:

   ```sql
   select public.promover_primeiro_admin('admin@adega.local');
   ```

   A função só funciona se ainda não houver administrador ativo e não é acessível pela API.
3. Entre no app com o login `admin`. Os demais usuários são criados em **Usuários**.

## 5. Dados de conexão para o app

Painel → **Project Settings → API**:

- **Project URL** → `VITE_SUPABASE_URL`
- **anon / publishable key** → `VITE_SUPABASE_ANON_KEY` (pública por natureza: só faz o que o RLS permite)

Use-os no `.env` (desenvolvimento), nas *Variables* do GitHub (para embutir no instalador) ou digite na tela
**Configurar servidor** na primeira execução de cada computador.

## 6. Backup automático pelo GitHub (recomendado)

Veja [BACKUP.md](BACKUP.md) — configure os segredos `SUPABASE_DB_URL` e `BACKUP_PASSPHRASE`.

## Atualizações futuras do banco

Toda mudança de esquema é uma **nova** migração em `supabase/migrations` (nunca edite uma já aplicada).
Antes de aplicar em produção: faça um backup, rode `npm test` e então `npx supabase db push`.

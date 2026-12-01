# Backup e restauração

Os dados ficam no PostgreSQL do Supabase — **nenhum dado depende do computador onde o app foi instalado**.
Trocar ou formatar um computador não perde nada; basta instalar o app e fazer login.

## Camadas de backup

| Camada | Frequência | Retenção | Observação |
|---|---|---|---|
| Supabase (plano Pro) | diário | 7 dias (Pro) | Restauração pelo painel: *Database → Backups*. PITR opcional (pago) |
| GitHub Actions `backup.yml` | diário 03:30 (Brasília) | 30 dias | `pg_dump` de `public` + `auth`, validado e criptografado (AES-256) |
| `scripts/backup-local.ps1` | manual | quem guardar | Ex.: antes de aplicar migrações |

> O **plano gratuito** do Supabase não tem backup baixável. Nesse caso o backup do GitHub é obrigatório.

## Configurar o backup do GitHub

1. Painel Supabase → **Connect → Connection string → Session pooler**: anote o servidor
   (ex.: `aws-1-us-east-2.pooler.supabase.com`) e o usuário (`postgres.<project-ref>`).
2. GitHub → *Settings → Secrets and variables → Actions*:
   - **Variables**: `SUPABASE_DB_HOST` (servidor) e `SUPABASE_DB_USER` (usuário)
   - **Secrets**: `SUPABASE_DB_PASSWORD` = **só a senha do banco** (se não souber, redefina em
     *Project Settings → Database → Reset database password*)
   - **Secrets**: `BACKUP_PASSPHRASE` = frase longa e aleatória. **Guarde-a também fora do GitHub**
     (gerenciador de senhas): sem ela o backup não pode ser aberto.
3. *Actions → Backup do banco → Run workflow* para testar. O arquivo aparece em *Artifacts* da execução.

Recomenda-se baixar um backup por mês e guardar em mídia externa/outro serviço.

**Agendamento sempre ativo:** o GitHub desliga workflows agendados de repositórios públicos após 60 dias sem
atividade. O job `manter-agendamento-ativo` roda depois de cada backup, reativa o agendamento pela API e, se o
repositório estiver parado há 50 dias ou mais, faz um commit vazio (`[skip ci]`). Mesmo assim, se receber um
e-mail do GitHub sobre workflow desativado, reative em *Actions → Backup do banco → Enable workflow*.

## Restaurar

> Restaure primeiro num **projeto Supabase novo/de teste** e confira os dados antes de apontar a loja para ele.

```powershell
# 1. Descriptografar
gpg --decrypt --output adega.dump adega-AAAAMMDD-hhmmss.dump.gpg

# 2. Em um projeto NOVO, aplique as migrações (cria tabelas, funções e políticas)
npx supabase link --project-ref NOVO_REF
npx supabase db push

# 3. Restaure somente os DADOS (contas + loja), com triggers desabilitados durante a carga
pg_restore --data-only --disable-triggers --no-owner --schema=auth --schema=public `
  --dbname "postgresql://postgres.NOVO_REF:SENHA@aws-0-sa-east-1.pooler.supabase.com:5432/postgres" adega.dump
```

Depois: publique a Edge Function no projeto novo, confira contagens (produtos, vendas, caixas) e só então
atualize a URL/chave nos computadores (Ctrl+Shift+F12) ou no instalador.

`--disable-triggers` exige permissão de superusuário em algumas versões; se falhar, use o restore pelo painel
do Supabase ou abra um chamado no suporte. Teste a restauração **pelo menos uma vez por trimestre**.

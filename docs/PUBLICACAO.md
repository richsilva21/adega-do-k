# Instalador e publicação de versões

## Publicar uma nova versão (fluxo normal)

1. Garanta que `main` está verde no CI e atualize o `CHANGELOG.md`.
2. Se houver migração nova, aplique-a no Supabase **antes** (`npx supabase db push`), após um backup.
   Migrações devem ser compatíveis com a versão anterior do app, que continua instalada até atualizar.
3. Gere a versão e envie a tag:

   ```powershell
   npm version patch        # 0.1.0 -> 0.1.1  (minor: funcionalidade nova; major: mudança incompatível)
   git push --follow-tags
   ```

4. O workflow **Release** (`.github/workflows/release.yml`) roda testes, gera
   `Adega-Caixa-Setup-X.Y.Z.exe` e publica no **GitHub Releases** com o `latest.yml`.
5. Os computadores da loja baixam a atualização sozinhos e instalam ao fechar o app.

### Configuração no GitHub (uma vez)

*Settings → Secrets and variables → Actions*

| Tipo | Nome | Para quê |
|---|---|---|
| Variable (opcional) | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_DOMINIO_LOGIN` | Embutir o servidor no instalador (senão o app pergunta na 1ª execução) |
| Secret (recomendado) | `CSC_LINK`, `CSC_KEY_PASSWORD` | Certificado de assinatura de código (.pfx em base64 e senha) |
| Secret | `SUPABASE_DB_URL`, `BACKUP_PASSPHRASE` | Backup diário ([BACKUP.md](BACKUP.md)) |

*Settings → Actions → General → Workflow permissions*: **Read and write** (para criar o release).

**Atualização automática exige repositório público** para os releases, ou um token de leitura configurado no
app (não implementado — ver [PENDENCIAS.md](PENDENCIAS.md)). O código-fonte não contém segredos, mas avalie se
prefere manter o repositório privado e distribuir o instalador manualmente.

## Assinatura de código e Smart App Control

Sem assinatura, o Windows mostra o aviso **“O Windows protegeu o computador”** (SmartScreen) ao instalar —
clique em *Mais informações → Executar assim mesmo*. Em PCs com **Smart App Control ativado** (Windows 11), o
instalador não assinado pode ser **bloqueado**. Para uso profissional, assine:

- **Azure Trusted Signing** (mais barato, integra com electron-builder) ou
- certificado **OV/EV** de uma autoridade certificadora (arquivo .pfx → segredos `CSC_LINK`/`CSC_KEY_PASSWORD`).

## Gerar o instalador localmente

```powershell
npm run dist          # saída em release\<versão>\
```

Observações para Windows:

- **Smart App Control ligado** bloqueia a etapa em que o electron-builder executa o desinstalador recém-gerado
  (`spawn UNKNOWN`). Nesse caso gere o instalador pelo GitHub Actions (os runners não têm essa restrição).
  **Não desative o Smart App Control** para isso: ele não pode ser reativado sem reinstalar o Windows.
- Sem o **Modo de Desenvolvedor**, a extração das ferramentas `winCodeSign` falha ao criar links simbólicos de
  arquivos do macOS (irrelevantes no Windows). Solução: extraia o `.7z` de
  `%LOCALAPPDATA%\electron-builder\Cache\winCodeSign\` para a pasta `winCodeSign-2.6.0` ao lado, ignorando os
  dois erros de link simbólico.
- O app empacotado (sem instalador) fica em `release\<versão>\win-unpacked\Adega Caixa.exe`.

## Versionamento

[SemVer](https://semver.org/lang/pt-BR/): `MAJOR.MINOR.PATCH`. A tag (`vX.Y.Z`) deve ser igual ao `version` do
`package.json` — o workflow recusa se não for.

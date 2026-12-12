# Segurança e proteção de dados

## Segredos

| Segredo | Onde fica | Nunca |
|---|---|---|
| Chave `service_role`/secret do Supabase | Somente no Supabase (ambiente da Edge Function) | No app, no `.env`, no repositório |
| Senha do banco Postgres | Gerenciador de senhas; segredo `SUPABASE_DB_URL` do GitHub | No código |
| `BACKUP_PASSPHRASE` | Segredo do GitHub + gerenciador de senhas | No código |
| Senhas dos usuários | Supabase Auth (hash bcrypt) | Em lugar nenhum em texto |
| Chave `anon`/publishable | Pode ir no instalador (é pública por desenho) | — |

O repositório não contém credenciais. `.env` está no `.gitignore`.

## Controles implementados

- Login individual; cadastro público bloqueado no banco (perfil nasce inativo) e no Auth (configuração).
- Permissões por perfil verificadas no PostgreSQL (RLS + funções); `anon` sem acesso.
- Auditoria imutável de: criação/edição de cadastros, usuários, movimentos de estoque, aberturas, sangrias,
  suprimentos, fechamentos, vendas, cancelamentos, devoluções e redefinições de senha.
- Histórico financeiro não pode ser apagado (triggers).
- Sessão local criptografada com DPAPI; tráfego somente HTTPS/WSS.
- Electron endurecido (sandbox, isolamento de contexto, CSP, sem navegação externa).
- CSV exportado protegido contra injeção de fórmulas; comprovante com HTML escapado e impresso sem JavaScript.

## Endurecimento do aplicativo

- **Electron 45** (Chromium 156) com fusíveis: o executável não roda como Node.js, ignora `NODE_OPTIONS` e
  `--inspect`, só carrega código de dentro do `app.asar` e verifica a integridade desse arquivo.
- Navegação travada na própria página do app; `<webview>` proibido; câmera, microfone, localização e demais
  permissões negadas.
- IPC aceita apenas o quadro principal da janela do app; chaves do armazenamento local validadas.
- Uma única cópia do programa por usuário do Windows (a segunda se fecha antes de abrir arquivos).
- Sessão, fila offline e cache gravados de forma atômica com `fsync`.
- **Login sem internet:** guarda só um verificador scrypt com sal por usuário, dentro de arquivo criptografado pelo
  Windows (DPAPI); a senha nunca vai ao disco. Após 5 erros, espera crescente de 1 a 15 min. Vence em 30 dias sem
  confirmação do servidor. Dá acesso apenas aos dados locais: nada é enviado sem login aceito pelo servidor, que
  revalida o perfil de quem fez cada operação.
- **Ressalva:** conta desativada ou senha trocada pelo administrador só perde o acesso sem internet quando aquele
  computador se conectar com alguém logado (ou ao fim dos 30 dias).

## Banco

- RLS em todas as tabelas; `anon` sem acesso; funções internas sem permissão de execução para o app.
- O Postgres libera toda função nova para todos (o `alter default privileges ... in schema` não impede). Toda
  migração que cria função precisa do seu `revoke`; `test/banco/permissoes.test.ts` falha se alguém esquecer.
- Limites de tamanho em textos livres e validação das configurações da loja (migração `20261202000001`).

## Repositório e automações

- Nenhum segredo no histórico do Git (verificado); `.gitignore` cobre `.env`, certificados e chaves.
- Ações do GitHub fixadas por hash de commit; permissões mínimas por workflow.
- **Repositório público = backup baixável:** qualquer pessoa com conta no GitHub pode baixar os artefatos do
  `backup.yml`. Eles contêm contas e clientes, protegidos apenas pela `BACKUP_PASSPHRASE`: use uma frase aleatória
  de 30+ caracteres ou, de preferência, rode o backup num repositório privado.
- Frase do backup passada ao `gpg` por stdin, não pela linha de comando.
- Dependabot abre pull requests semanais com atualizações de dependências.
- Ressalva conhecida: `npm audit` aponta `minimatch` (moderada) e `tar` (alta) dentro do `electron-builder`, usado só
  para gerar o instalador (partes de macOS); não vai para o app instalado. A “correção” sugerida voltaria a uma
  versão do electron-builder com falhas graves, por isso foi mantida.

## LGPD

Clientes e fornecedores podem conter dados pessoais (nome, CPF, telefone, e-mail).

- Colete apenas o necessário; o campo cliente na venda é opcional.
- Os dados ficam no Supabase (região São Paulo recomendada). Backups contêm dados pessoais: guarde-os
  criptografados.
- Exclusão de cadastro não é permitida para preservar o histórico de vendas; para atender pedido de eliminação,
  anonimize o cadastro (edite nome para “Cliente removido”, limpe documento/telefone/e-mail) — a edição fica
  registrada na auditoria.

## Boas práticas para a loja

- Cada funcionário com seu próprio login. Nunca compartilhe a conta do administrador.
- Ao desligar um funcionário, **desative** o usuário no mesmo dia.
- Tenha 2 administradores (dono e um gerente de confiança).
- Ative a verificação em duas etapas na conta Supabase e na conta GitHub de quem administra.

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

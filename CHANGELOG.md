# Histórico de versões

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/); versões seguem
[SemVer](https://semver.org/lang/pt-BR/).

## [Não lançado]

## [0.1.0] - 2026-12-01

### Adicionado
- Banco Supabase/PostgreSQL: esquema, RLS, perfis (admin/gerente/operador), auditoria e imutabilidade por trigger.
- Operações transacionais: pedidos, finalização com pagamento misto/troco/idempotência, cancelamento,
  devolução proporcional, abertura/suprimento/sangria/fechamento de caixa com conferência por forma,
  entradas/perdas/ajustes de estoque.
- Relatórios: vendas por dia, mais vendidos, formas de pagamento, estoque baixo, movimentações de caixa,
  aberturas e fechamentos (CSV).
- Edge Function `admin-usuarios` (criar, editar, desativar, redefinir senha).
- App Electron + React: PDV com atalhos e leitor de código de barras, pedidos, caixa, produtos, clientes,
  fornecedores, relatórios, usuários, auditoria, minha conta; comprovante e fechamento impressos.
- Sessão criptografada (DPAPI), atualização automática pelo GitHub Releases.
- CI, release por tag e backup diário criptografado no GitHub Actions.
- Script de importação de produtos do sistema anterior (SQLite).
- Testes: 18 fluxos de banco em PostgreSQL real (PGlite) + utilitários de dinheiro/CSV.

### Corrigido
- Usuários criados no Supabase Auth antes das migrações ficavam sem perfil e `promover_primeiro_admin`
  não os promovia (sem erro). Agora recebem perfil inativo e a promoção cria o perfil se faltar.

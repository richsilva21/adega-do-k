# Histórico de versões

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/); versões seguem
[SemVer](https://semver.org/lang/pt-BR/).

## [Não lançado]

## [0.3.0] - 2026-12-01

### Alterado
- Nova identidade visual a partir do logo da Adega do K: fundo grafite neutro, o dourado do "K" usado só na
  ação de receber, na seleção e no total da venda; logo redesenhado plano (sem brilhos); filete dourado com a
  coroa marcando o total e a conferência do caixa.
- Ícones de linha (Lucide) no lugar dos emojis; fontes IBM Plex Sans/Mono e Cinzel (só no logo) embutidas no app.
- Espaçamento em grade de 4 px, menu mais compacto, avisos e etiquetas discretos, textos revisados.

## [0.2.0] - 2026-12-01

### Adicionado
- **Funcionamento sem internet**: vendas, suprimentos e sangrias são gravados numa fila local criptografada
  (DPAPI, gravação atômica com fsync) e enviados automaticamente quando a conexão volta, sem duplicar.
- Cópia local de produtos, clientes, caixa aberto, configurações e perfil para consulta offline.
- Sessão continua válida sem internet para quem já estava logado no computador.
- Faixa de status de conexão, tela de pendências (tentar de novo / descartar com auditoria) e aviso ao fechar o
  programa com operações não enviadas.
- Comprovante de venda offline com código provisório.
- Banco: `registrar_venda_offline`, `registrar_movimento_caixa_offline`, `registrar_descarte_offline` e relatório
  *Feitas sem internet* com as divergências (estoque negativo, preço diferente, desconto acima do limite, caixa já
  fechado, horário inválido).

### Alterado
- Estoque pode ficar negativo **somente** por venda feita sem internet (sinalizado para conferência).
- Entradas de estoque são aceitas mesmo com saldo negativo.
- Suprimento/sangria online aceitam chave de idempotência.
- Fechar o caixa exige que as operações offline daquele caixa tenham sido enviadas.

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

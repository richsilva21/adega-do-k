# Histórico de versões

Formato baseado em [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/); versões seguem
[SemVer](https://semver.org/lang/pt-BR/).

## [Não lançado]

## [0.6.0] - 2026-12-12

> Requer a migração `20261213000001` no Supabase (aplicada em 2026-12-12, compatível com a 0.5.0).

### Adicionado
- **Packs, combos e doses baixam o estoque das garrafas e latas** (*Produtos → Composição*), com e sem internet. O
  disponível e o custo passam a vir dos itens, e cancelamento e devolução devolvem cada um deles.
- Garrafa vendida em doses: informa quanto ela rende; a venda abre a garrafa sozinha e o programa mostra as doses que
  restam. *Estoque → Garrafa aberta* corrige as doses quando a conta não bate.

## [0.5.0] - 2026-12-12

> Requer a migração `20261212000001` no Supabase (aplicada em 2026-12-12, compatível com a 0.4.x).

### Adicionado
- **Login sem internet**: quem já entrou com internet num computador pode entrar nele sem internet, por até 30 dias.
  Ao reconectar, o login é confirmado sozinho no servidor antes de qualquer envio.
- **Sem internet também funcionam**: abrir e fechar caixa, cancelar, devolver, consultar pedidos e cadastrar ou
  editar produtos, categorias, clientes e fornecedores. Tudo entra na fila e é enviado na ordem em que foi feito.
- Cópia local renovada a cada 5 minutos: cadastros, caixa, pedidos em aberto e vendas dos últimos 7 dias.
- Caixa, estoque e vendas mostram na hora o efeito do que ainda não foi enviado.
- *Relatórios → Feitas sem internet* explica os novos casos a conferir (dois computadores abriram o caixa,
  fechamento não aplicado, cadastro alterado em dois lugares etc.).

### Corrigido
- Internet caindo no meio de uma abertura, devolução ou cadastro não gera mais registro repetido.
- O estoque inicial de um produto novo é gravado junto com o produto (antes, uma falha no meio deixava o saldo zerado).

## [0.4.4] - 2026-12-12

### Segurança
- Teste que barra tabela sem RLS e função ou tabela acessível sem login.
- Token do GitHub não fica gravado no disco durante CI e release; derivação de chave do backup reforçada.
- Electron atualizado para 45.7.0 (correções do Chromium embutido).
- Removida uma captura de tela versionada por engano.

## [0.4.3] - 2026-12-12

### Corrigido
- Preço alterado (neste ou em outro computador) com o produto já no carrinho: o carrinho continuava com o
  preço antigo e o servidor cobrava o novo (falha "pagamento insuficiente" ou troco errado na tela). Agora o
  carrinho acompanha o cadastro, avisa a mudança, e o total é conferido com o servidor antes de cobrar.
- Esc com uma janela aberta sobre outra (ex.: cancelar venda no detalhe) fechava as duas.
- Trava contra envio duplicado ao concluir a venda (Enter repetido), independente do redesenho da tela.
- Usuário desativado pelo administrador continuava com a tela aberta; agora é desconectado em até 10 min, e
  mudanças de perfil (ex.: operador → gerente) passam a valer sem sair e entrar.
- Canais de atualização ao vivo com nome único por tela (evita conflito ao reabrir a tela).

### Testes
- Casos de borda no banco: mesmo produto em duas linhas, desconto de 100%, devoluções parciais somando o total,
  cancelar após devolver, usuário desativado com venda offline pendente, pedido atravessando o fechamento do caixa.

## [0.4.2] - 2026-12-12

### Corrigido
- O app só procurava atualização ao abrir. Num balcão que fica aberto o dia todo, versões novas não chegavam.
  Agora procura a cada 2 horas e ao voltar da suspensão.
- O aviso "nova versão pronta" se perdia se o download terminasse com a tela de login aberta.
- Aviso de download em andamento e registro do atualizador em `%APPDATA%\Adega Caixa\logs\atualizacao.log`.

## [0.4.1] - 2026-12-12

### Corrigido
- Trocar de tela no meio de uma venda (ex.: F8 para abrir o caixa) apagava o carrinho. Agora a venda em
  andamento é mantida até ser concluída ou limpa (por usuário, enquanto o programa estiver aberto).
- Atalhos F1/F7/F8/F9 funcionavam com a janela de pagamento aberta e tiravam o atendente da venda.
- Código de barras não cadastrado podia adicionar o primeiro produto "parecido" da busca. Agora avisa que o
  código não está cadastrado.
- F4 sem caixa aberto abria o pagamento e criava um pedido em aberto à toa; agora só avisa.
- Pagamento em cartão/Pix acima do que faltava não era lançado (sem aviso); agora lança o valor que falta.
- Campo de quantidade no carrinho seleciona o número ao clicar, para digitar por cima.
- Pedidos: venda finalizada passa a ser filtrada pela data da finalização (igual aos relatórios) e
  cancelada pela data do cancelamento.
- "Continuar pedido" pede confirmação se houver outra venda em andamento.
- Exportar produtos em CSV não inclui mais o custo para operadores (a tela já escondia).

### Testes
- Simulação de dois dias de loja (vendas de dois atendentes, pedidos, cancelamento, devoluções, vendas sem
  internet, taxas, sangria e fechamento) conferindo estoque, caixa e relatórios entre si.

## [0.4.0] - 2026-12-01

### Adicionado
- **Taxas da maquininha**: percentual e valor fixo por transação para débito, crédito e Pix (Minha conta, admin).
  A taxa fica gravada em cada pagamento, inclusive nas vendas feitas sem internet.
- Custo dos produtos gravado em cada item vendido.
- **Líquido e lucro** por venda (view `vendas_resultado`): no histórico de pedidos, no detalhe da venda e na nova
  aba **Relatórios → Resultado**; taxas também em **Formas de pagamento**.

## [0.3.1] - 2026-12-01

### Segurança
- Electron 33 → 45 (Chromium 156), electron-builder 26, electron-updater 6.8, Vite 8, Vitest 5,
  react-router 7.18 — corrigem falhas conhecidas, inclusive integridade do ASAR e redirecionamento aberto.
- Fusíveis do Electron ativados (sem RunAsNode, sem NODE_OPTIONS/--inspect, integridade do ASAR).
- Navegação travada na página do app, `<webview>` bloqueado, permissões de câmera/microfone/etc. negadas,
  IPC só do quadro principal, chaves do armazenamento local validadas, comprovante com CSP própria.
- Banco: limites de tamanho em textos livres, validação das configurações da loja, descarte offline limitado.
- Edge Function: validação do identificador do usuário.
- GitHub Actions fixadas por hash (v5), frase do backup via stdin, Dependabot.

### Corrigido
- Abrir o programa com ele já aberto iniciava uma segunda cópia que podia gravar a fila offline em paralelo
  (risco de perder operações). Agora a segunda cópia só traz a primeira para a frente.
- Sessão e configuração gravadas com fsync (resistem a queda de energia).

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

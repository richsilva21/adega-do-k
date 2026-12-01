# Adega Caixa

Sistema de gestão de caixa, vendas e estoque para adegas: aplicativo **instalável no Windows** com dados
centralizados e sincronizados em um banco **PostgreSQL gerenciado (Supabase)**. Cada funcionário tem uma conta
permanente e acessa de qualquer computador da loja.

> Controle **interno**. O sistema **não emite NF-e/NFC-e** e não processa pagamentos: cartão e Pix são
> registrados após a confirmação na maquininha/banco. O comprovante impresso é um recibo sem valor fiscal.

## Funcionalidades

| Área | O que faz |
|---|---|
| **Vender (PDV)** | Busca por código de barras/nome, leitor de código de barras, quantidade rápida (`3*código`), desconto (com limite por perfil), cliente, pagamento misto (dinheiro, débito, crédito, Pix) com troco, comprovante impresso, pedidos salvos em aberto e retomados depois |
| **Pedidos** | Histórico com filtros, reimpressão, edição de pedidos em aberto, cancelamento (com motivo) e devolução parcial/total com reembolso e retorno ao estoque |
| **Caixa** | Abertura com valor inicial, suprimento e sangria, valores esperados por forma de pagamento em tempo real, fechamento com conferência e relatório de diferenças |
| **Produtos e estoque** | Cadastro (nome, categoria, marca, código de barras, custo, preço, estoque, mínimo, fornecedor), entradas, perdas, ajustes por contagem, histórico de movimentos, exportação CSV |
| **Clientes e fornecedores** | Cadastros com histórico de compras (clientes) e de entradas de mercadoria (fornecedores) |
| **Relatórios** | Vendas por dia, mais vendidos, formas de pagamento, estoque baixo, movimentações de caixa, aberturas e fechamentos — com exportação CSV |
| **Usuários e segurança** | Login individual, perfis Administrador/Gerente/Operador validados **no banco**, auditoria imutável, histórico financeiro que não pode ser apagado |
| **Atualizações** | O app se atualiza sozinho a partir do GitHub Releases |

## Arquitetura em uma linha

`App Electron (React)` ⇄ HTTPS ⇄ `Supabase: Auth + PostgreSQL (RLS + funções transacionais) + Realtime + Edge Function` — detalhes em [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

## Começando

1. **Configure o Supabase** (uma vez): [docs/CONFIGURACAO-SUPABASE.md](docs/CONFIGURACAO-SUPABASE.md)
2. **Desenvolva/execute localmente**: [docs/DESENVOLVIMENTO.md](docs/DESENVOLVIMENTO.md)
3. **Gere o instalador e publique versões**: [docs/PUBLICACAO.md](docs/PUBLICACAO.md)
4. **Instale e use na loja**: [docs/MANUAL.md](docs/MANUAL.md)
5. **Backup e restauração**: [docs/BACKUP.md](docs/BACKUP.md)
6. **Segurança e LGPD**: [docs/SEGURANCA.md](docs/SEGURANCA.md)

Comandos principais:

```powershell
npm install          # dependências
npm run dev          # app em modo desenvolvimento
npm test             # testes (banco PostgreSQL embutido + utilitários)
npm run build        # verificação de tipos + build
npm run dist         # instalador local (veja a observação sobre Smart App Control em docs/PUBLICACAO.md)
```

## Estrutura

```
supabase/
  migrations/          esquema, regras de negócio (funções SQL), RLS e relatórios — versionados
  functions/admin-usuarios/   Edge Function: criar/editar usuários (única que usa a chave de serviço)
src/
  main/                processo principal do Electron (janela, sessão criptografada, impressão, atualização)
  preload/             ponte segura (contextBridge) entre interface e sistema
  shared/              tipos do contrato IPC
  renderer/            interface React (páginas, componentes, bibliotecas)
test/                  testes automatizados (Vitest + PGlite)
scripts/               importação do sistema anterior, backup local
.github/workflows/     CI, release (instalador + GitHub Releases) e backup diário
docs/                  documentação
```

## Situação do projeto

Versão **0.1.0** — fluxos principais implementados de ponta a ponta. O que **não** está concluído está listado,
sem simulação, em [docs/PENDENCIAS.md](docs/PENDENCIAS.md). Histórico em [CHANGELOG.md](CHANGELOG.md).

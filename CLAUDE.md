# Adega Caixa (v2 — Electron + Supabase)

App desktop de caixa/vendas/estoque com dados centralizados no Supabase. Ver `README.md` e `docs/ARQUITETURA.md`.

## Comandos
- `npm test` — testes (PGlite aplica `supabase/migrations` e testa com RLS)
- `npm run typecheck` / `npm run build` / `npm run dev`
- Node fica em `C:\Program Files\nodejs` (adicione ao PATH na sessão do shell se necessário)

## Regras permanentes
1. Dinheiro sempre em centavos inteiros (`bigint`), nunca float.
2. Vendas, pagamentos, movimentos e auditoria nunca são alterados/apagados fora das transições permitidas — imposto por triggers.
3. Regras de negócio e permissões ficam no banco (funções SECURITY DEFINER + RLS); a interface só esconde opções.
4. Mudança de esquema = nova migração em `supabase/migrations` (nunca editar migração já aplicada em produção) + teste em `test/banco`.
5. Nenhum segredo no repositório; a chave service_role só existe na Edge Function.
6. Interface em pt-BR. Recursos não concluídos ficam listados em `docs/PENDENCIAS.md` — nada simulado.
7. Ao fim de cada etapa: testes, commit claro, `CHANGELOG.md` atualizado.

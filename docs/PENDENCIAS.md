# Pendências e limitações conhecidas

Itens **não concluídos** nesta versão — nada abaixo é simulado no app.

## Funcionais

| Item | Situação | Impacto |
|---|---|---|
| **Login sem internet** | Não implementado | Sem internet só continua trabalhando quem já estava logado naquele computador. Trocar de usuário offline exigiria guardar um verificador de senha local |
| Abrir/fechar caixa, cancelar, devolver e cadastrar **sem internet** | Não implementado (intencional) | Essas operações dependem do estado do servidor; ficam disponíveis quando a conexão volta |
| Operações offline em **mais de um computador** ao mesmo tempo | Funciona, com ressalva | Cada computador só vê as próprias operações pendentes até o envio; o estoque pode divergir e é sinalizado |
| Emissão de **NFC-e/NF-e** | Fora do escopo | Exige certificado digital e integração com SEFAZ/provedor fiscal |
| **Integração com maquininha/TEF e Pix dinâmico** | Não implementado | Pagamentos são registrados manualmente após confirmação |
| Impressão **térmica direta (ESC/POS)** e gaveta automática | Não implementado | A impressão usa o diálogo do Windows; funciona com impressoras térmicas instaladas como impressora comum (layout 80 mm) |
| Mais de **um caixa aberto ao mesmo tempo** (vários balcões com caixas separados) | Não implementado | Hoje há um caixa por loja; vários computadores vendem no mesmo caixa |
| **Reabertura de caixa** fechado | Não implementado (intencional) | Correções após o fechamento via devolução/ajuste |
| Produtos **fracionados/a granel** (kg, ml) e kits/combos | Não implementado | Quantidades são inteiras |
| Preço promocional/agendado, múltiplas tabelas de preço | Não implementado | — |
| Contas a pagar/receber, fiado | Não implementado | — |
| Bloqueio automático de tela por inatividade | Não implementado | Configure o tempo máximo de sessão no Supabase |
| Atualização automática com **repositório privado** | Não implementado | Use repositório público para os releases ou distribua o instalador manualmente |
| Assinatura de código do instalador | Depende de certificado | Ver [PUBLICACAO.md](PUBLICACAO.md) |
| Instalador para macOS/Linux | Não configurado | O código é multiplataforma; faltam alvos no electron-builder |

## Verificação

| Item | Situação |
|---|---|
| Regras de banco (permissões, vendas, caixa, estoque, devoluções, relatórios, imutabilidade) | Cobertas por testes automatizados em PostgreSQL real (PGlite) |
| Interface | Verificada por tipos (TypeScript) e execução do app (telas de configuração e login, tratamento de falta de conexão). **Os fluxos de tela com um projeto Supabase real ainda precisam de teste manual de aceitação** (roteiro abaixo) |
| Edge Function `admin-usuarios` | Não há teste automatizado (roda em Deno no Supabase); validar no roteiro abaixo |
| Backup/restauração | Workflow pronto; **executar e testar uma restauração** após configurar os segredos |

## Roteiro de aceitação (fazer após configurar o Supabase)

1. Login como admin → criar um gerente e um operador.
2. Gerente: criar categoria, fornecedor e 2 produtos com estoque inicial; fazer uma entrada e uma perda.
3. Operador: abrir caixa → vender com pagamento misto e troco → imprimir comprovante → salvar e retomar pedido.
4. Operador: tentar desconto acima de 10% (deve ser recusado) e tentar cancelar venda finalizada (recusado).
5. Gerente: cancelar uma venda; fazer devolução parcial em dinheiro.
6. Abrir o app em outro computador com outro usuário: conferir que estoque e caixa aparecem atualizados.
7. Suprimento, sangria e fechamento com diferença → imprimir relatório.
8. Relatórios: conferir os números do dia e exportar CSV.
9. Admin: desativar o operador e confirmar que ele perde o acesso; ver a auditoria.
10. Rodar o workflow de backup e restaurar num projeto de teste.
11. Sem internet (desligue o Wi-Fi/cabo com o caixa aberto): vender, fazer um suprimento, imprimir o comprovante,
    fechar e reabrir o programa (deve continuar logado e com as pendências). Religar a internet e conferir que as
    operações foram enviadas, aparecem em Pedidos/Caixa e em *Relatórios → Feitas sem internet*.

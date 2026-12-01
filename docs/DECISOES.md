# Registro de decisões

| # | Decisão | Motivo |
|---|---|---|
| D1 | Projeto novo (`adega-caixa`) em vez de evoluir o sistema Python/SQLite | O anterior foi desenhado para uma máquina offline; o requisito agora é conta permanente acessível de várias máquinas, sem dados presos ao computador |
| D2 | Supabase como backend | Auth, Postgres, Realtime e backups gerenciados sem manter servidor próprio; dependência externa documentada |
| D3 | Regras de negócio em funções PL/pgSQL | Transação única por operação, regra vale para qualquer cliente, testável com Postgres real |
| D4 | Online obrigatório na v0.1; **a partir da v0.2, venda, suprimento e sangria funcionam sem internet** | Fila local criptografada, idempotente pela chave da operação, enviada quando a conexão volta |
| D5 | Estoque não pode ficar negativo — **exceto por venda offline** | Venda offline já aconteceu fisicamente; recusá-la apagaria um fato. O saldo negativo é sinalizado para conferência |
| D14 | Venda offline com conflito é aceita e marcada com divergências, não recusada | Recusar uma venda já paga faria o dinheiro sumir do controle; o gerente confere no relatório |
| D15 | Fechar o caixa exige a fila daquele caixa vazia no computador | Evita fechamento com vendas fora da conferência |
| D6 | Um caixa aberto por loja | Modelo do sistema anterior; simplifica conferência |
| D7 | Cancelamento só com o caixa da venda aberto; depois, devolução | O dinheiro de um caixa fechado já foi conferido; a saída precisa ocorrer no caixa atual |
| D8 | Edição de pedido em aberto reprecifica pelo cadastro atual | O preço é sempre definido pelo servidor |
| D9 | Login por usuário convertido em e-mail sintético (`login@dominio`) | Funcionários sem e-mail; o Supabase Auth exige e-mail |
| D10 | Desconto do operador limitado (padrão 10%, configurável) | Controle comum em balcão; acima disso, gerente |
| D11 | Sangria permitida ao operador, limitada ao dinheiro esperado | Operação diária; fica auditada |
| D12 | Devolução proporcional ao valor pago (inclui desconto geral) | Evita reembolsar mais do que foi pago |
| D13 | Cadastros nunca excluídos, só inativados | Preserva o histórico de vendas e movimentos |

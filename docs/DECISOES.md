# Registro de decisões

| # | Decisão | Motivo |
|---|---|---|
| D1 | Projeto novo (`adega-caixa`) em vez de evoluir o sistema Python/SQLite | O anterior foi desenhado para uma máquina offline; o requisito agora é conta permanente acessível de várias máquinas, sem dados presos ao computador |
| D2 | Supabase como backend | Auth, Postgres, Realtime e backups gerenciados sem manter servidor próprio; dependência externa documentada |
| D3 | Regras de negócio em funções PL/pgSQL | Transação única por operação, regra vale para qualquer cliente, testável com Postgres real |
| D4 | Online obrigatório na v0.1; a partir da v0.2, venda, suprimento e sangria sem internet; **a partir da v0.5, também login, caixa, cancelamento, devolução e cadastros** | Fila local criptografada, idempotente pela chave da operação, enviada quando a conexão volta |
| D5 | Estoque não pode ficar negativo — **exceto por venda offline** | Venda offline já aconteceu fisicamente; recusá-la apagaria um fato. O saldo negativo é sinalizado para conferência |
| D14 | Venda offline com conflito é aceita e marcada com divergências, não recusada | Recusar uma venda já paga faria o dinheiro sumir do controle; o gerente confere no relatório |
| D15 | Com internet, fechar o caixa exige a fila daquele caixa vazia; sem internet, fecha com os valores do computador e o fechamento é enviado por último | Evita fechamento com vendas fora da conferência |
| D16 | Fechamento offline não fecha a loja se outro computador usou o caixa | A contagem de uma gaveta não representa o caixa todo; fica registrada para o gerente |
| D17 | Login offline por verificador local, com validade de 30 dias | Permite troca de turno sem internet sem guardar senha; a validade limita o acesso de quem foi desativado |
| D19 | Pack, combo e dose não têm estoque próprio; a composição fica gravada em cada venda | Um só saldo por garrafa ou lata; mudar a receita não altera o que volta num cancelamento antigo |
| D18 | Conflito de cadastro: vale o que está no servidor | A edição online é mais recente do ponto de vista da loja; o valor informado offline aparece no relatório |
| D6 | Um caixa aberto por loja | Modelo do sistema anterior; simplifica conferência |
| D7 | Cancelamento só com o caixa da venda aberto; depois, devolução | O dinheiro de um caixa fechado já foi conferido; a saída precisa ocorrer no caixa atual |
| D8 | Edição de pedido em aberto reprecifica pelo cadastro atual | O preço é sempre definido pelo servidor |
| D9 | Login por usuário convertido em e-mail sintético (`login@dominio`) | Funcionários sem e-mail; o Supabase Auth exige e-mail |
| D10 | Desconto do operador limitado (padrão 10%, configurável) | Controle comum em balcão; acima disso, gerente |
| D11 | Sangria permitida ao operador, limitada ao dinheiro esperado | Operação diária; fica auditada |
| D12 | Devolução proporcional ao valor pago (inclui desconto geral) | Evita reembolsar mais do que foi pago |
| D13 | Cadastros nunca excluídos, só inativados | Preserva o histórico de vendas e movimentos |

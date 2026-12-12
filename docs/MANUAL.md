# Manual de instalação e uso

## Instalar em um computador da loja

1. Baixe `Adega-Caixa-Setup-X.Y.Z.exe` na página **Releases** do repositório.
2. Execute. Se aparecer “O Windows protegeu o computador”, clique em *Mais informações → Executar assim mesmo*
   (acontece enquanto o instalador não é assinado).
3. Abra **Adega Caixa** pelo atalho. Na primeira vez, se o instalador não trouxer o servidor embutido, informe
   **URL**, **chave pública** e **domínio de login** (o administrador tem esses dados).
4. Entre com seu usuário e senha. A mesma conta funciona em todos os computadores.

Para trocar o servidor de um computador: **Ctrl + Shift + F12**.

### Atualizações

O programa procura versões novas ao abrir, a cada 2 horas e quando o computador volta da suspensão. Baixa em
segundo plano (uma faixa mostra o andamento) e instala ao fechar, ou na hora pelo botão **Reiniciar agora**.
Normalmente só a diferença é baixada (poucos MB). Histórico do atualizador:
`%APPDATA%\Adega Caixa\logs\atualizacao.log`.

## Rotina do dia

1. **Abrir o caixa** (F8): conte o troco e informe o valor inicial.
2. **Vender** (F1):
   - Leia o código de barras ou digite parte do nome e tecle **Enter**. `3*789…` lança 3 unidades.
   - Ajuste quantidades, desconto (botões 5% e 10%) e o cliente, se houver.
   - **F4** — receber: digite o valor e escolha a forma; pode combinar (ex.: parte Pix, parte dinheiro).
     **Enter** registra em dinheiro. O troco aparece na hora.
   - Confirme cartão/Pix na maquininha/app do banco **antes** de concluir.
   - Imprima o comprovante se o cliente pedir.
   - **F6** salva o pedido em aberto (ex.: cliente vai buscar mais itens); retome em **Pedidos → Continuar pedido**.
3. **Suprimento/Sangria** em **Caixa** sempre com motivo.
4. **Fechar o caixa**: conte a gaveta, some comprovantes de cartão e os Pix, informe os valores **contados**. O
   sistema mostra a diferença por forma de pagamento e permite imprimir o relatório para assinatura.

## Cancelamentos e devoluções

- **Pedido em aberto**: qualquer usuário pode descartar (com motivo).
- **Venda finalizada, caixa ainda aberto**: gerente/admin cancela; o estoque volta e o valor sai do caixa.
- **Venda de um caixa já fechado**: gerente/admin registra **devolução** (parcial ou total). O reembolso sai do
  caixa aberto; marque se o item volta ao estoque ou se está avariado. Estorno de cartão/Pix é feito na
  maquininha/banco.

## Taxas da maquininha e quanto sobra (admin)

Em **Minha conta → Taxas da maquininha**, informe para débito, crédito e Pix o **percentual** e, se houver, o
**valor fixo por transação**. Ex.: crédito 4,98% + R$ 0,40.

- A taxa fica **gravada em cada pagamento** no momento da venda: mudar a taxa depois não altera vendas antigas.
- O **custo** de cada produto também fica gravado na venda.
- Em **Pedidos** aparecem, por venda, as **taxas** e o **líquido** (o que fica, já sem taxas e devoluções);
  gerente e admin veem também o **lucro** (líquido menos o custo dos produtos). Abrindo uma venda, o detalhe mostra
  a taxa de cada pagamento.
- Em **Relatórios → Resultado**: por dia, vendido, devoluções, taxas, líquido, custo e lucro.
  **Formas de pagamento** também mostra as taxas.
- Devolução não devolve a taxa (a maquininha normalmente não estorna); o custo do item só sai se ele voltou ao
  estoque.
- Vendas feitas antes da versão 0.4.0 não têm taxa gravada e usam o custo atual do produto (aparece como
  “estimado” no detalhe da venda).

## Estoque (gerente/admin)

Em **Produtos → Estoque**:

- **Entrada**: mercadoria recebida (custo e fornecedor opcionais; o custo atualiza o cadastro).
- **Perda**: quebra, vencimento, consumo — motivo obrigatório.
- **Ajuste**: informe a quantidade **contada**; o sistema registra a diferença.

O saldo nunca é editado diretamente. Tudo fica no **Histórico** do produto.

## Perfis

- **Operador**: vende, opera o caixa, cadastra clientes, consulta produtos. Desconto até o limite (padrão 10%).
- **Gerente**: + produtos, estoque, fornecedores, cancelamentos, devoluções e relatórios.
- **Administrador**: + usuários, auditoria e dados da loja (nome e rodapé do comprovante, limite de desconto).

## Atalhos

| Tecla | Ação |
|---|---|
| F1 | Vender |
| F2 | Ir para a busca de produtos |
| F4 | Receber pagamento |
| F6 | Salvar pedido em aberto |
| F7 | Pedidos |
| F8 | Caixa |
| F9 | Produtos |
| Esc | Fechar janela/limpar busca |

## Sem internet

Se a internet cair, **continue vendendo normalmente**. Uma faixa laranja no topo avisa e mostra quantas
operações aguardam envio.

- **Funciona sem internet:** vender (todas as formas de pagamento, troco, desconto, comprovante), suprimento,
  sangria e consulta de produtos/preços.
- **Precisa de internet:** entrar no programa, abrir e fechar o caixa, cancelar, devolver, cadastros e relatórios.
- As vendas feitas sem internet ficam **salvas e criptografadas no computador** e são enviadas sozinhas quando a
  conexão volta. O comprovante sai com um código provisório (`OFFLINE XXXX`); o número definitivo aparece depois
  em **Pedidos**.
- **Não clique em Sair** enquanto estiver sem internet: não será possível entrar de novo até a conexão voltar.
  Fechar o programa pode: ao abrir de novo, você continua logado e as pendências continuam lá.
- **Não desinstale o programa nem formate o computador** com operações pendentes.
- O caixa só pode ser fechado depois que tudo foi enviado.
- Se o servidor recusar alguma operação, a faixa avisa. Um gerente abre **Ver pendências** e escolhe *Tentar de
  novo* ou *Descartar* (o descarte fica registrado na auditoria).
- O gerente confere as vendas feitas sem internet em **Relatórios → Feitas sem internet** (estoque que ficou
  negativo, preço diferente do cadastro etc.).

## Esqueci a senha

Peça ao administrador: **Usuários → Redefinir senha**. Depois, troque em **Minha conta**.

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

## Packs, combos e doses (gerente/admin)

Em **Produtos → Composição**, com internet:
1. Bebida vendida em dose: abra a composição da **garrafa** e informe quantas doses ela rende.
2. No pack, combo ou dose, adicione o que sai do estoque a cada venda. Ex.: pack = 15 unidades de Skol;
   dose com energético = 1 **dose** de gin + 1 **unidade** de Red Bull.

Esses produtos não têm estoque próprio: o número mostrado é quantos dá para montar, e o custo é a soma dos itens.
Dê entrada só nas garrafas e latas. Se a garrafa aberta não bater com o sistema, corrija em
**Estoque → Garrafa aberta**.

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

- **Funciona sem internet:** entrar no programa, vender, abrir e fechar o caixa, suprimento, sangria, cancelar,
  devolver, consultar pedidos e cadastrar ou editar produtos, categorias, clientes e fornecedores.
- **Precisa de internet:** entrada, perda e ajuste de estoque, salvar pedido em aberto, históricos, relatórios,
  usuários e configurações.
- **Para entrar sem internet**, o usuário precisa já ter entrado com internet **naquele computador** nos últimos
  30 dias. Depois de 5 senhas erradas o programa pede para esperar.
- O que é feito sem internet fica **salvo e criptografado no computador** e é enviado sozinho, na ordem, quando a
  conexão volta. Vendas e caixas saem com um código provisório (`OFFLINE XXXX`, `(a enviar)`); o número definitivo
  aparece depois do envio.
- **Pedidos** mostra, sem internet, os pedidos em aberto e as vendas dos últimos 7 dias.
- **Mais de um computador sem internet:** cada um só enxerga o que fez. Se os dois abrirem o caixa, tudo entra num
  caixa só no envio, e quem fecha é o gerente, com as duas contagens somadas.
- Quando a internet volta, espere a faixa "Enviando…" sumir antes de fechar o caixa.
- **Não desinstale o programa nem formate o computador** com operações pendentes.
- Se o servidor recusar alguma operação, a faixa avisa. Um gerente abre **Ver pendências** e escolhe *Tentar de
  novo* ou *Descartar* (o descarte fica registrado na auditoria).
- O gerente confere o que foi feito sem internet em **Relatórios → Feitas sem internet** (estoque que ficou
  negativo, preço diferente do cadastro etc.).

## Esqueci a senha

Peça ao administrador: **Usuários → Redefinir senha**. Depois, troque em **Minha conta**.

# Sprint 6 · Compra e reputação

O SafraDireta comercializa lotes inteiros. Um comprador pode guardar vários anúncios no carrinho. Ao finalizar, cada lote gera um pedido independente com um vendedor, uma reserva de 30 minutos e seu próprio pagamento. O limite do MVP é de dois pedidos aguardando pagamento por comprador. Esses critérios seguem o frontend da dev no commit b849c1c.

## Modelo relacional

```mermaid
erDiagram
    CONTA ||--o{ CARRINHO_ITEM : adiciona
    ANUNCIO ||--o{ CARRINHO_ITEM : integra
    CONTA ||--o{ PEDIDO : compra
    ANUNCIO ||--o{ PEDIDO : origina
    PEDIDO ||--o| PAGAMENTO_CARTAO : recebe
    PEDIDO ||--o{ AVALIACAO_PEDIDO : permite
    CONTA ||--o{ AVALIACAO_PEDIDO : escreve
    CONTA ||--o{ AVALIACAO_PEDIDO : recebe
```

| História | Estrutura e regra |
|---|---|
| US-039 | A chave composta de carrinho_item identifica o par comprador e anúncio. Adicionar duas vezes conserva uma linha. Adicionar ao carrinho ainda permite que outro comprador reserve. |
| US-040 | finalizar_carrinho bloqueia a conta e os lotes em ordem de ID. Confere disponibilidade e cotação da Sprint 5, copia título, preço e frete para pedido, pausa os anúncios e remove os itens. Uma falha desfaz o checkout inteiro. Um índice único parcial impede vender duas vezes o mesmo lote e permite nova reserva após expiração. |
| US-043 | registrar_pagamento recebe a confirmação do processador. A chave primária de pagamento_cartao limita o pedido a um comprovante. A referência externa é única. Uma reentrega da mesma confirmação é idempotente. O pedido passa a PAGO e o lote a VENDIDO na mesma transação. O comprovante guarda bandeira, últimos quatro dígitos, parcelas e data. |
| US-042 | O vendedor pode registrar_envio para passar de PAGO a EM_TRANSPORTE. O comprador pode confirmar_recebimento em qualquer dos dois estados. A confirmação grava data e observação e conclui o pedido. |
| US-034 | Cada participante pode avaliar a contraparte uma vez por pedido concluído. O banco deriva o destinatário a partir do autor e aceita notas inteiras de 1 a 5. reputacao_conta calcula média e quantidade. Até a primeira avaliação, a consulta da conta retorna zero linhas. |
| US-045 | O roteiro transacional em backend/tests/sprint6.sql cria duas contas e um lote, percorre a compra e valida duplicidades, autoria, reputação e venda. O ROLLBACK final descarta as linhas de teste. |

## Integração com o backend

Aplicar backend/sql/15_sprint6.sql uma vez após a migração 14, como proprietário. O papel safra_app consulta as tabelas novas e chama as funções. O backend deve obter o identificador do participante da sessão autenticada, validar o retorno do provedor antes de registrar o pagamento e filtrar as consultas por participante. O checkout requer uma linha em cotacao_frete para cada item, inclusive retirada FOB com valor zero.

Chamar expirar_reservas antes de listar disponibilidade ou em uma rotina periódica. O checkout também chama essa função. Após o prazo, o pagamento é recusado mesmo antes da próxima limpeza. A API deve confirmar a transação da limpeza independentemente quando precisar publicar a liberação imediatamente. Chat e notificações continuam sob responsabilidade da integração da aplicação.

## Validação

Em uma base PostgreSQL de teste com as migrações anteriores e os produtos do seed 06, executar a partir de backend com uma conexão de proprietário configurada:

```sh
psql -X -v ON_ERROR_STOP=1 -f sql/15_sprint6.sql
psql -X -v ON_ERROR_STOP=1 -f tests/sprint6.sql
```

Para homologar concorrência, usar duas sessões com compradores distintos e o mesmo lote. Somente um checkout deve obter a reserva. Testar também dois lotes no mesmo carrinho, com o segundo indisponível, e conferir que o primeiro continua ativo e ambos permanecem no carrinho. Para homologar o prazo, antecipar expira_em em uma base de teste, executar expirar_reservas e conferir pedido EXPIRADO e lote ATIVO.

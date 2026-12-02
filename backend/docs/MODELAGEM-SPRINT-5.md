# Safra Direta · Modelagem da Sprint 5

**90 pontos · PostgreSQL · schema safradireta.** Referência do front [dev, commit 68e7886](https://github.com/ZinPedro/SafraDireta/tree/68e78868be7237c6dd03be533510d30fc104239d). Aplicar a migration 14 uma vez, após as migrations da Sprint 4, como proprietário do schema e com o papel safra_app existente.

| História | Persistência e leitura | Regra de integração |
|---|---|---|
| US-036 · Selo (12) | Cada linha de selo_vendedor representa um período de verificação de PF ou PJ. Índice único parcial limita a uma concessão vigente. | O administrador concede após revisão documental. Revogar preenche autor e data. Uma nova aprovação abre outro período. Gravar auditoria e notificação na mesma transação. |
| US-037 · Denúncia (12) | denuncia_anuncio guarda protocolo único, autor, motivo, descrição e datas. Os nomes e o título vêm das entidades relacionadas. | Validar sessão, anúncio ativo e autoria distinta do vendedor. Os sete motivos seguem adReportsStorage.ts. Fraude e outro exigem 15 caracteres. Máximo de 600 para todos. |
| US-038 · Moderação (18) | A mesma denúncia alimenta a fila por status e data. Cada conclusão registra responsável, instante e decisão. | Na transação, bloquear anúncio e denúncia em ordem consistente, conferir permissão administrativa e estado aberto, aplicar decisão, auditar e notificar. |
| US-022 · Distância (18) | localizacao_anuncio fornece município e UF públicos. distancia_municipal_km recebe os dois pares de coordenadas municipais. | Resolver origem e destinos pelo mesmo municipiosCoordenadas.json de MarketPage. Com raio ativo, excluir destinos desconhecidos e incluir a borda. Ordenar por km e ID. |
| US-041 · Frete (18) | cotacao_frete guarda a última simulação por comprador e anúncio. A PK composta isola as escolhas entre compradores. | Recalcular no servidor segundo freightCalculator.ts e salvar por UPSERT. FOB representa retirada com frete zero. SafraLog exige destino e memória de cálculo. |
| US-007 · Recuperação (12) | recuperacao_acesso guarda digest único, emissão, expiração e consumo. A chave da conta limita o fluxo a um link atual. | Enviar o token original de alta entropia pelo canal de recuperação. Reemissão substitui digest, datas e limpa consumo. A página /recuperar-senha recebe o token. |

## Entidades e cardinalidades

```mermaid
erDiagram
    conta ||--o| habilitacao_vendedor : possui
    habilitacao_vendedor ||--o{ selo_vendedor : recebe
    conta ||--o{ selo_vendedor : concede
    conta |o--o{ selo_vendedor : revoga
    anuncio ||--o| localizacao_anuncio : localiza
    anuncio ||--o{ denuncia_anuncio : recebe
    conta ||--o{ denuncia_anuncio : denuncia
    conta |o--o{ denuncia_anuncio : analisa
    anuncio ||--o{ cotacao_frete : contextualiza
    conta ||--o{ cotacao_frete : simula
    conta ||--o| recuperacao_acesso : solicita
```

## Consultas e transações da API

Os exemplos usam o search_path safradireta, pg_catalog e parâmetros posicionais do PostgreSQL.

**Selo público.** Consultar o período aberto para o vendedor em todas as vitrines. Expor o booleano ao público. Os identificadores dos revisores pertencem à área administrativa.

```sql
SELECT EXISTS (
    SELECT 1 FROM selo_vendedor WHERE vendedor_id = $1 AND revogado_em IS NULL
) AS selo_verificado;
```

**Fila administrativa.** PENDENTE e EM_ANALISE são estados abertos. A unicidade parcial impede duplicidade mesmo em duas requisições simultâneas e permite nova denúncia após conclusão. Descartar encerra como IMPROCEDENTE. Pausar encerra como PROCEDENTE e muda estado_comercial para PAUSADO. Bloquear encerra como PROCEDENTE e muda estado_moderacao para BLOQUEADO, preservando o histórico. A atualização final deve exigir status aberto e afetar exatamente uma linha.

**Filtro municipal.** Usar a latitude e longitude do centro do município do catálogo para reproduzir o front. A precisão do mapa do anúncio e o endereço de retirada têm outras finalidades. Exemplo de consulta para candidatos já autorizados pela consulta pública do mercado: a API fornece em $1 um array JSON com id, lat e lon dos anúncios candidatos, em $2 e $3 a origem e em $4 o raio positivo em km.

```sql
WITH distancias AS (
    SELECT p.id, distancia_municipal_km($2, $3, p.lat, p.lon) AS km
    FROM jsonb_to_recordset($1::jsonb) AS p(id uuid, lat float8, lon float8)
)
SELECT id, km FROM distancias WHERE km <= $4 ORDER BY km, id;
```

**Memória da cotação.** O JSONB preserva o objeto FreightQuote, incluindo municípios de origem/destino, distâncias geodésica e rodoviária, transportadora, veículo, viagens, custo base, margem, seguro, taxa, total, prazo e impacto por arroba ou saca. O servidor preenche as colunas de destino e total a partir do mesmo cálculo. No FOB grava total zero e memória NULL. Exemplo SafraLog para grãos: 20 t, 100 km geodésicos e lote de R$ 50.000. A estimativa rodoviária é 120 km. A base de R$ 926 (350 + 0,24 × 20 × 120) sobe ao piso de R$ 950. Com margem de R$ 142,50 e seguro de R$ 200, a cotação é R$ 1.292,50. A cotação identifica uma simulação, sem gerar pedido ou cobrança.

**Troca de senha.** Ao emitir, serializar pela conta e fazer UPSERT em recuperacao_acesso. No resgate, localizar a conta pelo digest, bloquear a linha de conta antes de modificar a recuperação e executar as três escritas em uma transação. A API deve prosseguir somente se o primeiro UPDATE retornar a conta esperada. Se qualquer escrita falhar, fazer rollback. A resposta à solicitação de link deve ser igual para e-mails conhecidos e desconhecidos.

```sql
UPDATE recuperacao_acesso SET consumido_em = statement_timestamp()
WHERE token_hash = $1 AND consumido_em IS NULL AND expira_em > statement_timestamp()
RETURNING conta_id;
-- $2 recebe a conta retornada e $3 recebe o hash da nova senha.
UPDATE conta SET senha_hash = $3, atualizado_em = now() WHERE id = $2;
UPDATE sessao SET revogada_em = now() WHERE conta_id = $2 AND revogada_em IS NULL;
```

O DDL completo, com tipos, nulabilidade, índices, restrições e privilégios por coluna, está em [14_sprint5.sql](../sql/14_sprint5.sql).

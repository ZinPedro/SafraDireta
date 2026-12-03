-- Executar com psql -v ON_ERROR_STOP=1 em uma base de desenvolvimento com as migrações e seed 06.
BEGIN;
SET LOCAL search_path = safradireta,pg_catalog;
DO $$
DECLARE
    comprador uuid := gen_random_uuid();
    vendedor uuid := gen_random_uuid();
    lote uuid := gen_random_uuid();
    compra uuid;
BEGIN
    INSERT INTO conta(id,tipo,email_acesso,senha_hash,telefone_recuperacao)
    SELECT x,'PF',x::text || '@teste.invalid','fixture','11999999999'
    FROM unnest(ARRAY[comprador,vendedor]) x;
    INSERT INTO habilitacao_vendedor(conta_id) VALUES(vendedor);
    INSERT INTO anuncio(id,vendedor_id,produto_id,titulo,preco_lote,estado_comercial,publicado_em)
    VALUES(lote,vendedor,(SELECT id FROM produto LIMIT 1),'Lote de teste',125.50,'ATIVO',now());
    INSERT INTO cotacao_frete(comprador_id,anuncio_id,modalidade,valor_total_frete)
    VALUES(comprador,lote,'FOB',0);
    PERFORM adicionar_ao_carrinho(comprador,lote);
    PERFORM adicionar_ao_carrinho(comprador,lote);
    SELECT id INTO STRICT compra FROM finalizar_carrinho(comprador);
    IF EXISTS(SELECT FROM carrinho_item WHERE comprador_id=comprador)
       OR (SELECT valor_total FROM pedido WHERE id=compra)<>125.50 THEN
        RAISE EXCEPTION 'Falha no checkout';
    END IF;
    BEGIN
        PERFORM avaliar_pedido(compra,comprador,5);
        RAISE EXCEPTION 'Aceitou avaliação prematura' USING ERRCODE='23514';
    EXCEPTION WHEN raise_exception THEN NULL;
    END;
    PERFORM registrar_pagamento(compra,comprador,'teste-'||compra,'VISA','1234',1);
    PERFORM registrar_pagamento(compra,comprador,'teste-'||compra,'VISA','1234',1);
    BEGIN
        PERFORM confirmar_recebimento(compra,vendedor);
        RAISE EXCEPTION 'Aceitou recebimento pelo vendedor' USING ERRCODE='23514';
    EXCEPTION WHEN raise_exception THEN NULL;
    END;
    PERFORM registrar_envio(compra,vendedor);
    PERFORM confirmar_recebimento(compra,comprador,'Recebido');
    PERFORM avaliar_pedido(compra,comprador,5);
    PERFORM avaliar_pedido(compra,vendedor,4);
    BEGIN
        PERFORM avaliar_pedido(compra,comprador,4);
        RAISE EXCEPTION 'Aceitou avaliação duplicada';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    IF NOT EXISTS(SELECT FROM reputacao_conta WHERE avaliado_id=vendedor AND media=5 AND total=1)
       OR NOT EXISTS(SELECT FROM anuncio WHERE id=lote AND estado_comercial='VENDIDO') THEN
        RAISE EXCEPTION 'Falha na venda ou na reputação';
    END IF;
END $$;
ROLLBACK;

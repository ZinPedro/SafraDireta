BEGIN;
SET LOCAL search_path = safradireta, pg_catalog;

CREATE TABLE carrinho_item (
    comprador_id uuid NOT NULL REFERENCES conta(id),
    anuncio_id uuid NOT NULL REFERENCES anuncio(id),
    adicionado_em timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (comprador_id, anuncio_id)
);

CREATE SEQUENCE pedido_numero_seq;
CREATE TABLE pedido (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    codigo text NOT NULL UNIQUE DEFAULT ('PED-' || extract(year FROM now()) || '-' || nextval('safradireta.pedido_numero_seq')),
    comprador_id uuid NOT NULL REFERENCES conta(id),
    anuncio_id uuid NOT NULL,
    vendedor_id uuid NOT NULL,
    titulo_lote text NOT NULL,
    valor_lote numeric(18,2) NOT NULL CHECK (valor_lote > 0),
    valor_frete numeric(18,2) NOT NULL CHECK (valor_frete >= 0),
    frete_snapshot jsonb NOT NULL,
    valor_total numeric GENERATED ALWAYS AS (valor_lote + valor_frete) STORED,
    status text NOT NULL DEFAULT 'AGUARDANDO_PAGAMENTO' CHECK (status IN
        ('AGUARDANDO_PAGAMENTO','PAGO','EM_TRANSPORTE','CONCLUIDO','EXPIRADO','CANCELADO')),
    criado_em timestamptz NOT NULL DEFAULT now(),
    expira_em timestamptz NOT NULL DEFAULT (now() + interval '30 minutes'),
    enviado_em timestamptz,
    recebido_em timestamptz,
    observacao_entrega text,
    CHECK (comprador_id <> vendedor_id),
    FOREIGN KEY (anuncio_id, vendedor_id) REFERENCES anuncio(id, vendedor_id)
);
CREATE UNIQUE INDEX pedido_lote_ocupado ON pedido(anuncio_id)
    WHERE status NOT IN ('EXPIRADO','CANCELADO');
CREATE INDEX pedido_comprador_status ON pedido(comprador_id,status);
CREATE INDEX pedido_vendedor ON pedido(vendedor_id);
CREATE TABLE pagamento_cartao (
    pedido_id uuid PRIMARY KEY REFERENCES pedido(id),
    codigo_transacao text NOT NULL UNIQUE CHECK (btrim(codigo_transacao) <> ''),
    bandeira text NOT NULL CHECK (btrim(bandeira) <> ''),
    ultimos_quatro text NOT NULL CHECK (ultimos_quatro ~ '^[0-9]{4}$'),
    parcelas integer NOT NULL CHECK (parcelas > 0),
    pago_em timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE avaliacao_pedido (
    pedido_id uuid NOT NULL REFERENCES pedido(id),
    autor_id uuid NOT NULL REFERENCES conta(id),
    avaliado_id uuid NOT NULL REFERENCES conta(id),
    nota smallint NOT NULL CHECK (nota BETWEEN 1 AND 5),
    comentario text CHECK (length(comentario) <= 500),
    criado_em timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (pedido_id,autor_id)
);
CREATE VIEW reputacao_conta AS
    SELECT avaliado_id, round(avg(nota),1) AS media, count(*) AS total
    FROM avaliacao_pedido GROUP BY avaliado_id;

CREATE FUNCTION adicionar_ao_carrinho(comprador uuid, lote uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,safradireta,pg_temp AS $$
BEGIN
    PERFORM 1 FROM conta WHERE id=comprador FOR UPDATE;
    IF NOT EXISTS (SELECT FROM anuncio WHERE id=lote AND vendedor_id<>comprador
        AND estado_comercial='ATIVO' AND estado_moderacao='LIBERADO') THEN
        RAISE EXCEPTION 'Lote indisponível para este comprador';
    END IF;
    INSERT INTO carrinho_item VALUES (comprador,lote,now()) ON CONFLICT DO NOTHING;
END $$;

CREATE FUNCTION remover_do_carrinho(comprador uuid, lote uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,safradireta,pg_temp AS $$
BEGIN
    PERFORM 1 FROM conta WHERE id=comprador FOR UPDATE;
    DELETE FROM carrinho_item WHERE comprador_id=comprador AND anuncio_id=lote;
END $$;
CREATE FUNCTION expirar_reservas() RETURNS void LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog,safradireta,pg_temp AS $$
    WITH vencidos AS (
        UPDATE pedido SET status='EXPIRADO' WHERE status='AGUARDANDO_PAGAMENTO'
          AND expira_em<=clock_timestamp() RETURNING anuncio_id
    )
    UPDATE anuncio SET estado_comercial='ATIVO', atualizado_em=now()
    FROM vencidos WHERE id=vencidos.anuncio_id AND estado_comercial='PAUSADO';
$$;

CREATE FUNCTION finalizar_carrinho(comprador uuid) RETURNS SETOF pedido
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,safradireta,pg_temp AS $$
DECLARE
    lote anuncio;
    cotacao cotacao_frete;
    novo pedido;
    itens integer;
BEGIN
    PERFORM 1 FROM conta WHERE id=comprador FOR UPDATE;
    PERFORM expirar_reservas();
    SELECT count(*) INTO itens FROM carrinho_item WHERE comprador_id=comprador;
    IF itens=0 OR itens+(SELECT count(*) FROM pedido WHERE comprador_id=comprador
        AND status='AGUARDANDO_PAGAMENTO')>2 THEN
        RAISE EXCEPTION 'Carrinho vazio ou limite de duas reservas excedido';
    END IF;
    FOR lote IN SELECT a.* FROM anuncio a JOIN carrinho_item c ON c.anuncio_id=a.id
        WHERE c.comprador_id=comprador ORDER BY a.id FOR UPDATE OF a LOOP
        IF lote.estado_comercial<>'ATIVO' OR lote.estado_moderacao<>'LIBERADO'
            OR lote.vendedor_id=comprador THEN RAISE EXCEPTION 'Lote indisponível'; END IF;
        SELECT * INTO STRICT cotacao FROM cotacao_frete WHERE comprador_id=comprador AND anuncio_id=lote.id;
        INSERT INTO pedido(comprador_id,anuncio_id,vendedor_id,titulo_lote,valor_lote,valor_frete,frete_snapshot)
        VALUES(comprador,lote.id,lote.vendedor_id,lote.titulo,lote.preco_lote,cotacao.valor_total_frete,to_jsonb(cotacao))
        RETURNING * INTO novo;
        UPDATE anuncio SET estado_comercial='PAUSADO', atualizado_em=now() WHERE id=lote.id;
        DELETE FROM carrinho_item WHERE comprador_id=comprador AND anuncio_id=lote.id;
        RETURN NEXT novo;
    END LOOP;
END $$;

CREATE FUNCTION registrar_pagamento(compra uuid, comprador uuid, transacao text, marca text, final_cartao text, numero_parcelas integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,safradireta,pg_temp AS $$
DECLARE p pedido;
BEGIN
    SELECT * INTO STRICT p FROM pedido WHERE id=compra AND comprador_id=comprador FOR UPDATE;
    IF EXISTS (SELECT FROM pagamento_cartao WHERE pedido_id=compra AND codigo_transacao=transacao) THEN RETURN; END IF;
    IF p.status<>'AGUARDANDO_PAGAMENTO' OR p.expira_em<=clock_timestamp() THEN
        RAISE EXCEPTION 'Pedido sem reserva válida'; END IF;
    INSERT INTO pagamento_cartao(pedido_id,codigo_transacao,bandeira,ultimos_quatro,parcelas)
    VALUES(compra,transacao,marca,final_cartao,numero_parcelas);
    UPDATE anuncio SET estado_comercial='VENDIDO', vendido_em=now(), atualizado_em=now(), origem_encerramento='PEDIDO'
    WHERE id=p.anuncio_id AND estado_comercial='PAUSADO' AND estado_moderacao='LIBERADO';
    IF NOT FOUND THEN RAISE EXCEPTION 'Lote indisponível para venda'; END IF;
    UPDATE pedido SET status='PAGO' WHERE id=compra;
END $$;

CREATE FUNCTION registrar_envio(compra uuid, vendedor uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog,safradireta,pg_temp AS $$
BEGIN
    UPDATE pedido SET status='EM_TRANSPORTE', enviado_em=now() WHERE id=compra AND vendedor_id=vendedor AND status='PAGO';
    IF NOT FOUND THEN RAISE EXCEPTION 'Envio inválido'; END IF;
END $$;
CREATE FUNCTION confirmar_recebimento(compra uuid, comprador uuid, observacao text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,safradireta,pg_temp AS $$
BEGIN
    UPDATE pedido SET status='CONCLUIDO', recebido_em=now(), observacao_entrega=nullif(btrim(observacao),'')
    WHERE id=compra AND comprador_id=comprador AND status IN ('PAGO','EM_TRANSPORTE');
    IF NOT FOUND THEN RAISE EXCEPTION 'Recebimento inválido'; END IF;
END $$;
CREATE FUNCTION avaliar_pedido(compra uuid, autor uuid, estrelas integer, mensagem text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,safradireta,pg_temp AS $$
BEGIN
    INSERT INTO avaliacao_pedido(pedido_id,autor_id,avaliado_id,nota,comentario)
    SELECT id,autor,CASE WHEN comprador_id=autor THEN vendedor_id ELSE comprador_id END,estrelas,nullif(left(btrim(mensagem),500),'')
    FROM pedido WHERE id=compra AND status='CONCLUIDO' AND autor IN (comprador_id,vendedor_id);
    IF NOT FOUND THEN RAISE EXCEPTION 'Avaliação exige pedido concluído e participante'; END IF;
END $$;
GRANT SELECT ON carrinho_item,pedido,pagamento_cartao,avaliacao_pedido,reputacao_conta TO safra_app;
REVOKE ALL ON FUNCTION adicionar_ao_carrinho(uuid,uuid), remover_do_carrinho(uuid,uuid), expirar_reservas(), finalizar_carrinho(uuid),
 registrar_pagamento(uuid,uuid,text,text,text,integer), registrar_envio(uuid,uuid),
 confirmar_recebimento(uuid,uuid,text), avaliar_pedido(uuid,uuid,integer,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION adicionar_ao_carrinho(uuid,uuid), remover_do_carrinho(uuid,uuid), expirar_reservas(), finalizar_carrinho(uuid),
 registrar_pagamento(uuid,uuid,text,text,text,integer), registrar_envio(uuid,uuid),
 confirmar_recebimento(uuid,uuid,text), avaliar_pedido(uuid,uuid,integer,text) TO safra_app;
COMMIT;

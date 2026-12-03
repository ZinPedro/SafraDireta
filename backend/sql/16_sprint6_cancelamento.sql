-- Sprint 6: cancelamento de reserva pelo comprador (o front ja oferece o botao).
-- Executar UMA vez como proprietario, depois de 15_sprint6.sql.
BEGIN;
SET LOCAL search_path = safradireta, pg_catalog;

CREATE FUNCTION cancelar_pedido(compra uuid, comprador uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,safradireta,pg_temp AS $$
DECLARE lote uuid;
BEGIN
    UPDATE pedido SET status='CANCELADO'
    WHERE id=compra AND comprador_id=comprador AND status='AGUARDANDO_PAGAMENTO'
      AND expira_em>clock_timestamp()
    RETURNING anuncio_id INTO lote;
    IF NOT FOUND THEN RAISE EXCEPTION 'Cancelamento inválido'; END IF;
    UPDATE anuncio SET estado_comercial='ATIVO', atualizado_em=now()
    WHERE id=lote AND estado_comercial='PAUSADO';
END $$;

REVOKE ALL ON FUNCTION cancelar_pedido(uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION cancelar_pedido(uuid,uuid) TO safra_app;
COMMIT;

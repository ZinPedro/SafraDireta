"""Pagamento com cartao (US043) com gateway SIMULADO.

A API nunca recebe numero completo, validade ou CVV: como num gateway real com tokenizacao, chegam so
bandeira, ultimos quatro digitos e parcelas. Final 0000 simula recusa. Nao ha cobranca de verdade.
"""
from hashlib import sha256
from uuid import UUID, uuid4

from psycopg import Connection
from psycopg.errors import RaiseException, UniqueViolation

from app.errors import ErroApp, conflito, nao_encontrado
from app.services import notificacao_service, pedido_service

FINAL_RECUSADO = "0000"
_SEM_RESERVA = "Este pedido não tem uma reserva válida para pagamento."


def _autorizar(ultimos_quatro: str) -> None:
    """Ponto de troca por um gateway real."""
    if ultimos_quatro == FINAL_RECUSADO:
        raise ErroApp(402, "PAGAMENTO_RECUSADO", "Pagamento recusado pela operadora. Tente outro cartão.")


def pagar(conn: Connection, atual: dict, pedido_id: UUID, bandeira: str, ultimos_quatro: str,
          parcelas: int, id_tentativa: UUID | None) -> dict:
    eu = atual["conta_id"]
    pedido = pedido_service.obter(conn, atual, pedido_id)
    if pedido["compradorId"] != str(eu):
        raise nao_encontrado("Pedido não encontrado.")
    codigo = "TX-" + sha256(f"{pedido_id}:{id_tentativa or uuid4()}".encode()).hexdigest()[:20].upper()
    if pedido["comprovante"]:
        if pedido["comprovante"]["codigoTransacao"] == codigo:
            return pedido  # reenvio da mesma tentativa
        raise conflito("Este pedido já foi pago.")
    if pedido["status"] != "AGUARDANDO_PAGAMENTO":
        raise conflito(_SEM_RESERVA)
    _autorizar(ultimos_quatro)
    try:
        with conn.transaction():
            conn.execute("SELECT safradireta.registrar_pagamento(%s, %s, %s, %s, %s, %s)",
                         (pedido_id, eu, codigo, bandeira, ultimos_quatro, parcelas))
            conn.execute("UPDATE safradireta.anuncio SET encerrado_em = vendido_em WHERE id = %s",
                         (pedido["anuncioId"],))
            titulo = pedido["loteSnapshot"]["titulo"]
            notificacao_service.notificar(
                conn, pedido["vendedorId"], "ORDER_CREATED", f'Pagamento confirmado ({pedido["codigo"]})',
                f'O lote "{titulo}" foi pago e encerrado como vendido.', "/meus-anuncios",
                f"pedido:{pedido_id}:pago",
            )
            notificacao_service.notificar_favoritos(
                conn, UUID(pedido["anuncioId"]), UUID(pedido["vendedorId"]), "FAVORITE_CLOSED",
                "Lote favoritado foi vendido", f'O lote "{titulo}" que você favoritou foi vendido.',
            )
    except RaiseException:
        raise conflito(_SEM_RESERVA) from None
    except UniqueViolation:
        raise conflito("Este pedido já foi pago.") from None
    return pedido_service.obter(conn, atual, pedido_id)

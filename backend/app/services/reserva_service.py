"""Reserva de lote (US040): expiracao e bloqueio do vendedor. Sem dependencias de outros services."""
from psycopg import Connection

from app.errors import conflito


def expirar(conn: Connection) -> None:
    """Libera reservas vencidas. Barato e idempotente."""
    conn.execute("SELECT safradireta.expirar_reservas()")


def exigir_sem_reserva(conn: Connection, anuncio_id) -> None:
    """Impede o vendedor de mexer no lote enquanto um comprador tem a reserva."""
    if conn.execute(
        """SELECT 1 FROM safradireta.pedido WHERE anuncio_id = %s
           AND status = 'AGUARDANDO_PAGAMENTO' AND expira_em > clock_timestamp()""",
        (anuncio_id,),
    ).fetchone():
        raise conflito("Este lote está reservado aguardando pagamento. Tente após o fim da reserva.")

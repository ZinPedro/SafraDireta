"""Selo de vendedor verificado (US036).

Cada linha de selo_vendedor e um periodo de verificacao. O selo vale enquanto ha um periodo aberto
(revogado_em nulo); o indice unico parcial garante no maximo um. Revogar preenche autor e data e
preserva quem concedeu. Uma nova aprovacao abre outro periodo. Auditoria e notificacao entram na
mesma transacao do evento.
"""
from psycopg import Connection
from psycopg.errors import UniqueViolation

from app.errors import conflito, nao_encontrado
from app.services.admin_moderacao_service import _auditar
from app.services.notificacao_service import notificar


def _travar_vendedor(conn: Connection, conta_id) -> dict:
    h = conn.execute(
        """SELECT h.estado, h.banido_em FROM safradireta.habilitacao_vendedor h
           JOIN safradireta.conta c ON c.id = h.conta_id
           WHERE h.conta_id = %s AND c.tipo IN ('PF', 'PJ')
           FOR UPDATE OF h""",
        (conta_id,),
    ).fetchone()
    if h is None:
        raise nao_encontrado("Conta de produtor não encontrada.")
    return h


def conceder(conn: Connection, admin: dict, conta_id) -> dict:
    with conn.transaction():
        h = _travar_vendedor(conn, conta_id)
        if h["estado"] != "HABILITADO" or h["banido_em"] is not None:
            raise conflito("O selo só pode ser concedido a vendedor habilitado e sem banimento.")
        try:
            with conn.transaction():
                selo = conn.execute(
                    """INSERT INTO safradireta.selo_vendedor (vendedor_id, concedido_por)
                       VALUES (%s, %s) RETURNING id, concedido_em""",
                    (conta_id, admin["conta_id"]),
                ).fetchone()
        except UniqueViolation:
            raise conflito("Esta conta já possui um selo vigente.") from None
        _auditar(conn, admin, "ADMIN_SELO_CONCEDIDO", conta_id, {"seloId": str(selo["id"])})
        notificar(
            conn, conta_id, "VERIFIED_BADGE_GRANTED",
            "Parabéns! Você recebeu o selo Vendedor Verificado",
            "Sua documentação foi auditada pelo SafraDireta. Seu perfil e suas ofertas agora exibem o selo.",
            "/perfil", f"selo:{selo['id']}",
        )
    return {"seloVerificado": True, "seloVerificadoEm": selo["concedido_em"], "seloVerificadoPor": admin["nome"]}


def revogar(conn: Connection, admin: dict, conta_id) -> dict:
    with conn.transaction():
        _travar_vendedor(conn, conta_id)
        selo = conn.execute(
            """UPDATE safradireta.selo_vendedor SET revogado_por = %s, revogado_em = now()
               WHERE vendedor_id = %s AND revogado_em IS NULL RETURNING id, revogado_em""",
            (admin["conta_id"], conta_id),
        ).fetchone()
        if selo is None:
            raise conflito("Esta conta não tem selo vigente.")
        _auditar(conn, admin, "ADMIN_SELO_REVOGADO", conta_id, {"seloId": str(selo["id"])})
    return {"seloVerificado": False, "revogadoEm": selo["revogado_em"]}

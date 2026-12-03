"""Avaliacao bilateral e reputacao (US034). O banco deriva o avaliado a partir do autor."""
from uuid import UUID

from psycopg import Connection
from psycopg.errors import RaiseException, UniqueViolation

from app.errors import conflito
from app.services import notificacao_service, pedido_service

_NOME_DE = """(SELECT COALESCE(c.nome_publico, pf.nome, e.nome_fantasia, e.razao_social, 'Usuário')
               FROM safradireta.conta c
               LEFT JOIN safradireta.perfil_pf pf ON pf.conta_id = c.id
               LEFT JOIN safradireta.empresa e ON e.conta_id = c.id WHERE c.id = {})"""

_SELECT = f"""
SELECT av.pedido_id, av.autor_id, av.avaliado_id, av.nota, av.comentario, av.criado_em,
       p.anuncio_id, p.titulo_lote, p.comprador_id,
       {_NOME_DE.format('av.autor_id')} AS autor_nome, {_NOME_DE.format('av.avaliado_id')} AS avaliado_nome
FROM safradireta.avaliacao_pedido av JOIN safradireta.pedido p ON p.id = av.pedido_id
"""


def _formatar(l: dict) -> dict:
    return {
        "id": f'{l["pedido_id"]}:{l["autor_id"]}', "pedidoId": str(l["pedido_id"]),
        "anuncioId": str(l["anuncio_id"]), "anuncioTitulo": l["titulo_lote"],
        "autorId": str(l["autor_id"]), "autorNome": l["autor_nome"],
        "avaliadoId": str(l["avaliado_id"]), "avaliadoNome": l["avaliado_nome"],
        "papelAutor": "COMPRADOR" if l["autor_id"] == l["comprador_id"] else "VENDEDOR",
        "nota": l["nota"], "comentario": l["comentario"], "criadoEm": l["criado_em"],
    }


def minha(conn: Connection, atual: dict, pedido_id: UUID) -> dict | None:
    pedido_service.obter(conn, atual, pedido_id)  # 404 para quem nao participa
    l = conn.execute(f"{_SELECT} WHERE av.pedido_id = %s AND av.autor_id = %s",
                     (pedido_id, atual["conta_id"])).fetchone()
    return _formatar(l) if l else None


def avaliar(conn: Connection, atual: dict, pedido_id: UUID, nota: int, comentario: str | None) -> dict:
    pedido = pedido_service.obter(conn, atual, pedido_id)
    eu = str(atual["conta_id"])
    avaliado = pedido["vendedorId"] if pedido["compradorId"] == eu else pedido["compradorId"]
    try:
        with conn.transaction():
            conn.execute("SELECT safradireta.avaliar_pedido(%s, %s, %s::integer, %s::text)",
                         (pedido_id, atual["conta_id"], nota, comentario))
            notificacao_service.notificar(
                conn, avaliado, "REVIEW_RECEIVED", f"Nova avaliação recebida ({nota} de 5)",
                f'Você foi avaliado pela negociação de "{pedido["loteSnapshot"]["titulo"]}".',
                f"/produtor/{avaliado}" if pedido["compradorId"] == eu else "/pedidos",
                f"pedido:{pedido_id}:avaliacao:{eu}",
            )
    except RaiseException:
        raise conflito("A avaliação só é liberada depois que o pedido é concluído.") from None
    except UniqueViolation:
        raise conflito("Você já avaliou este pedido.") from None
    return minha(conn, atual, pedido_id)


def reputacao(conn: Connection, conta_id) -> tuple[dict, list[dict]]:
    """(resumo, ultimas 20 avaliacoes recebidas) para o perfil publico."""
    r = conn.execute("SELECT media, total FROM safradireta.reputacao_conta WHERE avaliado_id = %s",
                     (conta_id,)).fetchone()
    linhas = conn.execute(f"{_SELECT} WHERE av.avaliado_id = %s ORDER BY av.criado_em DESC, av.pedido_id LIMIT 20",
                          (conta_id,)).fetchall()
    resumo = {"media": float(r["media"]) if r else None, "totalAvaliacoes": r["total"] if r else 0}
    # Perfil publico: sem ids de pedido nem do autor.
    publicas = [{k: v for k, v in _formatar(l).items()
                 if k in ("anuncioTitulo", "autorNome", "papelAutor", "nota", "comentario", "criadoEm")}
                for l in linhas]
    return resumo, publicas

"""Denuncia de anuncio (US037). A denuncia nao e publica: so o denunciante ve a propria e a moderacao
ve a fila. Nomes e titulo vem das entidades relacionadas, nada e copiado para a denuncia.
"""
import secrets
from datetime import datetime, timezone

from psycopg import Connection
from psycopg.errors import UniqueViolation

from app.errors import conflito, nao_encontrado, proibido
from app.schemas.denuncia import NovaDenuncia
from app.services.auth_service import _auditar

ABERTOS = ("PENDENTE", "EM_ANALISE")


def _protocolo() -> str:
    return f"DEN-{datetime.now(timezone.utc).year}-{secrets.token_hex(4).upper()}"


def _formatar(d: dict) -> dict:
    return {"id": str(d["id"]), "protocolo": d["protocolo"], "anuncioId": str(d["anuncio_id"]),
            "categoria": d["categoria"], "status": d["status"], "criadoEm": d["criado_em"]}


def _aberta_do_usuario(conn: Connection, anuncio_id, conta_id) -> dict | None:
    return conn.execute(
        """SELECT id, protocolo, anuncio_id, categoria, status, criado_em
           FROM safradireta.denuncia_anuncio
           WHERE anuncio_id = %s AND denunciante_id = %s AND status = ANY(%s)""",
        (anuncio_id, conta_id, list(ABERTOS)),
    ).fetchone()


def criar(conn: Connection, atual: dict, anuncio_id, dados: NovaDenuncia) -> dict:
    if atual["tipo"] == "ADMIN":
        raise proibido("Contas administrativas analisam denúncias, não as registram.")
    with conn.transaction():
        # FOR SHARE: se a moderacao estiver bloqueando o anuncio agora, espera e ja ve o estado novo.
        a = conn.execute(
            """SELECT vendedor_id, estado_comercial, estado_moderacao
               FROM safradireta.anuncio WHERE id = %s FOR SHARE""",
            (anuncio_id,),
        ).fetchone()
        if a is None or a["estado_comercial"] == "RASCUNHO":
            raise nao_encontrado("Anúncio não encontrado.")
        if a["vendedor_id"] == atual["conta_id"]:
            raise proibido("Você não pode denunciar o próprio anúncio.")
        if a["estado_comercial"] != "ATIVO" or a["estado_moderacao"] != "LIBERADO":
            raise conflito("Apenas anúncios ativos podem ser denunciados.")

        aberta = _aberta_do_usuario(conn, anuncio_id, atual["conta_id"])
        if aberta:
            raise conflito(f"Você já possui uma denúncia em análise para este anúncio (Protocolo {aberta['protocolo']}).")

        for _ in range(5):  # protocolo repetido e raro; sorteia de novo
            try:
                with conn.transaction():
                    d = conn.execute(
                        """INSERT INTO safradireta.denuncia_anuncio
                               (protocolo, anuncio_id, denunciante_id, categoria, descricao)
                           VALUES (%s, %s, %s, %s, %s)
                           RETURNING id, protocolo, anuncio_id, categoria, status, criado_em""",
                        (_protocolo(), anuncio_id, atual["conta_id"], dados.categoria, dados.descricao),
                    ).fetchone()
                break
            except UniqueViolation as e:
                if e.diag.constraint_name == "denuncia_aberta_por_conta":  # duas requisicoes simultaneas
                    raise conflito("Você já possui uma denúncia em análise para este anúncio.") from None
        else:
            raise RuntimeError("Não foi possível gerar um protocolo único.")
        _auditar(conn, atual["conta_id"], atual["sessao_id"], "DENUNCIA_ANUNCIO_CRIADA", "anuncio", anuncio_id,
                 {"protocolo": d["protocolo"], "categoria": dados.categoria})
    return {**_formatar(d), "mensagem": "Denúncia enviada. Nossa equipe de moderação vai analisar."}


def ativa_do_usuario(conn: Connection, atual: dict, anuncio_id) -> dict | None:
    d = _aberta_do_usuario(conn, anuncio_id, atual["conta_id"])
    return _formatar(d) if d else None

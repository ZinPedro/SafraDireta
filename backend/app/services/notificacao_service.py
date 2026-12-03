"""Criacao de notificacoes. Todo evento que avisa alguem passa por aqui.

A notificacao e criada pela aplicacao (nao ha trigger nem envio de email/push no banco) e deve
rodar DENTRO da transacao do evento: ou o evento e o aviso sao gravados juntos, ou nenhum dos dois.
"""
import re

from psycopg import Connection

from app.errors import nao_encontrado

# Tipos validados pelo backend; no banco o campo e texto livre.
TIPOS = frozenset({
    "CHAT_MESSAGE",
    "DOCUMENT_REQUEST",
    "DOCUMENT_APPROVED",
    "DOCUMENT_REJECTED",
    "FAVORITE_CLOSED",
    "FAVORITE_PAUSED",
    "VERIFIED_BADGE_GRANTED",
    "AD_MODERATED",
    "REPORT_RESOLVED",
    "ORDER_CREATED",
    "REVIEW_RECEIVED",
})

MAX_TITULO = 120
MAX_MENSAGEM = 240
MAX_LINK = 300

# Rota interna do app: comeca com uma barra e nao carrega host, esquema nem espacos.
# Aceita ?consulta e #ancora (ex.: /anuncios/<id>#heading-documentacao).
_CAMINHO = r"[A-Za-z0-9._~!$&'()*+,;=:@%/\-]*"
_LINK_INTERNO = re.compile(rf"^/(?!/){_CAMINHO}(\?[?]?{_CAMINHO})?(#{_CAMINHO})?$")


def resumir(texto: str, limite: int) -> str:
    """Uma linha so, cortada no limite. Usado para nao expor o conteudo completo de uma mensagem."""
    limpo = " ".join((texto or "").split())
    if len(limpo) <= limite:
        return limpo
    return limpo[: limite - 1].rstrip() + "…"


def link_interno_valido(link: str) -> bool:
    return bool(link) and len(link) <= MAX_LINK and _LINK_INTERNO.match(link) is not None


def notificar(
    conn: Connection,
    conta_id,
    tipo: str,
    titulo: str,
    mensagem: str,
    link_destino: str,
    chave_evento: str | None = None,
) -> bool:
    """Cria a notificacao do destinatario. Devolve False se a chave de evento ja tinha sido usada.

    * O destinatario e escolhido pelo servidor, nunca pelo cliente.
    * `chave_evento` evita repeticao por destinatario (ex.: `mensagem:<uuid>`). Sem chave, o banco
      aceita repeticoes: eventos que podem se repetir devem trazer o id ou a versao na chave.
    * O link e so navegacao; abrir a rota nao concede acesso ao recurso de destino.
    """
    if tipo not in TIPOS:
        raise ValueError(f"Tipo de notificação desconhecido: {tipo}")
    if not link_interno_valido(link_destino):
        raise ValueError("link_destino deve ser uma rota interna.")

    linha = conn.execute(
        """INSERT INTO safradireta.notificacao
               (conta_id, tipo, titulo, mensagem, link_destino, chave_evento, criado_em)
           VALUES (%s, %s, %s, %s, %s, %s, clock_timestamp())
           ON CONFLICT ON CONSTRAINT uq_notificacao_conta_evento DO NOTHING
           RETURNING id""",
        (conta_id, tipo, resumir(titulo, MAX_TITULO), resumir(mensagem, MAX_MENSAGEM),
         link_destino, chave_evento),
    ).fetchone()
    return linha is not None


# ---- leitura pelo dono da notificacao (US-031) ----

TIPOS_NEGOCIACAO = ("CHAT_MESSAGE",)
FILTROS = ("TODAS", "NAO_LIDAS", "NEGOCIACOES", "LOTES_DOCUMENTOS")

_COLUNAS = "id, tipo, titulo, mensagem, link_destino, criado_em, lida_em"


def _formatar(l: dict) -> dict:
    return {
        "id": str(l["id"]),
        "tipo": l["tipo"],
        "titulo": l["titulo"],
        "mensagem": l["mensagem"],
        "linkDestino": l["link_destino"],
        "lida": l["lida_em"] is not None,
        "lidaEm": l["lida_em"],
        "criadoEm": l["criado_em"],
    }


def total_nao_lidas(conn: Connection, conta_id) -> int:
    return conn.execute(
        "SELECT count(*) AS n FROM safradireta.notificacao WHERE conta_id = %s AND lida_em IS NULL",
        (conta_id,),
    ).fetchone()["n"]


def listar(conn: Connection, conta_id, filtro: str, pagina: int, tamanho: int) -> dict:
    """Notificacoes da propria conta, da mais recente para a mais antiga. So le o que e do dono."""
    onde = {
        "TODAS": "",
        "NAO_LIDAS": "AND lida_em IS NULL",
        "NEGOCIACOES": "AND tipo = ANY(%(negociacao)s)",
        "LOTES_DOCUMENTOS": "AND NOT (tipo = ANY(%(negociacao)s))",
    }[filtro]
    p = {"conta": conta_id, "negociacao": list(TIPOS_NEGOCIACAO),
         "limite": tamanho, "desloc": (pagina - 1) * tamanho}
    total = conn.execute(
        f"SELECT count(*) AS n FROM safradireta.notificacao WHERE conta_id = %(conta)s {onde}", p
    ).fetchone()["n"]
    linhas = conn.execute(
        f"""SELECT {_COLUNAS} FROM safradireta.notificacao WHERE conta_id = %(conta)s {onde}
            ORDER BY criado_em DESC, id DESC LIMIT %(limite)s OFFSET %(desloc)s""",
        p,
    ).fetchall()
    return {
        "itens": [_formatar(l) for l in linhas],
        "pagina": pagina,
        "tamanho": tamanho,
        "total": total,
        "naoLidas": total_nao_lidas(conn, conta_id),
    }


def marcar_lida(conn: Connection, conta_id, notificacao_id) -> dict:
    """Marca uma notificacao como lida. Repetir nao muda a primeira data; de outra conta e 404."""
    with conn.transaction():
        linha = conn.execute(
            f"SELECT {_COLUNAS} FROM safradireta.notificacao WHERE id = %s AND conta_id = %s FOR UPDATE",
            (notificacao_id, conta_id),
        ).fetchone()
        if linha is None:
            raise nao_encontrado("Notificação não encontrada.")
        if linha["lida_em"] is None:
            linha = conn.execute(
                f"UPDATE safradireta.notificacao SET lida_em = now() WHERE id = %s RETURNING {_COLUNAS}",
                (notificacao_id,),
            ).fetchone()
    return {**_formatar(linha), "naoLidas": total_nao_lidas(conn, conta_id)}


def marcar_todas(conn: Connection, conta_id) -> dict:
    with conn.transaction():
        n = conn.execute(
            "UPDATE safradireta.notificacao SET lida_em = now() WHERE conta_id = %s AND lida_em IS NULL",
            (conta_id,),
        ).rowcount
    return {"marcadas": n, "naoLidas": 0}


# ---- avisos a quem favoritou o anuncio ----

def notificar_favoritos(conn: Connection, anuncio_id, vendedor_id, tipo: str, titulo: str, mensagem: str) -> int:
    """Avisa todos que favoritaram o anuncio (menos o dono). Devolve quantos foram avisados.

    Cada mudanca de estado e um evento novo: a chave leva um id aleatorio para que pausar de novo
    gere novo aviso, e repetir a mesma chamada na mesma transacao nao duplique.
    """
    if tipo not in TIPOS:
        raise ValueError(f"Tipo de notificação desconhecido: {tipo}")
    return conn.execute(
        """INSERT INTO safradireta.notificacao
               (conta_id, tipo, titulo, mensagem, link_destino, chave_evento, criado_em)
           SELECT f.conta_id, %(tipo)s, %(titulo)s, %(mensagem)s, '/favoritos',
                  'favorito:' || %(tipo)s || ':' || %(anuncio)s::text || ':' || gen_random_uuid()::text,
                  clock_timestamp()
           FROM safradireta.favorito_anuncio f
           WHERE f.anuncio_id = %(anuncio)s AND f.conta_id <> %(vendedor)s
           ON CONFLICT ON CONSTRAINT uq_notificacao_conta_evento DO NOTHING""",
        {"tipo": tipo, "titulo": resumir(titulo, MAX_TITULO), "mensagem": resumir(mensagem, MAX_MENSAGEM),
         "anuncio": anuncio_id, "vendedor": vendedor_id},
    ).rowcount

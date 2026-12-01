"""Troca de mensagens dentro de uma conversa (US-029).

Remetente vem da sessao, destinatario e o outro participante da conversa. A notificacao do
destinatario e criada na mesma transacao da mensagem.
"""
from psycopg import Connection

from app.errors import conflito, invalido, nao_encontrado
from app.services import conversa_service, notificacao_service
from app.services.conversa_service import _AVATAR, _NOME

MAX_TEXTO = 2000
_ENCERRADOS = ("VENDIDO", "CANCELADO")

_SELECT_MSG = f"""
SELECT m.id, m.conversa_id, m.remetente_id, m.texto, m.criado_em, m.lida_em,
       {_NOME.format(p='')} AS remetente_nome, {_AVATAR.format(p='')} AS remetente_avatar
FROM safradireta.mensagem m
JOIN safradireta.conta c ON c.id = m.remetente_id
LEFT JOIN safradireta.perfil_pf pf ON pf.conta_id = c.id
LEFT JOIN safradireta.empresa e ON e.conta_id = c.id
"""


def validar_texto(texto) -> str:
    limpo = (texto or "").strip()
    if not limpo:
        raise invalido("Escreva uma mensagem.", {"texto": "Escreva uma mensagem."})
    if len(limpo) > MAX_TEXTO:
        msg = f"A mensagem pode ter no máximo {MAX_TEXTO} caracteres."
        raise invalido(msg, {"texto": msg})
    return limpo


def _formatar(l: dict) -> dict:
    return {
        "id": str(l["id"]),
        "conversaId": str(l["conversa_id"]),
        "remetenteId": str(l["remetente_id"]),
        "remetenteNome": l["remetente_nome"],
        "remetenteAvatarUrl": l["remetente_avatar"],
        "texto": l["texto"],
        "anexos": [],
        "criadoEm": l["criado_em"],
        "lida": l["lida_em"] is not None,
        "lidaEm": l["lida_em"],
    }


def _por_id(conn: Connection, mensagem_id) -> dict:
    return _formatar(conn.execute(f"{_SELECT_MSG} WHERE m.id = %s", (mensagem_id,)).fetchone())


def _participante(conn: Connection, conversa_id, eu, bloquear=False) -> dict:
    """Conversa para um participante; quem nao participa recebe 404."""
    linha = conn.execute(
        f"""SELECT v.id, v.comprador_id, v.vendedor_id, a.titulo, a.estado_comercial
            FROM safradireta.conversa v
            JOIN safradireta.anuncio a ON a.id = v.anuncio_id
            WHERE v.id = %s AND (v.comprador_id = %s OR v.vendedor_id = %s)
            {"FOR UPDATE OF v" if bloquear else ""}""",
        (conversa_id, eu, eu),
    ).fetchone()
    if linha is None:
        raise nao_encontrado("Conversa não encontrada.")
    return linha


def _repeticao(conn: Connection, mensagem_id, conversa_id, eu, texto):
    """Reenvio com o mesmo id: devolve a mensagem gravada se for igual, 409 se for outra coisa."""
    if mensagem_id is None:
        return None
    atual = conn.execute(
        "SELECT conversa_id, remetente_id, texto FROM safradireta.mensagem WHERE id = %s",
        (mensagem_id,),
    ).fetchone()
    if atual is None:
        return None
    if (str(atual["conversa_id"]), str(atual["remetente_id"]), atual["texto"]) != (str(conversa_id), str(eu), texto):
        raise conflito("Este id de mensagem já foi usado com outro conteúdo.", {"id": "Id já utilizado."})
    return _por_id(conn, mensagem_id)


def _nome_remetente(conn: Connection, conta_id) -> str:
    linha = conn.execute(
        f"""SELECT {_NOME.format(p='')} AS nome
            FROM safradireta.conta c
            LEFT JOIN safradireta.perfil_pf pf ON pf.conta_id = c.id
            LEFT JOIN safradireta.empresa e ON e.conta_id = c.id
            WHERE c.id = %s""",
        (conta_id,),
    ).fetchone()
    return linha["nome"]


def enviar(conn: Connection, atual: dict, conversa_id, texto, mensagem_id=None) -> tuple[dict, bool]:
    """Grava a mensagem e avisa o outro participante. Devolve (mensagem, criada)."""
    texto = validar_texto(texto)
    eu = atual["conta_id"]

    with conn.transaction():
        conversa = _participante(conn, conversa_id, eu, bloquear=True)

        existente = _repeticao(conn, mensagem_id, conversa_id, eu, texto)
        if existente is not None:
            return existente, False

        if conversa["estado_comercial"] in _ENCERRADOS:
            raise conflito("Este anúncio foi encerrado; não é possível enviar novas mensagens.")

        nova = conn.execute(
            """INSERT INTO safradireta.mensagem (id, conversa_id, remetente_id, texto, criado_em)
               VALUES (COALESCE(%s::uuid, gen_random_uuid()), %s, %s, %s, clock_timestamp())
               ON CONFLICT (id) DO NOTHING
               RETURNING id, criado_em""",
            (mensagem_id, conversa_id, eu, texto),
        ).fetchone()
        if nova is None:
            # Corrida com outro envio do mesmo id: reavalia como repeticao.
            repetida = _repeticao(conn, mensagem_id, conversa_id, eu, texto)
            return repetida, False

        conn.execute(
            "UPDATE safradireta.conversa SET atualizado_em = %s WHERE id = %s",
            (nova["criado_em"], conversa_id),
        )

        destinatario = (
            conversa["vendedor_id"] if conversa["comprador_id"] == eu else conversa["comprador_id"]
        )
        notificacao_service.notificar(
            conn,
            destinatario,
            "CHAT_MESSAGE",
            f"Nova mensagem de {_nome_remetente(conn, eu)}",
            f'{conversa["titulo"]}: "{notificacao_service.resumir(texto, 80)}"',
            f"/negociacoes/{conversa_id}",
            f"mensagem:{nova['id']}",
        )
        return _por_id(conn, nova["id"]), True


def listar(conn: Connection, atual: dict, conversa_id, limite=50, antes=None, depois=None) -> dict:
    """Mensagens em ordem cronologica, com cursor: `antes` (historico) ou `depois` (novas)."""
    eu = atual["conta_id"]
    _participante(conn, conversa_id, eu)
    if antes is not None and depois is not None:
        raise invalido("Use apenas um cursor por vez.", {"antes": "Informe antes ou depois, não os dois."})

    cursor = antes or depois
    if cursor is not None:
        ref = conn.execute(
            "SELECT criado_em, id FROM safradireta.mensagem WHERE id = %s AND conversa_id = %s",
            (cursor, conversa_id),
        ).fetchone()
        if ref is None:
            raise nao_encontrado("Mensagem de referência não encontrada.")

    parametros = {"conversa": conversa_id, "limite": limite + 1}
    if antes is not None or cursor is None:
        filtro = "AND (m.criado_em, m.id) < (%(t)s, %(i)s)" if antes is not None else ""
        if antes is not None:
            parametros.update(t=ref["criado_em"], i=ref["id"])
        linhas = conn.execute(
            f"""{_SELECT_MSG} WHERE m.conversa_id = %(conversa)s {filtro}
                ORDER BY m.criado_em DESC, m.id DESC LIMIT %(limite)s""",
            parametros,
        ).fetchall()
        mais = len(linhas) > limite
        linhas = list(reversed(linhas[:limite]))
        return {
            "itens": [_formatar(l) for l in linhas],
            "temMaisAntigas": mais,
            "temMaisRecentes": antes is not None,
        }

    parametros.update(t=ref["criado_em"], i=ref["id"])
    linhas = conn.execute(
        f"""{_SELECT_MSG} WHERE m.conversa_id = %(conversa)s
            AND (m.criado_em, m.id) > (%(t)s, %(i)s)
            ORDER BY m.criado_em, m.id LIMIT %(limite)s""",
        parametros,
    ).fetchall()
    mais = len(linhas) > limite
    return {
        "itens": [_formatar(l) for l in linhas[:limite]],
        "temMaisAntigas": True,
        "temMaisRecentes": mais,
    }


def marcar_lidas(conn: Connection, atual: dict, conversa_id) -> dict:
    """Marca como lidas so as mensagens recebidas; a primeira data de leitura e preservada."""
    eu = atual["conta_id"]
    _participante(conn, conversa_id, eu)
    with conn.transaction():
        n = conn.execute(
            """UPDATE safradireta.mensagem SET lida_em = now()
               WHERE conversa_id = %s AND remetente_id <> %s AND lida_em IS NULL""",
            (conversa_id, eu),
        ).rowcount
    return {"marcadas": n}


def iniciar_e_enviar(conn: Connection, atual: dict, anuncio_id, texto, mensagem_id=None):
    """Abre a conversa (ou reaproveita) e envia a primeira mensagem, tudo ou nada."""
    texto = validar_texto(texto)
    with conn.transaction():
        conversa, criada = conversa_service.iniciar(conn, atual, anuncio_id)
        mensagem, _ = enviar(conn, atual, conversa["id"], texto, mensagem_id)
    return conversa_service.obter(conn, conversa["id"], atual["conta_id"]), mensagem, criada

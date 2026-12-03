"""Troca de mensagens dentro de uma conversa (US-029).

Remetente vem da sessao, destinatario e o outro participante da conversa. A notificacao do
destinatario e criada na mesma transacao da mensagem.
"""
from psycopg import Connection

from app.errors import conflito, invalido, nao_encontrado
from app.services import anexo_service, conversa_service, notificacao_service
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


def validar_texto(texto, permite_vazio=False) -> str:
    limpo = (texto or "").strip()
    if not limpo and permite_vazio:
        return ""
    if not limpo:
        raise invalido("Escreva uma mensagem.", {"texto": "Escreva uma mensagem."})
    if len(limpo) > MAX_TEXTO:
        msg = f"A mensagem pode ter no máximo {MAX_TEXTO} caracteres."
        raise invalido(msg, {"texto": msg})
    return limpo


def _formatar(l: dict, anexos=None) -> dict:
    return {
        "id": str(l["id"]),
        "conversaId": str(l["conversa_id"]),
        "remetenteId": str(l["remetente_id"]),
        "remetenteNome": l["remetente_nome"],
        "remetenteAvatarUrl": l["remetente_avatar"],
        "texto": l["texto"],
        "anexos": anexos or [],
        "criadoEm": l["criado_em"],
        "lida": l["lida_em"] is not None,
        "lidaEm": l["lida_em"],
    }


def _por_id(conn: Connection, mensagem_id) -> dict:
    linha = conn.execute(f"{_SELECT_MSG} WHERE m.id = %s", (mensagem_id,)).fetchone()
    return _formatar(linha, anexo_service.da_mensagem(conn, [mensagem_id]).get(mensagem_id))


def _formatar_lista(conn: Connection, linhas: list) -> list:
    anexos = anexo_service.da_mensagem(conn, [l["id"] for l in linhas])
    return [_formatar(l, anexos.get(l["id"])) for l in linhas]


def _participante(conn: Connection, conversa_id, eu, bloquear=False) -> dict:
    """Conversa para um participante; quem nao participa recebe 404."""
    linha = conn.execute(
        f"""SELECT v.id, v.anuncio_id, v.comprador_id, v.vendedor_id, a.titulo, a.estado_comercial
            FROM safradireta.conversa v
            JOIN safradireta.anuncio a ON a.id = v.anuncio_id
            WHERE v.id = %s AND (v.comprador_id = %s OR v.vendedor_id = %s)
            {"FOR UPDATE OF v" if bloquear else ""}""",
        (conversa_id, eu, eu),
    ).fetchone()
    if linha is None:
        raise nao_encontrado("Conversa não encontrada.")
    return linha


def _repeticao(conn: Connection, mensagem_id, conversa_id, eu, texto, checksums=()):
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
    if sorted(anexo_service.checksums_da_mensagem(conn, mensagem_id)) != sorted(checksums):
        raise conflito("Este id de mensagem já foi usado com outros anexos.", {"id": "Id já utilizado."})
    return _por_id(conn, mensagem_id)


def _resumo(texto: str, anexos: int) -> str:
    if not anexos:
        return f'"{notificacao_service.resumir(texto, 80)}"'
    extra = "enviou um anexo" if anexos == 1 else f"enviou {anexos} anexos"
    return f'"{notificacao_service.resumir(texto, 60)}" ({extra})' if texto else extra.capitalize()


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


def enviar(
    conn: Connection, atual: dict, conversa_id, texto, mensagem_id=None, arquivos=()
) -> tuple[dict, bool]:
    """Grava a mensagem (com anexos opcionais) e avisa o outro participante.

    `arquivos` e uma lista de (nome, bytes). Com anexo, o texto pode ficar vazio.
    Devolve (mensagem, criada).
    """
    arquivos = list(arquivos)
    texto = validar_texto(texto, permite_vazio=bool(arquivos))
    validos = anexo_service.validar(arquivos)
    checksums = [a["checksum"] for a in validos]
    eu = atual["conta_id"]
    caminhos = []

    try:
        return _enviar(conn, eu, conversa_id, texto, mensagem_id, validos, checksums, caminhos)
    except Exception:
        for caminho in caminhos:
            caminho.unlink(missing_ok=True)
        raise


def _comprou(conn, conversa) -> bool:
    """Quem pagou o lote segue conversando com o vendedor para combinar a entrega (US043)."""
    return conn.execute(
        """SELECT 1 FROM safradireta.pedido WHERE anuncio_id = %s AND comprador_id = %s
           AND status IN ('PAGO', 'EM_TRANSPORTE', 'CONCLUIDO')""",
        (conversa["anuncio_id"], conversa["comprador_id"]),
    ).fetchone() is not None


def _enviar(conn, eu, conversa_id, texto, mensagem_id, validos, checksums, caminhos):
    with conn.transaction():
        conversa = _participante(conn, conversa_id, eu, bloquear=True)

        existente = _repeticao(conn, mensagem_id, conversa_id, eu, texto, checksums)
        if existente is not None:
            return existente, False

        if conversa["estado_comercial"] in _ENCERRADOS and not _comprou(conn, conversa):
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
            repetida = _repeticao(conn, mensagem_id, conversa_id, eu, texto, checksums)
            return repetida, False

        caminhos.extend(anexo_service.gravar(conn, eu, nova["id"], validos))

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
            f'{conversa["titulo"]}: {_resumo(texto, len(validos))}',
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
            "itens": _formatar_lista(conn, linhas),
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
        "itens": _formatar_lista(conn, linhas[:limite]),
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


def link_anexo(conn: Connection, atual: dict, conversa_id, arquivo_id) -> dict:
    _participante(conn, conversa_id, atual["conta_id"])
    return anexo_service.gerar_link(conn, conversa_id, arquivo_id)


def iniciar_e_enviar(conn: Connection, atual: dict, anuncio_id, texto, mensagem_id=None):
    """Abre a conversa (ou reaproveita) e envia a primeira mensagem, tudo ou nada."""
    texto = validar_texto(texto)
    with conn.transaction():
        conversa, criada = conversa_service.iniciar(conn, atual, anuncio_id)
        mensagem, _ = enviar(conn, atual, conversa["id"], texto, mensagem_id)
    return conversa_service.obter(conn, conversa["id"], atual["conta_id"]), mensagem, criada

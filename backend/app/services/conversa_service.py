"""Conversas de negociacao entre comprador e vendedor de um anuncio (US-028).

O banco guarda so os participantes e o anuncio. Titulo, preco, foto e nomes sao lidos
das tabelas de origem a cada consulta: nada e copiado para a conversa.
"""
from psycopg import Connection

from app.errors import nao_encontrado, proibido
from app.services.catalogo_service import _VISIVEL, _url_midia

# Participante (comprador ou vendedor) sempre mostra so o nome publico e o avatar.
_NOME = "COALESCE(c{p}.nome_publico, pf{p}.nome, e{p}.nome_fantasia, e{p}.razao_social, 'Usuário')"
_AVATAR = "COALESCE(pf{p}.avatar_url, e{p}.logo_url)"

_SELECT = f"""
SELECT v.id, v.anuncio_id, v.comprador_id, v.vendedor_id, v.criado_em, v.atualizado_em,
       a.titulo, a.preco_lote, a.estado_comercial,
       l.municipio_publico, l.uf_publica,
       (la.anuncio_id IS NOT NULL) AS animal,
       (SELECT m.id FROM safradireta.midia_anuncio m
         WHERE m.anuncio_id = a.id AND m.capa LIMIT 1) AS capa_id,
       {_NOME.format(p='c')} AS comprador_nome, {_AVATAR.format(p='c')} AS comprador_avatar,
       {_NOME.format(p='v')} AS vendedor_nome, {_AVATAR.format(p='v')} AS vendedor_avatar,
       hv.nome_propriedade,
       ult.id AS ult_id, ult.texto AS ult_texto, ult.remetente_id AS ult_remetente,
       ult.criado_em AS ult_criado_em, ult.tem_anexo AS ult_tem_anexo,
       (SELECT count(*) FROM safradireta.mensagem n
         WHERE n.conversa_id = v.id AND n.remetente_id <> %(eu)s AND n.lida_em IS NULL) AS nao_lidas
FROM safradireta.conversa v
JOIN safradireta.anuncio a ON a.id = v.anuncio_id
LEFT JOIN safradireta.localizacao_anuncio l ON l.anuncio_id = a.id
LEFT JOIN safradireta.lote_animal la ON la.anuncio_id = a.id
JOIN safradireta.conta cc ON cc.id = v.comprador_id
LEFT JOIN safradireta.perfil_pf pfc ON pfc.conta_id = cc.id
LEFT JOIN safradireta.empresa ec ON ec.conta_id = cc.id
JOIN safradireta.conta cv ON cv.id = v.vendedor_id
LEFT JOIN safradireta.perfil_pf pfv ON pfv.conta_id = cv.id
LEFT JOIN safradireta.empresa ev ON ev.conta_id = cv.id
LEFT JOIN safradireta.habilitacao_vendedor hv ON hv.conta_id = v.vendedor_id
LEFT JOIN LATERAL (
    SELECT m.id, left(m.texto, 140) AS texto, m.remetente_id, m.criado_em,
           EXISTS (SELECT 1 FROM safradireta.mensagem_anexo x WHERE x.mensagem_id = m.id) AS tem_anexo
    FROM safradireta.mensagem m
    WHERE m.conversa_id = v.id
    ORDER BY m.criado_em DESC, m.id DESC LIMIT 1
) ult ON true
"""

# Acesso restrito: so comprador e vendedor da conversa enxergam a linha.
_PARTICIPANTE = "(v.comprador_id = %(eu)s OR v.vendedor_id = %(eu)s)"


def _formatar(l: dict, eu) -> dict:
    return {
        "id": str(l["id"]),
        "meuPapel": "COMPRADOR" if l["comprador_id"] == eu else "VENDEDOR",
        "anuncio": {
            "id": str(l["anuncio_id"]),
            "titulo": l["titulo"],
            "precoTotal": None if l["preco_lote"] is None else float(l["preco_lote"]),
            "categoria": "ANIMAL" if l["animal"] else "GRAOS",
            "cidade": l["municipio_publico"],
            "uf": l["uf_publica"],
            "estadoComercial": l["estado_comercial"],
            "imagemUrl": None if l["capa_id"] is None else _url_midia(l["capa_id"]),
        },
        "comprador": {
            "id": str(l["comprador_id"]),
            "nome": l["comprador_nome"],
            "avatarUrl": l["comprador_avatar"],
        },
        "vendedor": {
            "id": str(l["vendedor_id"]),
            "nome": l["vendedor_nome"],
            "avatarUrl": l["vendedor_avatar"],
            "nomePropriedade": l["nome_propriedade"],
        },
        "criadoEm": l["criado_em"],
        "atualizadoEm": l["atualizado_em"],
        "ultimaMensagem": None if l["ult_id"] is None else {
            "id": str(l["ult_id"]),
            "texto": l["ult_texto"],
            "remetenteId": str(l["ult_remetente"]),
            "temAnexo": l["ult_tem_anexo"],
            "criadoEm": l["ult_criado_em"],
        },
        "naoLidas": l["nao_lidas"],
    }


def obter(conn: Connection, conversa_id, conta_id) -> dict:
    """Conversa para um participante. Quem nao participa recebe 404, como se nao existisse."""
    linha = conn.execute(
        f"{_SELECT} WHERE v.id = %(id)s AND {_PARTICIPANTE}",
        {"id": conversa_id, "eu": conta_id},
    ).fetchone()
    if linha is None:
        raise nao_encontrado("Conversa não encontrada.")
    return _formatar(linha, conta_id)


def listar(conn: Connection, conta_id, pagina: int, tamanho: int) -> dict:
    """Caixa de negociacoes da conta (como comprador ou vendedor), da mais recente para a mais antiga."""
    total = conn.execute(
        "SELECT count(*) AS n FROM safradireta.conversa v WHERE " + _PARTICIPANTE,
        {"eu": conta_id},
    ).fetchone()["n"]
    linhas = conn.execute(
        f"""{_SELECT} WHERE {_PARTICIPANTE}
            ORDER BY v.atualizado_em DESC, v.id DESC LIMIT %(limite)s OFFSET %(desloc)s""",
        {"eu": conta_id, "limite": tamanho, "desloc": (pagina - 1) * tamanho},
    ).fetchall()
    return {
        "itens": [_formatar(l, conta_id) for l in linhas],
        "pagina": pagina,
        "tamanho": tamanho,
        "total": total,
    }


def da_conta_no_anuncio(conn: Connection, anuncio_id, conta_id) -> dict:
    """Conversa que a conta ja tem como comprador neste anuncio (404 se ainda nao existe)."""
    linha = conn.execute(
        f"{_SELECT} WHERE v.anuncio_id = %(anuncio)s AND v.comprador_id = %(eu)s",
        {"anuncio": anuncio_id, "eu": conta_id},
    ).fetchone()
    if linha is None:
        raise nao_encontrado("Conversa não encontrada.")
    return _formatar(linha, conta_id)


def _id_existente(conn: Connection, anuncio_id, comprador_id):
    linha = conn.execute(
        "SELECT id FROM safradireta.conversa WHERE anuncio_id = %s AND comprador_id = %s",
        (anuncio_id, comprador_id),
    ).fetchone()
    return None if linha is None else linha["id"]


def iniciar(conn: Connection, atual: dict, anuncio_id) -> tuple[dict, bool]:
    """Abre (ou reaproveita) a conversa do comprador logado sobre o anuncio.

    Comprador vem da sessao e vendedor vem do anuncio: o cliente nao escolhe nenhum dos dois.
    Devolve (conversa, criada).
    """
    if atual["tipo"] == "ADMIN":
        raise proibido("Contas administrativas não participam de negociações.")
    comprador_id = atual["conta_id"]

    with conn.transaction():
        # FOR SHARE: o anuncio nao muda de estado enquanto a conversa e criada.
        anuncio = conn.execute(
            f"""SELECT a.vendedor_id, ({_VISIVEL} AND cv.estado = 'ATIVA') AS disponivel
                FROM safradireta.anuncio a
                JOIN safradireta.conta cv ON cv.id = a.vendedor_id
                WHERE a.id = %s FOR SHARE OF a""",
            (anuncio_id,),
        ).fetchone()
        if anuncio is None:
            raise nao_encontrado("Anúncio não encontrado.")
        if anuncio["vendedor_id"] == comprador_id:
            raise proibido("Você não pode iniciar uma conversa no seu próprio anúncio.")

        # Quem ja conversa sobre o anuncio continua conversando, mesmo se ele sair do ar.
        existente = _id_existente(conn, anuncio_id, comprador_id)
        criada = False
        if existente is None:
            if not anuncio["disponivel"]:
                raise nao_encontrado("Anúncio não encontrado.")
            # A unicidade (anuncio, comprador) decide a corrida entre duas requisicoes.
            nova = conn.execute(
                """INSERT INTO safradireta.conversa (anuncio_id, comprador_id, vendedor_id)
                   VALUES (%s, %s, %s)
                   ON CONFLICT ON CONSTRAINT uq_conversa_anuncio_comprador DO NOTHING
                   RETURNING id""",
                (anuncio_id, comprador_id, anuncio["vendedor_id"]),
            ).fetchone()
            if nova is None:
                existente = _id_existente(conn, anuncio_id, comprador_id)
            else:
                existente, criada = nova["id"], True

    return obter(conn, existente, comprador_id), criada

"""Moderacao de anuncios denunciados (US038).

A fila vem da propria denuncia (indice por status e data). A decisao e por anuncio e conclui TODAS as
denuncias abertas dele de uma vez, como o painel do front. Ordem de bloqueio fixa (conta do admin,
anuncio, denuncias por id) para duas decisoes simultaneas nao darem deadlock. Estado, auditoria e
notificacoes entram na mesma transacao: se algo falhar, nada fica gravado.
"""
from psycopg import Connection
from psycopg.types.json import Jsonb

from app.errors import conflito, nao_encontrado, proibido
from app.services.conversa_service import _NOME
from app.services.notificacao_service import notificar, resumir

ABERTOS = ["PENDENTE", "EM_ANALISE"]
FILTROS = {"ABERTAS": ABERTOS, "PROCEDENTES": ["PROCEDENTE"], "IMPROCEDENTES": ["IMPROCEDENTE"], "TODAS": None}

_SELECT = f"""
SELECT d.id, d.protocolo, d.anuncio_id, a.titulo, a.vendedor_id, a.estado_comercial, a.estado_moderacao,
       {_NOME.format(p='v')} AS vendedor_nome, h.nome_propriedade,
       d.denunciante_id, {_NOME.format(p='r')} AS denunciante_nome,
       d.categoria, d.descricao, d.status, d.criado_em, d.analisado_em,
       {_NOME.format(p='x')} AS analisado_por, d.decisao_moderacao
FROM safradireta.denuncia_anuncio d
JOIN safradireta.anuncio a ON a.id = d.anuncio_id
LEFT JOIN safradireta.habilitacao_vendedor h ON h.conta_id = a.vendedor_id
LEFT JOIN safradireta.conta cv ON cv.id = a.vendedor_id
LEFT JOIN safradireta.perfil_pf pfv ON pfv.conta_id = cv.id
LEFT JOIN safradireta.empresa ev ON ev.conta_id = cv.id
LEFT JOIN safradireta.conta cr ON cr.id = d.denunciante_id
LEFT JOIN safradireta.perfil_pf pfr ON pfr.conta_id = cr.id
LEFT JOIN safradireta.empresa er ON er.conta_id = cr.id
LEFT JOIN safradireta.conta cx ON cx.id = d.analisado_por
LEFT JOIN safradireta.perfil_pf pfx ON pfx.conta_id = cx.id
LEFT JOIN safradireta.empresa ex ON ex.conta_id = cx.id
"""


def _formatar(d: dict) -> dict:
    return {
        "id": str(d["id"]), "protocolo": d["protocolo"], "anuncioId": str(d["anuncio_id"]),
        "anuncioTitulo": d["titulo"], "vendedorId": str(d["vendedor_id"]), "vendedorNome": d["vendedor_nome"],
        "farmName": d["nome_propriedade"], "denuncianteId": str(d["denunciante_id"]),
        "denuncianteNome": d["denunciante_nome"], "categoria": d["categoria"], "descricao": d["descricao"],
        "status": d["status"], "criadoEm": d["criado_em"], "analisadoEm": d["analisado_em"],
        "analisadoPor": d["analisado_por"] if d["analisado_em"] or d["status"] == "EM_ANALISE" else None,
        "decisaoModeracao": d["decisao_moderacao"],
        "anuncioEstadoComercial": d["estado_comercial"], "anuncioEstadoModeracao": d["estado_moderacao"],
    }


def listar(conn: Connection, filtro: str, pagina: int, tamanho: int) -> dict:
    status = FILTROS[filtro]
    onde = "WHERE d.status = ANY(%s)" if status else ""
    params = [status] if status else []
    # Fila aberta: a mais antiga primeiro. Historico: o mais recente primeiro.
    ordem = "d.criado_em ASC, d.id ASC" if filtro == "ABERTAS" else "d.criado_em DESC, d.id DESC"
    total = conn.execute(f"SELECT count(*) AS n FROM safradireta.denuncia_anuncio d {onde}", params).fetchone()["n"]
    abertas = conn.execute("SELECT count(*) AS n FROM safradireta.denuncia_anuncio WHERE status = ANY(%s)",
                           (ABERTOS,)).fetchone()["n"]
    linhas = conn.execute(f"{_SELECT} {onde} ORDER BY {ordem} LIMIT %s OFFSET %s",
                          [*params, tamanho, (pagina - 1) * tamanho]).fetchall()
    return {"itens": [_formatar(l) for l in linhas], "pagina": pagina, "tamanho": tamanho,
            "total": total, "totalAbertas": abertas}


def detalhe(conn: Connection, denuncia_id) -> dict:
    d = conn.execute(f"{_SELECT} WHERE d.id = %s", (denuncia_id,)).fetchone()
    if d is None:
        raise nao_encontrado("Denúncia não encontrada.")
    return _formatar(d)


def _auditar(conn: Connection, admin: dict, acao: str, anuncio_id, resumo: dict) -> None:
    conn.execute(
        """INSERT INTO safradireta.evento_auditoria
               (conta_ator_id, sessao_id, origem, acao, entidade, entidade_id, resumo)
           VALUES (%s, %s, 'API', %s, 'anuncio', %s, %s)""",
        (admin["conta_id"], admin["sessao_id"], acao, anuncio_id, Jsonb(resumo)),
    )


def _travar(conn: Connection, admin: dict, anuncio_id) -> tuple[dict, list[dict]]:
    """Confere o admin e bloqueia anuncio e denuncias abertas, sempre nesta ordem."""
    conta = conn.execute("SELECT tipo, estado FROM safradireta.conta WHERE id = %s FOR SHARE",
                         (admin["conta_id"],)).fetchone()
    if conta is None or conta["tipo"] != "ADMIN" or conta["estado"] != "ATIVA":
        raise proibido("Acesso negado. Requer privilégios de administrador.")
    anuncio = conn.execute(
        """SELECT id, titulo, vendedor_id, estado_comercial, estado_moderacao
           FROM safradireta.anuncio WHERE id = %s FOR UPDATE""", (anuncio_id,)).fetchone()
    if anuncio is None:
        raise nao_encontrado("Anúncio não encontrado.")
    abertas = conn.execute(
        """SELECT id, protocolo, denunciante_id, status FROM safradireta.denuncia_anuncio
           WHERE anuncio_id = %s AND status = ANY(%s) ORDER BY id FOR UPDATE""",
        (anuncio_id, ABERTOS)).fetchall()
    if not abertas:
        raise conflito("Este anúncio não tem denúncias abertas.")
    return anuncio, abertas


def colocar_em_analise(conn: Connection, admin: dict, anuncio_id) -> dict:
    with conn.transaction():
        _, abertas = _travar(conn, admin, anuncio_id)
        ids = [d["id"] for d in abertas if d["status"] == "PENDENTE"]
        if ids:
            conn.execute(
                """UPDATE safradireta.denuncia_anuncio SET status = 'EM_ANALISE', analisado_por = %s
                   WHERE id = ANY(%s) AND status = 'PENDENTE'""", (admin["conta_id"], ids))
            _auditar(conn, admin, "ADMIN_DENUNCIAS_EM_ANALISE", anuncio_id, {"denuncias": len(ids)})
    return {"anuncioId": str(anuncio_id), "emAnalise": len(ids), "abertas": len(abertas)}


def decidir(conn: Connection, admin: dict, anuncio_id, acao: str, motivo: str) -> dict:
    procedente = acao != "DESCARTAR"
    with conn.transaction():
        anuncio, abertas = _travar(conn, admin, anuncio_id)

        if acao == "PAUSAR":
            if anuncio["estado_comercial"] == "ATIVO":
                conn.execute("""UPDATE safradireta.anuncio SET estado_comercial = 'PAUSADO', versao = versao + 1,
                                atualizado_em = now() WHERE id = %s AND estado_comercial = 'ATIVO'""", (anuncio_id,))
            elif anuncio["estado_comercial"] != "PAUSADO":
                raise conflito("Só é possível pausar um anúncio ativo.")
        elif acao == "BLOQUEAR" and anuncio["estado_moderacao"] != "BLOQUEADO":
            # Bloqueio de moderacao: preserva o estado comercial e o historico do anuncio.
            conn.execute("""UPDATE safradireta.anuncio SET estado_moderacao = 'BLOQUEADO', versao = versao + 1,
                            atualizado_em = now() WHERE id = %s AND estado_moderacao = 'LIBERADO'""", (anuncio_id,))

        status = "PROCEDENTE" if procedente else "IMPROCEDENTE"
        ids = [d["id"] for d in abertas]
        # Exige status aberto e afeta exatamente as linhas travadas; qualquer diferenca desfaz tudo.
        concluidas = conn.execute(
            """UPDATE safradireta.denuncia_anuncio
               SET status = %s, analisado_por = %s, analisado_em = now(), decisao_moderacao = %s
               WHERE id = ANY(%s) AND status = ANY(%s)""",
            (status, admin["conta_id"], motivo, ids, ABERTOS)).rowcount
        if concluidas != len(ids):
            raise conflito("As denúncias foram alteradas por outra decisão. Recarregue a fila.")

        _auditar(conn, admin, "ADMIN_DENUNCIA_DECIDIDA", anuncio_id, {
            "acao": acao, "status": status, "protocolos": [d["protocolo"] for d in abertas],
            "motivo": resumir(motivo, 200)})

        if procedente:  # improcedente mantem o anuncio e nao notifica ninguem (como no painel)
            verbo = "bloqueado definitivamente" if acao == "BLOQUEAR" else "pausado para correção"
            notificar(conn, anuncio["vendedor_id"], "AD_MODERATED",
                      "Anúncio bloqueado pela moderação" if acao == "BLOQUEAR" else "Anúncio pausado para correção",
                      f'O lote "{anuncio["titulo"]}" foi {verbo} pela moderação. Motivo: {motivo}',
                      f"/anuncios/{anuncio_id}", f"moderacao:{abertas[0]['id']}")
            for d in abertas:
                notificar(conn, d["denunciante_id"], "REPORT_RESOLVED",
                          "Sua denúncia foi analisada pela Governança",
                          f'O protocolo {d["protocolo"]} referente ao lote "{anuncio["titulo"]}" foi julgado '
                          "procedente e as providências cabíveis foram aplicadas.",
                          "/notificacoes", f"denuncia:{d['id']}")

        final = conn.execute("SELECT estado_comercial, estado_moderacao FROM safradireta.anuncio WHERE id = %s",
                             (anuncio_id,)).fetchone()
    return {"anuncioId": str(anuncio_id), "acao": acao, "decisao": status,
            "denuncias": [{"id": str(d["id"]), "protocolo": d["protocolo"], "status": status} for d in abertas],
            "anuncioEstadoComercial": final["estado_comercial"], "anuncioEstadoModeracao": final["estado_moderacao"]}

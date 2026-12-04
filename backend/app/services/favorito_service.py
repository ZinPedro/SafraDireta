"""Favoritos por conta, incluindo o histórico de anúncios indisponíveis."""
from psycopg import Connection

from app.errors import nao_encontrado
from app.services.catalogo_service import _VISIVEL, _url_midia


def adicionar(conn: Connection, conta_id, anuncio_id) -> None:
    with conn.transaction():
        anuncio = conn.execute(
            f"SELECT ({_VISIVEL}) AS disponivel FROM safradireta.anuncio a WHERE a.id = %s FOR SHARE",
            (anuncio_id,),
        ).fetchone()
        if anuncio is None:
            raise nao_encontrado("Anúncio não encontrado.")
        if not anuncio["disponivel"] and not conn.execute(
            "SELECT 1 FROM safradireta.favorito_anuncio WHERE conta_id = %s AND anuncio_id = %s",
            (conta_id, anuncio_id),
        ).fetchone():
            raise nao_encontrado("Anúncio não encontrado.")
        if anuncio["disponivel"]:
            conn.execute(
                """INSERT INTO safradireta.favorito_anuncio (conta_id, anuncio_id)
                   VALUES (%s, %s) ON CONFLICT (conta_id, anuncio_id) DO NOTHING""",
                (conta_id, anuncio_id),
            )


def remover(conn: Connection, conta_id, anuncio_id) -> None:
    conn.execute(
        "DELETE FROM safradireta.favorito_anuncio WHERE conta_id = %s AND anuncio_id = %s",
        (conta_id, anuncio_id),
    )


def listar(conn: Connection, conta_id, pagina: int, tamanho: int) -> dict:
    total = conn.execute(
        "SELECT count(*) AS n FROM safradireta.favorito_anuncio WHERE conta_id = %s", (conta_id,),
    ).fetchone()["n"]
    linhas = conn.execute(
        f"""SELECT a.id, a.titulo, a.descricao, a.estado_comercial, a.preco_lote,
                   a.criado_em, a.vendedor_id, f.criado_em AS favorito_criado_em,
                   ({_VISIVEL}) AS disponivel, l.municipio_publico, l.uf_publica, l.regiao_publica,
                   la.anuncio_id IS NOT NULL AS animal, la.especie, la.raca,
                   la.raca_personalizada, la.finalidade, la.idade_media_meses,
                   la.quantidade_animais, la.peso_medio_kg,
                   lg.cultura, lg.subtipo, lg.subtipo_personalizado, lg.safra,
                   lg.embalagem, lg.umidade_percentual, lg.quantidade AS sacas,
                   COALESCE(pf.nome, e.nome_fantasia, e.razao_social, vc.nome_publico) AS vendedor_nome,
                   COALESCE(pf.avatar_url, e.logo_url) AS vendedor_avatar,
                   hv.nome_propriedade,
                   CASE WHEN {_VISIVEL} THEN m.id END AS capa_id
            FROM safradireta.favorito_anuncio f
            JOIN safradireta.anuncio a ON a.id = f.anuncio_id
            LEFT JOIN safradireta.localizacao_anuncio l ON l.anuncio_id = a.id
            LEFT JOIN safradireta.lote_animal la ON la.anuncio_id = a.id
            LEFT JOIN safradireta.lote_agricola lg ON lg.anuncio_id = a.id
            LEFT JOIN safradireta.midia_anuncio m ON m.anuncio_id = a.id AND m.capa
            JOIN safradireta.conta vc ON vc.id = a.vendedor_id
            LEFT JOIN safradireta.perfil_pf pf ON pf.conta_id = vc.id
            LEFT JOIN safradireta.empresa e ON e.conta_id = vc.id
            LEFT JOIN safradireta.habilitacao_vendedor hv ON hv.conta_id = vc.id
            WHERE f.conta_id = %s
            ORDER BY f.criado_em DESC, f.anuncio_id
            LIMIT %s OFFSET %s""",
        (conta_id, tamanho, (pagina - 1) * tamanho),
    ).fetchall()

    itens = [{
        "id": r["id"], "titulo": r["titulo"], "estadoComercial": r["estado_comercial"],
        "disponivel": r["disponivel"], "adicionadoEm": r["favorito_criado_em"],
        "criadoEm": r["criado_em"], "descricao": r["descricao"],
        "vendedorId": str(r["vendedor_id"]),
        "vendedor": {"id": str(r["vendedor_id"]), "nome": r["vendedor_nome"],
                      "avatarUrl": r["vendedor_avatar"], "nomePropriedade": r["nome_propriedade"]},
        "precoTotal": r["preco_lote"], "categoria": "ANIMAL" if r["animal"] else "GRAOS",
        "cultura": r["cultura"], "cidade": r["municipio_publico"], "municipio": r["municipio_publico"],
        "especie": r["especie"], "raca": r["raca"], "racaPersonalizada": r["raca_personalizada"],
        "finalidade": r["finalidade"], "idadeMeses": r["idade_media_meses"],
        "quantidadeCabecas": r["quantidade_animais"],
        "pesoMedioKg": float(r["peso_medio_kg"]) if r["peso_medio_kg"] is not None else None,
        "subtipo": r["subtipo"], "subtipoPersonalizado": r["subtipo_personalizado"],
        "safra": r["safra"], "embalagem": r["embalagem"],
        "umidadePercentual": float(r["umidade_percentual"]) if r["umidade_percentual"] is not None else None,
        "quantidadeSacas": int(r["sacas"]) if r["sacas"] is not None else None,
        "uf": r["uf_publica"], "regiaoAproximada": r["regiao_publica"],
        "capa": {"id": r["capa_id"], "url": _url_midia(r["capa_id"])} if r["capa_id"] else None,
    } for r in linhas]
    return {"itens": itens, "pagina": pagina, "tamanho": tamanho, "total": total}

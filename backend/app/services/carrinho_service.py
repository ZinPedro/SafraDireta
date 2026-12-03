"""Carrinho de lotes inteiros (US039). A escrita passa pelas funcoes da migration 15."""
from uuid import UUID

from psycopg import Connection
from psycopg.errors import RaiseException

from app.errors import conflito, nao_encontrado, proibido
from app.services import frete_service
from app.services.anuncio_service import obter_anuncio
from app.services.conversa_service import _NOME


def _exigir_participante(atual: dict) -> None:
    if atual["tipo"] == "ADMIN":
        raise proibido("Contas administrativas não compram.")


def _numero_br(v) -> str:
    return f"{v:,}".replace(",", "X").replace(".", ",").replace("X", ".")


def resumo_lote(conn: Connection, anuncio_id) -> dict:
    """Dados do lote no formato do `snapshot` do carrinho do front."""
    a = obter_anuncio(conn, anuncio_id)
    v = conn.execute(
        f"""SELECT {_NOME.format(p='')} AS nome, h.nome_propriedade
            FROM safradireta.conta c
            LEFT JOIN safradireta.perfil_pf pf ON pf.conta_id = c.id
            LEFT JOIN safradireta.empresa e ON e.conta_id = c.id
            LEFT JOIN safradireta.habilitacao_vendedor h ON h.conta_id = c.id
            WHERE c.id = %s""",
        (a["vendedorId"],),
    ).fetchone()
    if a.get("categoria") == "ANIMAL":
        quantidade = f'{a["quantidadeCabecas"]} cabeças · {_numero_br(a["pesoMedioKg"])} kg/cab'
    else:
        quantidade = f'{_numero_br(a.get("quantidadeSacas", 0))} sacas ({_numero_br(a.get("pesoTotalToneladas", 0))} ton)'
    capa = next((m for m in a["midias"] if m["capa"]), None)
    return {
        "titulo": a["titulo"], "categoria": a.get("categoria"), "precoTotal": a["precoTotal"],
        "cidade": a["cidade"], "uf": a["uf"], "farmName": v["nome_propriedade"] or v["nome"],
        "vendedorId": a["vendedorId"], "vendedorNome": v["nome"],
        "fotoCapa": f'/api/midias/{capa["id"]}' if capa else None, "resumoQuantidade": quantidade,
    }


def listar(conn: Connection, atual: dict) -> dict:
    _exigir_participante(atual)
    linhas = conn.execute(
        """SELECT c.anuncio_id, c.adicionado_em,
                  (a.estado_comercial = 'ATIVO' AND a.estado_moderacao = 'LIBERADO') AS disponivel
           FROM safradireta.carrinho_item c JOIN safradireta.anuncio a ON a.id = c.anuncio_id
           WHERE c.comprador_id = %s ORDER BY c.adicionado_em DESC, c.anuncio_id""",
        (atual["conta_id"],),
    ).fetchall()
    itens = []
    for l in linhas:
        cotacao = frete_service.ultima(conn, atual, l["anuncio_id"])
        frete = {"modalidade": "FOB", "destinoCidade": "", "destinoUf": "", "valorTotalFrete": 0, "quote": None}
        if cotacao:
            frete = {k: cotacao[k] for k in frete}
        itens.append({
            "anuncioId": str(l["anuncio_id"]), "adicionadoEm": l["adicionado_em"],
            "disponivel": l["disponivel"], "snapshot": resumo_lote(conn, l["anuncio_id"]), "frete": frete,
        })
    return {"itens": itens, "total": len(itens)}


def adicionar(conn: Connection, atual: dict, anuncio_id: UUID) -> tuple[dict, bool]:
    """Devolve (carrinho, novo). Repetir nao duplica."""
    _exigir_participante(atual)
    a = conn.execute("SELECT vendedor_id FROM safradireta.anuncio WHERE id = %s", (anuncio_id,)).fetchone()
    if a is None:
        raise nao_encontrado("Anúncio não encontrado.")
    if a["vendedor_id"] == atual["conta_id"]:
        raise proibido("Você não pode comprar o próprio anúncio.")
    ja_estava = conn.execute(
        "SELECT 1 FROM safradireta.carrinho_item WHERE comprador_id = %s AND anuncio_id = %s",
        (atual["conta_id"], anuncio_id),
    ).fetchone()
    try:
        with conn.transaction():
            conn.execute("SELECT safradireta.adicionar_ao_carrinho(%s, %s)", (atual["conta_id"], anuncio_id))
    except RaiseException:
        raise conflito("Este lote não está mais disponível.") from None
    return listar(conn, atual), ja_estava is None


def remover(conn: Connection, atual: dict, anuncio_id: UUID) -> dict:
    _exigir_participante(atual)
    with conn.transaction():
        conn.execute("SELECT safradireta.remover_do_carrinho(%s, %s)", (atual["conta_id"], anuncio_id))
    return listar(conn, atual)

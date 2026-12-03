"""Pedidos (US040): um por lote, reserva de 30 minutos, no maximo 2 aguardando pagamento.

As transicoes sao feitas pelas funcoes das migrations 15 e 16; o safra_app so le a tabela pedido.
"""
from decimal import Decimal
from uuid import UUID

from psycopg import Connection
from psycopg.errors import RaiseException

from app.errors import conflito, nao_encontrado, proibido
from app.services import carrinho_service, frete_service, notificacao_service
from app.services.reserva_service import expirar

LIMITE_PENDENTES = 2


_SELECT = """
SELECT p.*, COALESCE(c.nome_publico, pf.nome, e.nome_fantasia, e.razao_social, 'Usuário') AS comprador_nome,
       pg.codigo_transacao, pg.bandeira, pg.ultimos_quatro, pg.parcelas, pg.pago_em
FROM safradireta.pedido p
JOIN safradireta.conta c ON c.id = p.comprador_id
LEFT JOIN safradireta.perfil_pf pf ON pf.conta_id = c.id
LEFT JOIN safradireta.empresa e ON e.conta_id = c.id
LEFT JOIN safradireta.pagamento_cartao pg ON pg.pedido_id = p.id
"""


def _formatar(conn: Connection, l: dict) -> dict:
    lote = carrinho_service.resumo_lote(conn, l["anuncio_id"])
    f = l["frete_snapshot"]
    total = l["valor_total"]
    comprovante = None
    if l["codigo_transacao"]:
        comprovante = {
            "codigoTransacao": l["codigo_transacao"], "bandeira": l["bandeira"],
            "ultimos4Digitos": l["ultimos_quatro"], "parcelas": l["parcelas"],
            "valorParcela": float((total / l["parcelas"]).quantize(Decimal("0.01"))), "pagoEm": l["pago_em"],
        }
    marcos = [l["criado_em"], l["pago_em"], l["enviado_em"], l["recebido_em"]]
    return {
        "id": str(l["id"]), "codigo": l["codigo"], "anuncioId": str(l["anuncio_id"]),
        "compradorId": str(l["comprador_id"]), "compradorNome": l["comprador_nome"],
        "vendedorId": str(l["vendedor_id"]), "vendedorNome": lote["vendedorNome"], "farmName": lote["farmName"],
        "loteSnapshot": {
            "titulo": l["titulo_lote"], "categoria": lote["categoria"], "cidade": lote["cidade"],
            "uf": lote["uf"], "fotoCapa": lote["fotoCapa"], "resumoQuantidade": lote["resumoQuantidade"],
        },
        "valorLote": float(l["valor_lote"]), "valorFrete": float(l["valor_frete"]), "valorTotal": float(total),
        "frete": {
            "modalidade": f["modalidade"], "destinoCidade": f["destino_cidade"] or "",
            "destinoUf": f["destino_uf"] or "", "valorTotalFrete": float(l["valor_frete"]),
            "quote": f["memoria_calculo"],
        },
        "status": l["status"], "comprovante": comprovante, "enviadoEm": l["enviado_em"],
        "recebidoEm": l["recebido_em"], "observacaoEntrega": l["observacao_entrega"],
        "criadoEm": l["criado_em"], "expiraEm": l["expira_em"],
        "atualizadoEm": max(m for m in marcos if m),
    }


def listar(conn: Connection, atual: dict, papel: str) -> dict:
    coluna = "vendedor_id" if papel == "vendedor" else "comprador_id"
    linhas = conn.execute(
        f"{_SELECT} WHERE p.{coluna} = %s ORDER BY p.criado_em DESC, p.id", (atual["conta_id"],)
    ).fetchall()
    return {"itens": [_formatar(conn, l) for l in linhas], "total": len(linhas)}


def obter(conn: Connection, atual: dict, pedido_id: UUID) -> dict:
    """So os participantes enxergam; para os demais o pedido nao existe."""
    l = conn.execute(
        f"{_SELECT} WHERE p.id = %s AND %s IN (p.comprador_id, p.vendedor_id)", (pedido_id, atual["conta_id"])
    ).fetchone()
    if l is None:
        raise nao_encontrado("Pedido não encontrado.")
    return _formatar(conn, l)


def finalizar(conn: Connection, atual: dict, precos_esperados: dict[UUID, Decimal] | None) -> dict:
    """Checkout atomico: qualquer falha desfaz tudo e o carrinho permanece."""
    carrinho_service._exigir_participante(atual)
    eu = atual["conta_id"]
    expirar(conn)
    with conn.transaction():
        itens = conn.execute(
            """SELECT c.anuncio_id, a.titulo, a.preco_lote,
                      (a.estado_comercial = 'ATIVO' AND a.estado_moderacao = 'LIBERADO') AS disponivel,
                      f.modalidade, f.destino_cidade, f.destino_uf
               FROM safradireta.carrinho_item c
               JOIN safradireta.anuncio a ON a.id = c.anuncio_id
               LEFT JOIN safradireta.cotacao_frete f
                      ON f.comprador_id = c.comprador_id AND f.anuncio_id = c.anuncio_id
               WHERE c.comprador_id = %s ORDER BY c.anuncio_id""",
            (eu,),
        ).fetchall()
        if not itens:
            raise conflito("Seu carrinho está vazio.")
        pendentes = conn.execute(
            "SELECT count(*) AS n FROM safradireta.pedido WHERE comprador_id = %s AND status = 'AGUARDANDO_PAGAMENTO'",
            (eu,),
        ).fetchone()["n"]
        if pendentes + len(itens) > LIMITE_PENDENTES:
            raise conflito(f"Limite de {LIMITE_PENDENTES} pedidos aguardando pagamento. Você tem {pendentes} "
                           f"e tentou reservar mais {len(itens)}.")
        for i in itens:
            if not i["disponivel"]:
                raise conflito(f'O lote "{i["titulo"]}" não está mais disponível.')
            esperado = (precos_esperados or {}).get(i["anuncio_id"])
            if esperado is not None and esperado != i["preco_lote"]:
                raise conflito(f'O preço do lote "{i["titulo"]}" mudou. Confira o carrinho e confirme de novo.')
            # Recalcula o frete na hora; sem simulacao vale FOB (retirada), como no front.
            frete_service.cotar(conn, atual, i["anuncio_id"], i["modalidade"] or "FOB",
                                i["destino_cidade"], i["destino_uf"])
        try:
            novos = conn.execute("SELECT * FROM safradireta.finalizar_carrinho(%s)", (eu,)).fetchall()
        except RaiseException as erro:
            raise conflito(erro.diag.message_primary) from None
        for p in novos:
            notificacao_service.notificar(
                conn, p["vendedor_id"], "ORDER_CREATED", f'Novo pedido recebido ({p["codigo"]})',
                f'O lote "{p["titulo_lote"]}" foi reservado por 30 minutos aguardando pagamento.',
                "/meus-anuncios", f'pedido:{p["id"]}:criado',
            )
    return {"itens": [obter(conn, atual, p["id"]) for p in novos], "total": len(novos)}


def cancelar(conn: Connection, atual: dict, pedido_id: UUID) -> dict:
    pedido = obter(conn, atual, pedido_id)
    if pedido["compradorId"] != str(atual["conta_id"]):
        raise nao_encontrado("Pedido não encontrado.")
    try:
        with conn.transaction():
            conn.execute("SELECT safradireta.cancelar_pedido(%s, %s)", (pedido_id, atual["conta_id"]))
    except RaiseException:
        raise conflito("Só é possível cancelar um pedido aguardando pagamento.") from None
    return obter(conn, atual, pedido_id)


# ---- entrega (US042) ----

def registrar_envio(conn: Connection, atual: dict, pedido_id: UUID) -> dict:
    pedido = obter(conn, atual, pedido_id)
    if pedido["vendedorId"] != str(atual["conta_id"]):
        raise proibido("Apenas o vendedor do lote registra o envio.")
    try:
        with conn.transaction():
            conn.execute("SELECT safradireta.registrar_envio(%s, %s)", (pedido_id, atual["conta_id"]))
            notificacao_service.notificar(
                conn, pedido["compradorId"], "ORDER_CREATED", f'Lote em transporte ({pedido["codigo"]})',
                f'O lote "{pedido["loteSnapshot"]["titulo"]}" foi enviado. Confirme o recebimento quando chegar.',
                "/pedidos", f"pedido:{pedido_id}:envio",
            )
    except RaiseException:
        raise conflito("Só pedidos pagos podem ser marcados como em transporte.") from None
    return obter(conn, atual, pedido_id)


def confirmar_recebimento(conn: Connection, atual: dict, pedido_id: UUID, observacao: str | None) -> dict:
    pedido = obter(conn, atual, pedido_id)
    if pedido["compradorId"] != str(atual["conta_id"]):
        raise proibido("Apenas o comprador confirma o recebimento.")
    try:
        with conn.transaction():
            conn.execute("SELECT safradireta.confirmar_recebimento(%s, %s, %s::text)",
                         (pedido_id, atual["conta_id"], observacao))
            notificacao_service.notificar(
                conn, pedido["vendedorId"], "ORDER_CREATED", f'Recebimento confirmado ({pedido["codigo"]})',
                f'O comprador recebeu o lote "{pedido["loteSnapshot"]["titulo"]}". Pedido concluído.',
                "/meus-anuncios", f"pedido:{pedido_id}:recebimento",
            )
    except RaiseException:
        raise conflito("Só pedidos pagos ou em transporte podem ter o recebimento confirmado.") from None
    return obter(conn, atual, pedido_id)

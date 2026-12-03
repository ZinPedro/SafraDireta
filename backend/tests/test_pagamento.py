"""US043: pagamento com gateway simulado."""
from uuid import uuid4

import pytest

CARTAO = {"bandeira": "Visa", "ultimosQuatro": "1111", "parcelas": 3}


@pytest.fixture()
def compra(client, criar_vendedor, criar_anuncio, criar_pf):
    vendedor, comprador = criar_vendedor(), criar_pf()
    anuncio = criar_anuncio(vendedor, tipo="graos")
    client.post(f"/api/carrinho/{anuncio['id']}", headers=comprador["headers"])
    pedido = client.post("/api/pedidos", headers=comprador["headers"]).json()["itens"][0]
    return vendedor, comprador, anuncio, pedido


def _pagar(client, quem, pedido, **extra):
    return client.post(f"/api/pedidos/{pedido['id']}/pagamento", headers=quem["headers"], json={**CARTAO, **extra})


def test_paga_vende_o_lote_e_nao_duplica(client, compra):
    _, comprador, anuncio, pedido = compra
    tentativa = str(uuid4())
    r = _pagar(client, comprador, pedido, idTentativa=tentativa)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "PAGO" and r.json()["comprovante"]["valorParcela"] == 43333.33
    a = client.db.execute("SELECT estado_comercial, encerrado_em, origem_encerramento FROM safradireta.anuncio "
                          "WHERE id = %s", (anuncio["id"],)).fetchone()
    assert a["estado_comercial"] == "VENDIDO" and a["encerrado_em"] and a["origem_encerramento"] == "PEDIDO"
    assert _pagar(client, comprador, pedido, idTentativa=tentativa).status_code == 200
    assert _pagar(client, comprador, pedido).status_code == 409


def test_recusa_mantem_a_reserva(client, compra):
    _, comprador, _, pedido = compra
    assert _pagar(client, comprador, pedido, ultimosQuatro="0000").status_code == 402
    atual = client.get(f"/api/pedidos/{pedido['id']}", headers=comprador["headers"]).json()
    assert atual["status"] == "AGUARDANDO_PAGAMENTO" and atual["comprovante"] is None


def test_nao_aceita_dados_sensiveis_nem_outro_pagador(client, compra):
    vendedor, comprador, _, pedido = compra
    assert _pagar(client, comprador, pedido, cvv="123").status_code == 422
    assert _pagar(client, vendedor, pedido).status_code == 404


def test_comprador_segue_no_chat_depois_de_pagar(client, compra):
    vendedor, comprador, anuncio, pedido = compra
    client.db.execute(
        "INSERT INTO safradireta.conversa (anuncio_id, comprador_id, vendedor_id) VALUES (%s, %s, %s)",
        (anuncio["id"], pedido["compradorId"], pedido["vendedorId"]))
    conversa = client.db.execute("SELECT id FROM safradireta.conversa WHERE anuncio_id = %s",
                                 (anuncio["id"],)).fetchone()["id"]
    assert _pagar(client, comprador, pedido).status_code == 200
    r = client.post(f"/api/conversas/{conversa}/mensagens", headers=comprador["headers"], json={"texto": "Quando envia?"})
    assert r.status_code == 201, r.text

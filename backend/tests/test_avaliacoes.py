"""US034: avaliacao bilateral e reputacao."""
import pytest


@pytest.fixture()
def pedido(client, criar_vendedor, criar_anuncio, criar_pf):
    vendedor, comprador = criar_vendedor(), criar_pf()
    anuncio = criar_anuncio(vendedor, tipo="graos")
    client.post(f"/api/carrinho/{anuncio['id']}", headers=comprador["headers"])
    p = client.post("/api/pedidos", headers=comprador["headers"]).json()["itens"][0]
    return vendedor, comprador, p


def _concluir(client, comprador, p):
    url = f"/api/pedidos/{p['id']}"
    client.post(f"{url}/pagamento", headers=comprador["headers"],
                json={"bandeira": "Visa", "ultimosQuatro": "1111", "parcelas": 1})
    assert client.post(f"{url}/recebimento", headers=comprador["headers"]).status_code == 200


def test_so_depois_de_concluido(client, pedido):
    _, comprador, p = pedido
    r = client.post(f"/api/pedidos/{p['id']}/avaliacoes", headers=comprador["headers"], json={"nota": 5})
    assert r.status_code == 409


def test_uma_por_parte_e_reputacao(client, pedido, criar_pf):
    vendedor, comprador, p = pedido
    _concluir(client, comprador, p)
    url = f"/api/pedidos/{p['id']}/avaliacoes"
    assert client.post(url, headers=comprador["headers"], json={"nota": 6}).status_code == 422
    assert client.post(url, headers=criar_pf()["headers"], json={"nota": 5}).status_code == 404
    r = client.post(url, headers=comprador["headers"], json={"nota": 4, "comentario": "Bom lote"})
    assert r.status_code == 201 and r.json()["papelAutor"] == "COMPRADOR", r.text
    assert client.post(url, headers=comprador["headers"], json={"nota": 1}).status_code == 409
    assert client.post(url, headers=vendedor["headers"], json={"nota": 5}).status_code == 201
    perfil = client.get(f"/api/perfis/{p['vendedorId']}").json()
    assert perfil["reputacao"] == {"media": 4.0, "totalAvaliacoes": 1}
    assert perfil["avaliacoes"][0]["comentario"] == "Bom lote" and "pedidoId" not in perfil["avaliacoes"][0]

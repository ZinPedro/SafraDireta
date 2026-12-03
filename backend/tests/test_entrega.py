"""US042: envio e recebimento."""
import pytest


@pytest.fixture()
def pago(client, criar_vendedor, criar_anuncio, criar_pf):
    vendedor, comprador = criar_vendedor(), criar_pf()
    anuncio = criar_anuncio(vendedor, tipo="graos")
    client.post(f"/api/carrinho/{anuncio['id']}", headers=comprador["headers"])
    pid = client.post("/api/pedidos", headers=comprador["headers"]).json()["itens"][0]["id"]
    r = client.post(f"/api/pedidos/{pid}/pagamento", headers=comprador["headers"],
                    json={"bandeira": "Elo", "ultimosQuatro": "4321", "parcelas": 1})
    assert r.status_code == 200, r.text
    return vendedor, comprador, f"/api/pedidos/{pid}"


def test_envio_e_recebimento(client, pago):
    vendedor, comprador, url = pago
    assert client.post(f"{url}/envio", headers=comprador["headers"]).status_code == 403
    r = client.post(f"{url}/envio", headers=vendedor["headers"])
    assert r.status_code == 200 and r.json()["status"] == "EM_TRANSPORTE", r.text
    assert client.post(f"{url}/recebimento", headers=vendedor["headers"]).status_code == 403
    r = client.post(f"{url}/recebimento", headers=comprador["headers"], json={"observacaoEntrega": " Tudo certo "})
    assert r.status_code == 200 and r.json()["status"] == "CONCLUIDO"
    assert r.json()["observacaoEntrega"] == "Tudo certo"
    assert client.post(f"{url}/recebimento", headers=comprador["headers"]).status_code == 409


def test_recebe_sem_envio_registrado(client, pago):
    _, comprador, url = pago
    r = client.post(f"{url}/recebimento", headers=comprador["headers"])
    assert r.status_code == 200 and r.json()["status"] == "CONCLUIDO"

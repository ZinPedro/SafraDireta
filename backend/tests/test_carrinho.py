"""US039: carrinho de lotes inteiros."""
import pytest


@pytest.fixture()
def lote(client, criar_vendedor, criar_anuncio):
    v = criar_vendedor()
    return v, criar_anuncio(v, tipo="graos")


def test_adiciona_sem_duplicar_e_remove(client, lote, criar_pf):
    _, anuncio = lote
    c = criar_pf()
    url = f"/api/carrinho/{anuncio['id']}"
    r = client.post(url, headers=c["headers"])
    assert r.status_code == 201, r.text
    item = r.json()["itens"][0]
    assert item["disponivel"] is True and item["snapshot"]["precoTotal"] == 130000
    assert item["frete"]["modalidade"] == "FOB"
    r = client.post(url, headers=c["headers"])
    assert r.status_code == 200 and r.json()["total"] == 1
    assert client.delete(url, headers=c["headers"]).json()["total"] == 0


def test_proprio_anuncio_e_anonimo(client, lote):
    vendedor, anuncio = lote
    assert client.post(f"/api/carrinho/{anuncio['id']}", headers=vendedor["headers"]).status_code == 403
    assert client.get("/api/carrinho").status_code == 401


def test_indisponibilidade_posterior_e_tratada(client, lote, criar_pf):
    _, anuncio = lote
    c = criar_pf()
    client.post(f"/api/carrinho/{anuncio['id']}", headers=c["headers"])
    client.db.execute("UPDATE safradireta.anuncio SET estado_comercial = 'PAUSADO' WHERE id = %s", (anuncio["id"],))
    assert client.get("/api/carrinho", headers=c["headers"]).json()["itens"][0]["disponivel"] is False
    outro = criar_pf()
    assert client.post(f"/api/carrinho/{anuncio['id']}", headers=outro["headers"]).status_code == 409

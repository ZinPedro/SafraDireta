"""US040: checkout, reserva, cancelamento e bloqueio do vendedor."""
import pytest


@pytest.fixture()
def lotes(client, criar_vendedor, criar_anuncio):
    v = criar_vendedor()
    return v, [criar_anuncio(v, tipo="graos") for _ in range(3)]


def _por_no_carrinho(client, comprador, *anuncios):
    for a in anuncios:
        r = client.post(f"/api/carrinho/{a['id']}", headers=comprador["headers"])
        assert r.status_code == 201, r.text


def _estado(client, anuncio):
    return client.db.execute("SELECT estado_comercial FROM safradireta.anuncio WHERE id = %s",
                             (anuncio["id"],)).fetchone()["estado_comercial"]


def test_gera_um_pedido_por_lote_e_pausa(client, lotes, criar_pf):
    vendedor, (a, b, _) = lotes
    c = criar_pf()
    _por_no_carrinho(client, c, a, b)
    r = client.post("/api/pedidos", headers=c["headers"])
    assert r.status_code == 201, r.text
    p = r.json()["itens"][0]
    assert r.json()["total"] == 2 and p["status"] == "AGUARDANDO_PAGAMENTO"
    assert p["valorTotal"] == p["valorLote"] == 130000 and p["codigo"].startswith("PED-")
    assert _estado(client, a) == "PAUSADO"
    assert client.get("/api/carrinho", headers=c["headers"]).json()["total"] == 0
    assert client.get("/api/pedidos?papel=vendedor", headers=vendedor["headers"]).json()["total"] == 2
    assert client.get(f"/api/pedidos/{p['id']}", headers=criar_pf()["headers"]).status_code == 404


def test_limite_de_duas_reservas(client, lotes, criar_pf):
    _, tres = lotes
    c = criar_pf()
    _por_no_carrinho(client, c, *tres)
    assert client.post("/api/pedidos", headers=c["headers"]).status_code == 409
    assert client.get("/api/carrinho", headers=c["headers"]).json()["total"] == 3
    assert _estado(client, tres[0]) == "ATIVO"


def test_falha_em_um_lote_desfaz_tudo(client, lotes, criar_pf):
    _, (a, b, _) = lotes
    c = criar_pf()
    _por_no_carrinho(client, c, a, b)
    client.db.execute("UPDATE safradireta.anuncio SET estado_comercial = 'PAUSADO' WHERE id = %s", (b["id"],))
    assert client.post("/api/pedidos", headers=c["headers"]).status_code == 409
    assert _estado(client, a) == "ATIVO"
    assert client.get("/api/pedidos", headers=c["headers"]).json()["total"] == 0


def test_preco_mudou(client, lotes, criar_pf):
    _, (a, _, _) = lotes
    c = criar_pf()
    _por_no_carrinho(client, c, a)
    r = client.post("/api/pedidos", headers=c["headers"], json={"precosEsperados": {a["id"]: 1}})
    assert r.status_code == 409 and "preço" in r.json()["erro"]["mensagem"]


def test_vendedor_nao_mexe_em_lote_reservado(client, lotes, criar_pf):
    vendedor, (a, _, _) = lotes
    c = criar_pf()
    _por_no_carrinho(client, c, a)
    client.post("/api/pedidos", headers=c["headers"])
    base = f"/api/vendedor/anuncios/{a['id']}"
    assert client.post(f"{base}/reativar", headers=vendedor["headers"]).status_code == 409
    assert client.patch(base, headers=vendedor["headers"], json={"titulo": "Outro titulo"}).status_code == 409
    assert _estado(client, a) == "PAUSADO"


def test_cancelar_libera_o_lote(client, lotes, criar_pf):
    _, (a, b, _) = lotes
    c = criar_pf()
    _por_no_carrinho(client, c, a, b)
    p1, p2 = client.post("/api/pedidos", headers=c["headers"]).json()["itens"]
    r = client.post(f"/api/pedidos/{p1['id']}/cancelar", headers=c["headers"])
    assert r.status_code == 200 and r.json()["status"] == "CANCELADO"
    assert client.post(f"/api/pedidos/{p1['id']}/cancelar", headers=c["headers"]).status_code == 409
    assert _estado(client, a) == "ATIVO" and _estado(client, b) == "PAUSADO"

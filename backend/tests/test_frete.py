"""US041: cotacao de frete recalculada no servidor e gravada por comprador e anuncio."""
from decimal import Decimal

import pytest

from app.services.frete_service import calcular_safralog


def _graos(peso_kg, preco, geodesica, sacas=400):
    return calcular_safralog(animal=False, preco_lote=Decimal(preco), peso_kg=Decimal(peso_kg), cabecas=0,
                             sacas=Decimal(sacas), geodesica_km=geodesica)


def test_exemplo_da_modelagem_graos_sobe_ao_piso():
    q = _graos(20000, "50000", 100)  # 20 t, 100 km geodesicos, lote de R$ 50.000
    assert q["distanciaRodoviariaKm"] == 120
    assert q["custoBaseViagens"] == 950.00 and q["pisoMinimoAplicado"] is True  # 350 + 0,24 x 20 x 120 = 926
    assert q["margemOperacional"] == 142.50 and q["seguroCarga"] == 200.00
    assert q["valorTotalFrete"] == 1292.50
    assert q["tipoVeiculo"] == "Carreta Graneleira" and q["unidadeImpacto"] == "saca"


def test_graos_varias_viagens_sem_piso():
    q = _graos(74000, "100000", 500)  # 74 t = 2 viagens de 37 t; 600 km
    assert q["numeroViagens"] == 2
    assert q["custoBaseViagens"] == round(2 * (350 + 0.24 * 37 * 600), 2)
    assert q["pisoMinimoAplicado"] is False


def test_distancia_minima_e_prazo():
    q = _graos(10000, "10000", 3)
    assert q["distanciaRodoviariaKm"] == 25 and q["prazoEstimado"] == "1 a 2 dias úteis"
    assert _graos(10000, "10000", 400)["prazoEstimado"] == "2 a 4 dias úteis"
    assert _graos(10000, "10000", 800)["prazoEstimado"] == "4 a 7 dias úteis"


def test_animais_viagens_por_cabecas_e_arroba():
    q = calcular_safralog(animal=True, preco_lote=Decimal("60000"), peso_kg=Decimal("15000"), cabecas=30,
                          sacas=Decimal(0), geodesica_km=100)
    assert q["numeroViagens"] == 2 and q["tipoVeiculo"] == "Caminhão Boiadeiro" and q["unidadeImpacto"] == "@"
    assert q["custoBaseViagens"] == round(2 * max(1200, 450 + 7.8 * 120), 2)  # 1.386 por viagem
    assert q["impactoUnitario"] == round(q["valorTotalFrete"] / (15000 / 15), 2)


# ---------------------------------------------------------------- API

@pytest.fixture()
def lote(client, criar_vendedor, criar_anuncio):
    v = criar_vendedor()
    return v, criar_anuncio(v, tipo="graos", cidade="Campinas", uf="SP")


def _simular(client, comprador, anuncio, **corpo):
    return client.post(f"/api/anuncios/{anuncio['id']}/frete", headers=comprador["headers"], json=corpo)


def test_safralog_calcula_no_servidor_e_grava(client, lote, criar_pf):
    _, anuncio = lote
    comprador = criar_pf()
    r = _simular(client, comprador, anuncio, modalidade="SAFRALOG", destinoCidade="Santos", destinoUf="SP",
                 valorTotalFrete=1)  # valor enviado pelo cliente e ignorado
    assert r.status_code == 200, r.text
    c = r.json()
    q = c["quote"]
    assert c["modalidade"] == "SAFRALOG" and c["valorTotalFrete"] == q["valorTotalFrete"] > 1
    assert q["origemCidade"] == "Campinas" and q["destinoCidade"] == "Santos"
    assert round(q["freteOperacional"] + q["seguroCarga"], 2) == q["valorTotalFrete"]
    assert client.get(f"/api/anuncios/{anuncio['id']}/frete", headers=comprador["headers"]).json()["quote"] == q


def test_fob_grava_total_zero_sem_memoria(client, lote, criar_pf):
    _, anuncio = lote
    comprador = criar_pf()
    r = _simular(client, comprador, anuncio, modalidade="FOB")
    assert r.status_code == 200 and r.json()["valorTotalFrete"] == 0 and r.json()["quote"] is None
    linha = client.db.execute(
        "SELECT valor_total_frete, memoria_calculo FROM safradireta.cotacao_frete WHERE anuncio_id = %s",
        (anuncio["id"],)).fetchone()
    assert linha["valor_total_frete"] == 0 and linha["memoria_calculo"] is None


def test_nova_simulacao_substitui_a_anterior_e_cada_comprador_tem_a_sua(client, lote, criar_pf):
    _, anuncio = lote
    a, b = criar_pf(), criar_pf()
    _simular(client, a, anuncio, modalidade="SAFRALOG", destinoCidade="Santos", destinoUf="SP")
    _simular(client, a, anuncio, modalidade="FOB")
    _simular(client, b, anuncio, modalidade="SAFRALOG", destinoCidade="Sorriso", destinoUf="MT")
    linhas = client.db.execute(
        "SELECT count(*) AS n FROM safradireta.cotacao_frete WHERE anuncio_id = %s", (anuncio["id"],)).fetchone()
    assert linhas["n"] == 2
    ver = lambda u: client.get(f"/api/anuncios/{anuncio['id']}/frete", headers=u["headers"]).json()
    assert ver(a)["modalidade"] == "FOB" and ver(b)["destinoCidade"] == "Sorriso"


def test_sem_simulacao_devolve_null(client, lote, criar_pf):
    _, anuncio = lote
    r = client.get(f"/api/anuncios/{anuncio['id']}/frete", headers=criar_pf()["headers"])
    assert r.status_code == 200 and r.json() is None


def test_exige_login_e_bloqueia_o_proprio_anuncio(client, lote):
    vendedor, anuncio = lote
    assert client.post(f"/api/anuncios/{anuncio['id']}/frete", json={"modalidade": "FOB"}).status_code == 401
    assert _simular(client, vendedor, anuncio, modalidade="FOB").status_code == 403


def test_destino_invalido_ausente_ou_anuncio_inexistente(client, lote, criar_pf):
    _, anuncio = lote
    u = criar_pf()
    assert _simular(client, u, anuncio, modalidade="SAFRALOG").status_code == 422
    r = _simular(client, u, anuncio, modalidade="SAFRALOG", destinoCidade="Cidade Fantasma", destinoUf="SP")
    assert r.status_code == 422 and "destinoCidade" in r.json()["erro"]["campos"]
    assert _simular(client, u, anuncio, modalidade="OUTRA").status_code == 422
    falso = {"id": "00000000-0000-0000-0000-000000000000"}
    assert _simular(client, u, falso, modalidade="FOB").status_code == 404

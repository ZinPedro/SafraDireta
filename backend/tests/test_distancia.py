"""US022: filtro e ordenacao por distancia municipal no catalogo, com banco real."""
import math

import pytest

from app.services.distancia import coordenadas


def km(origem, destino) -> int:
    """Mesma formula do banco: haversine com arredondamento inteiro (0,5 sobe)."""
    (la1, lo1), (la2, lo2) = origem, destino
    r = math.radians
    h = math.sin(r(la2 - la1) / 2) ** 2 + math.cos(r(la1)) * math.cos(r(la2)) * math.sin(r(lo2 - lo1) / 2) ** 2
    return math.floor(0.5 + 12742 * math.asin(math.sqrt(min(1.0, h))))


@pytest.fixture()
def vitrine(client, criar_vendedor, criar_anuncio):
    """Um vendedor com lotes em Santos, Sorriso e num municipio fora da base."""
    v = criar_vendedor()
    ids = {
        "Santos": criar_anuncio(v, cidade="Santos", uf="SP")["id"],
        "Sorriso": criar_anuncio(v, cidade="Sorriso", uf="MT")["id"],
        "Campinas": criar_anuncio(v, cidade="Campinas", uf="SP")["id"],
    }
    # municipio fora da base de coordenadas (o cadastro so aceita nomes do IBGE, entao troca no banco)
    ids["Desconhecido"] = criar_anuncio(v, cidade="Santos", uf="SP")["id"]
    client.db.execute(
        "UPDATE safradireta.localizacao_anuncio SET municipio_publico = 'Lugar Sem Coordenada' WHERE anuncio_id = %s",
        (ids["Desconhecido"],),
    )
    return v, ids


def _buscar(client, vendedor, **params):
    r = client.get("/api/anuncios", params={"vendedorId": vendedor["id"], "tamanho": 50, **params})
    assert r.status_code == 200, r.text
    return r.json()


def test_ordena_por_km_e_coloca_desconhecido_por_ultimo(client, vitrine):
    v, ids = vitrine
    corpo = _buscar(client, v, origemUf="SP", origemCidade="Campinas", ordem="menor_distancia")
    ordem = [i["id"] for i in corpo["itens"]]
    assert ordem == [ids["Campinas"], ids["Santos"], ids["Sorriso"], ids["Desconhecido"]]
    por_id = {i["id"]: i["distanciaKm"] for i in corpo["itens"]}
    assert por_id[ids["Campinas"]] == 0
    assert por_id[ids["Santos"]] == km(coordenadas("Campinas", "SP"), coordenadas("Santos", "SP"))
    assert por_id[ids["Desconhecido"]] is None
    assert corpo["origemConhecida"] is True


def test_raio_inclui_a_borda_e_exclui_desconhecidos(client, vitrine):
    v, ids = vitrine
    borda = km(coordenadas("Campinas", "SP"), coordenadas("Santos", "SP"))
    dentro = {i["id"] for i in _buscar(client, v, origemUf="SP", origemCidade="Campinas", raio=borda)["itens"]}
    assert dentro == {ids["Campinas"], ids["Santos"]}  # borda inclusa, Sorriso e desconhecido fora
    menos = {i["id"] for i in _buscar(client, v, origemUf="SP", origemCidade="Campinas", raio=borda - 1)["itens"]}
    assert menos == {ids["Campinas"]}


def test_total_e_paginacao_respeitam_o_raio(client, vitrine):
    v, ids = vitrine
    corpo = _buscar(client, v, origemUf="SP", origemCidade="Campinas", raio=5000,
                    ordem="menor_distancia", tamanho=1, pagina=2)
    assert corpo["total"] == 3 and [i["id"] for i in corpo["itens"]] == [ids["Santos"]]


def test_acento_e_caixa_na_origem(client, vitrine):
    v, ids = vitrine
    corpo = _buscar(client, v, origemUf="sp", origemCidade="  CAMPINAS ", raio=10)
    assert [i["id"] for i in corpo["itens"]] == [ids["Campinas"]]


def test_origem_desconhecida_nao_filtra_nem_da_erro(client, vitrine):
    v, ids = vitrine
    corpo = _buscar(client, v, origemUf="SP", origemCidade="Lugar Que Nao Existe", raio=5, ordem="menor_distancia")
    assert {i["id"] for i in corpo["itens"]} == set(ids.values())
    assert corpo["origemConhecida"] is False and "distanciaKm" not in corpo["itens"][0]


def test_so_uf_filtra_pela_uf_do_lote(client, vitrine):
    v, ids = vitrine
    corpo = _buscar(client, v, origemUf="MT")
    assert [i["id"] for i in corpo["itens"]] == [ids["Sorriso"]]


def test_raio_invalido_da_422_e_menor_distancia_sem_origem_cai_em_recentes(client, vitrine):
    v, _ = vitrine
    assert client.get("/api/anuncios", params={"origemUf": "SP", "origemCidade": "Campinas", "raio": 0}).status_code == 422
    assert client.get("/api/anuncios", params={"raio": -3}).status_code == 422
    assert _buscar(client, v, ordem="menor_distancia")["total"] == 4


def test_endereco_de_retirada_nao_vaza_na_busca_por_distancia(client, vitrine):
    v, _ = vitrine
    texto = str(_buscar(client, v, origemUf="SP", origemCidade="Campinas", raio=500))
    assert "endereco_retirada" not in texto and "latitude" not in texto.lower()

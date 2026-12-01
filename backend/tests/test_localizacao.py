"""US-033: localizacao aproximada publica do anuncio."""
from uuid import uuid4


def _anuncio(criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    return vendedor, criar_anuncio(vendedor, cidade="Campinas", uf="SP", regiaoAproximada="Polo de Campinas")


def test_publico_traz_so_municipio_uf_e_regiao(client, criar_vendedor, criar_anuncio):
    _, anuncio = _anuncio(criar_vendedor, criar_anuncio)
    r = client.get(f"/api/anuncios/{anuncio['id']}/localizacao")  # sem login
    assert r.status_code == 200, r.text
    assert r.json() == {
        "anuncioId": anuncio["id"], "cidade": "Campinas", "uf": "SP",
        "regiaoAproximada": "Polo de Campinas", "aproximada": True, "coordenadas": None,
    }


def test_coordenadas_so_com_precisao_minima(client, criar_vendedor, criar_anuncio):
    _, anuncio = _anuncio(criar_vendedor, criar_anuncio)
    rota = f"/api/anuncios/{anuncio['id']}/localizacao"

    def gravar(lat, lon, precisao):
        client.db.execute(
            """UPDATE safradireta.localizacao_anuncio
               SET latitude_publica = %s, longitude_publica = %s, precisao_publica_metros = %s
               WHERE anuncio_id = %s""",
            (lat, lon, precisao, anuncio["id"]),
        )

    gravar(-22.9, -47.06, 5000)
    assert client.get(rota).json()["coordenadas"] == {
        "latitude": -22.9, "longitude": -47.06, "precisaoMetros": 5000}
    gravar(-22.9, -47.06, 1000)
    assert client.get(rota).json()["coordenadas"]["precisaoMetros"] == 1000
    # ponto preciso demais identificaria a propriedade: nao e publicado
    gravar(-22.912345, -47.061234, 50)
    assert client.get(rota).json()["coordenadas"] is None


def test_nunca_expoe_endereco_de_retirada(client, criar_vendedor, criar_anuncio):
    vendedor, anuncio = _anuncio(criar_vendedor, criar_anuncio)
    end = client.db.execute(
        """INSERT INTO safradireta.endereco
               (conta_id, rotulo, logradouro, numero, bairro, municipio, uf, cep, referencia_acesso, latitude, longitude)
           VALUES (%s, 'Fazenda', 'Estrada Secreta do Sitio', 'Lote-ZZ9', 'Bairro Reservado', 'Campinas', 'SP',
                   '13000000', 'Portao azul', -22.123456, -47.654321) RETURNING id""",
        (vendedor["id"],),
    ).fetchone()["id"]
    client.db.execute(
        "UPDATE safradireta.localizacao_anuncio SET endereco_retirada_id = %s WHERE anuncio_id = %s",
        (end, anuncio["id"]),
    )
    corpo = client.get(f"/api/anuncios/{anuncio['id']}/localizacao").text
    for segredo in ["Estrada Secreta", "Lote-ZZ9", "Bairro Reservado", "13000000", "Portao azul",
                    "22.123456", "47.654321", str(end), "endereco"]:
        assert segredo not in corpo, segredo
    # nem o detalhe publico do anuncio
    detalhe = client.get(f"/api/anuncios/{anuncio['id']}").text
    for segredo in ["Estrada Secreta", "Lote-ZZ9", "Bairro Reservado", "Portao azul", str(end), "enderecoRetirada"]:
        assert segredo not in detalhe, segredo


def test_anuncio_fora_do_ar_ou_inexistente_404(client, criar_vendedor, criar_anuncio):
    _, anuncio = _anuncio(criar_vendedor, criar_anuncio)
    rota = f"/api/anuncios/{anuncio['id']}/localizacao"
    for estado in ("PAUSADO", "RASCUNHO"):
        client.db.execute("UPDATE safradireta.anuncio SET estado_comercial = %s WHERE id = %s", (estado, anuncio["id"]))
        assert client.get(rota).status_code == 404
    client.db.execute("UPDATE safradireta.anuncio SET estado_comercial = 'ATIVO' WHERE id = %s", (anuncio["id"],))
    assert client.get(rota).status_code == 200
    client.db.execute("UPDATE safradireta.anuncio SET estado_moderacao = 'BLOQUEADO' WHERE id = %s", (anuncio["id"],))
    assert client.get(rota).status_code == 404
    assert client.get(f"/api/anuncios/{uuid4()}/localizacao").status_code == 404
    assert client.get("/api/anuncios/nao-e-uuid/localizacao").status_code == 422


def test_regiao_ausente_continua_valido(client, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    anuncio = criar_anuncio(vendedor, cidade="Ribeirao Preto", uf="SP")
    d = client.get(f"/api/anuncios/{anuncio['id']}/localizacao").json()
    assert d["cidade"] and d["uf"] == "SP" and d["regiaoAproximada"] in (None, "")

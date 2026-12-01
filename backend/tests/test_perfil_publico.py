"""US-035: perfil publico de outra conta."""
from uuid import uuid4


def _id(client, conta):
    return client.get("/api/auth/me", headers=conta["headers"]).json()["conta"]["id"]


def _dados_vendedor(client, vendedor_id, **extra):
    campos = {"nome_propriedade": "Fazenda Boa Safra", "bio": "Gado de corte", "municipio": "Campinas",
              "uf": "SP", "telefone_comercial": "19999998888", "categorias": ["Boi gordo"],
              "possui_transportadora": True, **extra}
    client.db.execute(
        """UPDATE safradireta.habilitacao_vendedor
           SET nome_propriedade = %(nome_propriedade)s, bio = %(bio)s, municipio = %(municipio)s,
               uf = %(uf)s, telefone_comercial = %(telefone_comercial)s, categorias = %(categorias)s,
               possui_transportadora = %(possui_transportadora)s
           WHERE conta_id = %(id)s""",
        {**campos, "id": vendedor_id},
    )


def test_perfil_de_vendedor_e_aberto_a_visitante_sem_telefone(client, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    _dados_vendedor(client, vendedor["id"])
    criar_anuncio(vendedor)
    r = client.get(f"/api/perfis/{vendedor['id']}")  # sem login
    assert r.status_code == 200, r.text
    p = r.json()
    assert p["id"] == vendedor["id"] and p["tipo"] == "PF" and p["nome"] and p["membroDesde"]
    v = p["vendedor"]
    assert v["nomePropriedade"] == "Fazenda Boa Safra" and v["bio"] == "Gado de corte"
    assert (v["cidade"], v["uf"], v["categorias"]) == ("Campinas", "SP", ["Boi gordo"])
    assert v["possuiTransporte"] is True and v["lotesAtivos"] == 1
    assert v["telefoneComercial"] is None
    assert p["reputacao"] == {"media": None, "totalAvaliacoes": 0} and p["avaliacoes"] == []


def test_logado_ve_telefone_comercial_e_token_invalido_vira_visitante(client, criar_vendedor, criar_pf):
    vendedor = criar_vendedor()
    _dados_vendedor(client, vendedor["id"])
    comprador = criar_pf()
    r = client.get(f"/api/perfis/{vendedor['id']}", headers=comprador["headers"])
    assert r.json()["vendedor"]["telefoneComercial"] == "19999998888"
    ruim = client.get(f"/api/perfis/{vendedor['id']}", headers={"Authorization": "Bearer lixo"})
    assert ruim.status_code == 200 and ruim.json()["vendedor"]["telefoneComercial"] is None


def test_nao_vaza_dados_privados(client, criar_vendedor, criar_pf):
    vendedor = criar_vendedor()
    _dados_vendedor(client, vendedor["id"])
    client.db.execute(
        "UPDATE safradireta.habilitacao_vendedor SET numero_car = 'CAR-SEGREDO-1', "
        "inscricao_estadual_produtor = 'IE-SEGREDO-2', observacoes_auditoria = 'OBS-SEGREDO-3' WHERE conta_id = %s",
        (vendedor["id"],))
    corpo = client.get(f"/api/perfis/{vendedor['id']}", headers=criar_pf()["headers"]).text
    for segredo in [vendedor["email"], "CAR-SEGREDO", "IE-SEGREDO", "OBS-SEGREDO", "senha", "telefoneRecuperacao"]:
        assert segredo not in corpo, segredo
    conta = client.db.execute(
        "SELECT telefone_recuperacao FROM safradireta.conta WHERE id = %s", (vendedor["id"],)).fetchone()
    assert conta["telefone_recuperacao"] not in corpo


def test_comprador_comum_tem_perfil_basico_sem_bloco_de_vendedor(client, criar_pf):
    comprador = criar_pf(nome="Joao Comprador")
    p = client.get(f"/api/perfis/{_id(client, comprador)}").json()
    assert p["nome"] == "Joao Comprador" and p["vendedor"] is None


def test_inexistente_inativa_ou_admin_404(client, criar_pf, criar_vendedor):
    assert client.get(f"/api/perfis/{uuid4()}").status_code == 404
    assert client.get("/api/perfis/nao-e-uuid").status_code == 422
    conta = criar_pf()
    cid = _id(client, conta)
    client.db.execute("UPDATE safradireta.conta SET estado = 'SUSPENSA' WHERE id = %s", (cid,))
    assert client.get(f"/api/perfis/{cid}").status_code == 404
    client.db.execute("UPDATE safradireta.conta SET estado = 'ATIVA', tipo = 'ADMIN' WHERE id = %s", (cid,))
    assert client.get(f"/api/perfis/{cid}").status_code == 404


def test_vendedor_suspenso_ou_banido_perde_a_vitrine(client, criar_vendedor):
    vendedor = criar_vendedor()
    url = f"/api/perfis/{vendedor['id']}"
    assert client.get(url).json()["vendedor"] is not None
    client.db.execute(
        "UPDATE safradireta.habilitacao_vendedor SET suspenso_ate = now() + interval '5 days' WHERE conta_id = %s",
        (vendedor["id"],))
    assert client.get(url).json()["vendedor"] is None
    client.db.execute(
        "UPDATE safradireta.habilitacao_vendedor SET suspenso_ate = NULL, banido_em = now() WHERE conta_id = %s",
        (vendedor["id"],))
    assert client.get(url).json()["vendedor"] is None


def test_pessoa_juridica_mostra_o_mesmo_nome_da_conta(client, criar_pj):
    pj = criar_pj()
    me = client.get("/api/auth/me", headers=pj["headers"]).json()["conta"]
    p = client.get(f"/api/perfis/{me['id']}").json()
    assert p["tipo"] == "PJ" and p["nome"] == me["nome"] and p["vendedor"] is None


def test_vitrine_do_produtor_so_traz_lotes_visiveis_dele(client, criar_vendedor, criar_anuncio):
    a, b = criar_vendedor(), criar_vendedor()
    visivel = criar_anuncio(a)
    pausado = criar_anuncio(a)
    criar_anuncio(b)
    client.db.execute("UPDATE safradireta.anuncio SET estado_comercial = 'PAUSADO' WHERE id = %s", (pausado["id"],))
    d = client.get("/api/anuncios", params={"vendedorId": a["id"]}).json()
    assert [i["id"] for i in d["itens"]] == [visivel["id"]] and d["total"] == 1
    assert client.get(f"/api/perfis/{a['id']}").json()["vendedor"]["lotesAtivos"] == 1
    assert client.get("/api/anuncios", params={"vendedorId": "xx"}).status_code == 422
    assert client.get("/api/anuncios", params={"vendedorId": str(uuid4())}).json()["total"] == 0

"""US036: selo de vendedor verificado. O periodo aberto manda; revogar preserva a historia."""


def _admin(client, criar_pf):
    conta = criar_pf(nome="Admin Selo")
    cid = client.get("/api/auth/me", headers=conta["headers"]).json()["conta"]["id"]
    client.db.execute("UPDATE safradireta.conta SET tipo = 'ADMIN' WHERE id = %s", (cid,))
    return conta


def _url(v):
    return f"/api/admin/produtores/{v['id']}/selo"


def _periodos(client, v):
    return client.db.execute(
        "SELECT * FROM safradireta.selo_vendedor WHERE vendedor_id = %s ORDER BY concedido_em", (v["id"],)
    ).fetchall()


def test_exige_admin(client, criar_pf, criar_vendedor):
    v = criar_vendedor()
    for headers in (None, criar_pf()["headers"], v["headers"]):
        for metodo in (client.post, client.delete):
            r = metodo(_url(v), headers=headers) if headers else metodo(_url(v))
            assert r.status_code in (401, 403)
    assert _periodos(client, v) == []


def test_conceder_audita_notifica_e_aparece_para_todos(client, criar_pf, criar_vendedor):
    admin, v = _admin(client, criar_pf), criar_vendedor()
    r = client.post(_url(v), headers=admin["headers"])
    assert r.status_code == 201, r.text
    assert r.json()["seloVerificado"] is True and r.json()["seloVerificadoPor"] == "Admin Selo"
    # publico (sem login): perfil
    perfil = client.get(f"/api/perfis/{v['id']}").json()
    assert perfil["vendedor"]["seloVerificado"] is True
    assert "concedidoPor" not in str(perfil) and "revogado" not in str(perfil)
    # auditoria e notificacao
    ev = client.db.execute("SELECT acao FROM safradireta.evento_auditoria WHERE entidade_id = %s", (v["id"],)).fetchall()
    assert "ADMIN_SELO_CONCEDIDO" in [e["acao"] for e in ev]
    nota = client.get("/api/notificacoes", headers=v["headers"]).json()
    assert any(n["tipo"] == "VERIFIED_BADGE_GRANTED" for n in nota["itens"])
    # ficha administrativa e /me
    ficha = client.get(f"/api/admin/produtores/{v['id']}", headers=admin["headers"]).json()
    assert ficha["seloVerificado"] is True and ficha["seloVerificadoPor"] == "Admin Selo"
    assert client.get("/api/perfil", headers=v["headers"]).json()["seller"]["hasVerifiedBadge"] is True


def test_nao_concede_duas_vezes(client, criar_pf, criar_vendedor):
    admin, v = _admin(client, criar_pf), criar_vendedor()
    assert client.post(_url(v), headers=admin["headers"]).status_code == 201
    assert client.post(_url(v), headers=admin["headers"]).status_code == 409
    assert len(_periodos(client, v)) == 1


def test_revogar_retira_o_selo_e_preserva_quem_concedeu(client, criar_pf, criar_vendedor):
    admin, v = _admin(client, criar_pf), criar_vendedor()
    client.post(_url(v), headers=admin["headers"])
    r = client.delete(_url(v), headers=admin["headers"])
    assert r.status_code == 200 and r.json()["seloVerificado"] is False
    assert client.get(f"/api/perfis/{v['id']}").json()["vendedor"]["seloVerificado"] is False
    (periodo,) = _periodos(client, v)
    assert periodo["concedido_por"] is not None and periodo["revogado_por"] is not None
    assert periodo["revogado_em"] >= periodo["concedido_em"]
    assert client.delete(_url(v), headers=admin["headers"]).status_code == 409  # sem selo vigente


def test_nova_aprovacao_abre_outro_periodo(client, criar_pf, criar_vendedor):
    admin, v = _admin(client, criar_pf), criar_vendedor()
    client.post(_url(v), headers=admin["headers"])
    client.delete(_url(v), headers=admin["headers"])
    assert client.post(_url(v), headers=admin["headers"]).status_code == 201
    periodos = _periodos(client, v)
    assert len(periodos) == 2 and [p["revogado_em"] is None for p in periodos] == [False, True]


def test_so_vendedor_habilitado_sem_banimento_recebe(client, criar_pf, criar_vendedor):
    admin = _admin(client, criar_pf)
    banido = criar_vendedor()
    client.db.execute("UPDATE safradireta.habilitacao_vendedor SET banido_em = now() WHERE conta_id = %s", (banido["id"],))
    assert client.post(_url(banido), headers=admin["headers"]).status_code == 409
    comprador = criar_pf()
    cid = client.get("/api/auth/me", headers=comprador["headers"]).json()["conta"]["id"]
    assert client.post(f"/api/admin/produtores/{cid}/selo", headers=admin["headers"]).status_code == 404


def test_selo_aparece_no_catalogo_e_no_detalhe(client, criar_pf, criar_vendedor, criar_anuncio):
    admin, v = _admin(client, criar_pf), criar_vendedor()
    anuncio = criar_anuncio(v)
    achar = lambda: next(i for i in client.get("/api/anuncios", params={"vendedorId": v["id"]}).json()["itens"]
                         if i["id"] == anuncio["id"])
    assert achar()["hasVerifiedBadge"] is False
    client.post(_url(v), headers=admin["headers"])
    assert achar()["hasVerifiedBadge"] is True
    det = client.get(f"/api/anuncios/{anuncio['id']}").json()
    assert det["hasVerifiedBadge"] is True and det["vendedor"]["seloVerificado"] is True
    client.delete(_url(v), headers=admin["headers"])
    assert achar()["hasVerifiedBadge"] is False

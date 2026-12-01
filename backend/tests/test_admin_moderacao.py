"""US-044: ficha e auditoria de contas para moderacao."""
from uuid import uuid4

from app.services.admin_moderacao_service import mascarar_documento


def _admin(client, criar_pf):
    conta = criar_pf(nome="Admin Teste")
    cid = client.get("/api/auth/me", headers=conta["headers"]).json()["conta"]["id"]
    client.db.execute("UPDATE safradireta.conta SET tipo = 'ADMIN' WHERE id = %s", (cid,))
    conta["id"] = cid
    return conta


def _prod(client, criar_vendedor, **extra):
    v = criar_vendedor()
    campos = {"nome_propriedade": "Fazenda Boa Safra", "bio": "Gado de corte", "municipio": "Campinas",
              "uf": "SP", "telefone_comercial": "19999998888", "categorias": ["Boi gordo"], **extra}
    client.db.execute(
        """UPDATE safradireta.habilitacao_vendedor SET nome_propriedade = %(nome_propriedade)s,
           bio = %(bio)s, municipio = %(municipio)s, uf = %(uf)s, telefone_comercial = %(telefone_comercial)s,
           categorias = %(categorias)s WHERE conta_id = %(id)s""",
        {**campos, "id": v["id"]},
    )
    return v


def test_exige_admin(client, criar_pf, criar_vendedor):
    prod = _prod(client, criar_vendedor)
    comum = criar_pf()
    for metodo, url in [("get", "/api/admin/produtores"), ("get", f"/api/admin/produtores/{prod['id']}"),
                        ("patch", f"/api/admin/produtores/{prod['id']}/auditoria")]:
        assert getattr(client, metodo)(url).status_code == 401
        assert getattr(client, metodo)(url, headers=comum["headers"]).status_code == 403
        assert getattr(client, metodo)(url, headers=prod["headers"]).status_code == 403


def test_mascara_de_documento():
    assert mascarar_documento("12345678909") == "***.456.789-**"
    assert mascarar_documento("12345678000195") == "**.***.678/0001-**"
    assert mascarar_documento(None) is None and mascarar_documento("123") is None


def test_lista_com_documento_mascarado_e_filtros(client, criar_pf, criar_vendedor):
    admin = _admin(client, criar_pf)
    a = _prod(client, criar_vendedor, nome_propriedade="Fazenda Alfa")
    b = _prod(client, criar_vendedor, nome_propriedade="Sitio Beta")
    client.db.execute("UPDATE safradireta.habilitacao_vendedor SET banido_em = now() WHERE conta_id = %s", (b["id"],))
    h = admin["headers"]

    d = client.get("/api/admin/produtores", headers=h).json()
    ids = {i["id"]: i for i in d["itens"]}
    assert a["id"] in ids and b["id"] in ids and d["total"] >= 2
    item = ids[a["id"]]
    assert item["farmName"] == "Fazenda Alfa" and item["estado"] == "HABILITADO" and item["tipoDocumento"] == "CPF"
    assert item["documento"].startswith("***.") and item["documento"].endswith("-**")
    assert admin["id"] not in ids  # admin nao e produtor

    assert [i["id"] for i in client.get("/api/admin/produtores", headers=h, params={"busca": "alfa"}).json()["itens"]] == [a["id"]]
    assert [i["id"] for i in client.get("/api/admin/produtores", headers=h, params={"estado": "BANIDO"}).json()["itens"]] == [b["id"]]
    assert client.get("/api/admin/produtores", headers=h, params={"estado": "XX"}).status_code == 422
    assert client.get("/api/admin/produtores", headers=h, params={"tamanho": 51}).status_code == 422
    # % digitado vale como texto, nao como coringa
    assert client.get("/api/admin/produtores", headers=h, params={"busca": "%"}).json()["total"] == 0
    assert client.get("/api/admin/produtores", headers=h, params={"revisado": "true"}).json()["total"] == 0


def test_estado_suspenso_pela_conta_ou_pelo_prazo(client, criar_pf, criar_vendedor):
    admin = _admin(client, criar_pf)
    p = _prod(client, criar_vendedor)
    url = f"/api/admin/produtores/{p['id']}"
    assert client.get(url, headers=admin["headers"]).json()["estado"] == "HABILITADO"
    client.db.execute(
        "UPDATE safradireta.habilitacao_vendedor SET suspenso_ate = now() + interval '3 days' WHERE conta_id = %s",
        (p["id"],))
    assert client.get(url, headers=admin["headers"]).json()["estado"] == "SUSPENSO"


def test_ficha_completa(client, criar_pf, criar_vendedor, criar_anuncio):
    admin = _admin(client, criar_pf)
    p = _prod(client, criar_vendedor)
    criar_anuncio(p)
    pausado = criar_anuncio(p)
    bloqueado = criar_anuncio(p)
    client.db.execute("UPDATE safradireta.anuncio SET estado_comercial = 'PAUSADO' WHERE id = %s", (pausado["id"],))
    client.db.execute("UPDATE safradireta.anuncio SET estado_moderacao = 'BLOQUEADO' WHERE id = %s", (bloqueado["id"],))
    client.db.execute(
        """INSERT INTO safradireta.historico_punicao (conta_id, tipo, motivo, prazo_dias, autor_id)
           VALUES (%s, 'ADVERTENCIA', 'Descricao enganosa', NULL, %s)""", (p["id"], admin["id"]))

    r = client.get(f"/api/admin/produtores/{p['id']}", headers=admin["headers"])
    assert r.status_code == 200, r.text
    f = r.json()
    assert f["id"] == p["id"] and f["tipoDocumento"] == "CPF" and f["isPJ"] is False
    assert f["email"] == p["email"] and f["documento"] and len(f["documento"]) == 11
    assert f["telefone"] == "19999998888" and f["farmName"] == "Fazenda Boa Safra"
    assert f["categories"] == ["Boi gordo"] and f["estado"] == "HABILITADO"
    assert (f["totalAnuncios"], f["anunciosAtivos"], f["anunciosPausados"], f["anunciosBloqueados"]) == (3, 1, 1, 1)
    assert f["representante"] is None and f["documentos"] == []
    assert [(h["tipo"], h["motivo"]) for h in f["historicoPunicoes"]] == [("ADVERTENCIA", "Descricao enganosa")]
    assert f["historicoPunicoes"][0]["autor"]
    # nunca devolve credenciais
    texto = r.text
    for proibido in ["senha_hash", "pin_hash", "token", "telefone_recuperacao"]:
        assert proibido not in texto


def test_consulta_da_ficha_e_auditada(client, criar_pf, criar_vendedor):
    admin = _admin(client, criar_pf)
    p = _prod(client, criar_vendedor)
    client.get(f"/api/admin/produtores/{p['id']}", headers=admin["headers"])
    n = client.db.execute(
        """SELECT count(*) AS n FROM safradireta.evento_auditoria
           WHERE acao = 'ADMIN_CONSULTA_FICHA' AND entidade_id = %s AND conta_ator_id = %s""",
        (p["id"], admin["id"])).fetchone()["n"]
    assert n == 1


def test_ficha_de_conta_que_nao_e_produtor_404(client, criar_pf, criar_vendedor):
    admin = _admin(client, criar_pf)
    comum = criar_pf()
    cid = client.get("/api/auth/me", headers=comum["headers"]).json()["conta"]["id"]
    assert client.get(f"/api/admin/produtores/{cid}", headers=admin["headers"]).status_code == 404
    assert client.get(f"/api/admin/produtores/{admin['id']}", headers=admin["headers"]).status_code == 404
    assert client.get(f"/api/admin/produtores/{uuid4()}", headers=admin["headers"]).status_code == 404
    assert client.get("/api/admin/produtores/xx", headers=admin["headers"]).status_code == 422


def test_ficha_de_pessoa_juridica_com_representante(client, criar_pf, criar_pj):
    admin = _admin(client, criar_pf)
    pj = criar_pj()
    cid = client.get("/api/auth/me", headers=pj["headers"]).json()["conta"]["id"]
    client.db.execute(
        """INSERT INTO safradireta.habilitacao_vendedor (conta_id, estado) VALUES (%s, 'HABILITADO')
           ON CONFLICT (conta_id) DO UPDATE SET estado = 'HABILITADO'""", (cid,))
    client.db.execute(
        "UPDATE safradireta.representante_empresa SET nome = 'Maria Rep', cpf = '52998224725', vinculo = 'Diretora' "
        "WHERE empresa_id = %s AND fim_vigencia IS NULL", (cid,))
    f = client.get(f"/api/admin/produtores/{cid}", headers=admin["headers"]).json()
    assert f["isPJ"] is True and f["tipoDocumento"] == "CNPJ" and len(f["documento"]) == 14
    assert f["representante"] == {"nome": "Maria Rep", "cpf": "52998224725", "vinculo": "Diretora"}


def test_auditoria_interna(client, criar_pf, criar_vendedor):
    admin = _admin(client, criar_pf)
    p = _prod(client, criar_vendedor)
    url = f"/api/admin/produtores/{p['id']}/auditoria"
    r = client.patch(url, headers=admin["headers"], json={"revisado": True, "observacoes": "  Documentos conferidos  "})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["revisadoPeloAdmin"] is True and d["observacoesAuditoria"] == "Documentos conferidos"
    assert d["auditadoEm"] and d["auditadoPor"] == "Admin Teste"
    f = client.get(f"/api/admin/produtores/{p['id']}", headers=admin["headers"]).json()
    assert f["revisadoPeloAdmin"] is True and f["auditadoPor"] and f["observacoesAuditoria"] == "Documentos conferidos"
    assert client.get("/api/admin/produtores", headers=admin["headers"], params={"revisado": "true"}).json()["total"] == 1
    # desfazer e limpar observacao
    r2 = client.patch(url, headers=admin["headers"], json={"revisado": False, "observacoes": "  "})
    assert r2.json()["revisadoPeloAdmin"] is False and r2.json()["observacoesAuditoria"] is None
    n = client.db.execute(
        "SELECT count(*) AS n FROM safradireta.evento_auditoria WHERE acao = 'ADMIN_AUDITORIA_CONTA' AND entidade_id = %s",
        (p["id"],)).fetchone()["n"]
    assert n == 2


def test_auditoria_valida_corpo_e_conta(client, criar_pf, criar_vendedor):
    admin = _admin(client, criar_pf)
    p = _prod(client, criar_vendedor)
    h = admin["headers"]
    assert client.patch(f"/api/admin/produtores/{p['id']}/auditoria", headers=h, json={}).status_code == 422
    assert client.patch(f"/api/admin/produtores/{p['id']}/auditoria", headers=h,
                        json={"revisado": True, "observacoes": "x" * 2001}).status_code == 422
    assert client.patch(f"/api/admin/produtores/{uuid4()}/auditoria", headers=h, json={"revisado": True}).status_code == 404

"""US038: fila e decisao de moderacao. Tudo na mesma transacao: estado, denuncias, auditoria e avisos."""
import pytest

from app.services import moderacao_denuncia_service as svc

MOTIVO = "Fotos não correspondem ao lote."


def _admin(client, criar_pf):
    conta = criar_pf(nome="Moderadora Ana")
    cid = client.get("/api/auth/me", headers=conta["headers"]).json()["conta"]["id"]
    client.db.execute("UPDATE safradireta.conta SET tipo = 'ADMIN' WHERE id = %s", (cid,))
    return conta


@pytest.fixture()
def cenario(client, criar_pf, criar_vendedor, criar_anuncio):
    """Anuncio com duas denuncias abertas (de contas diferentes) e um admin."""
    vendedor = criar_vendedor()
    anuncio = criar_anuncio(vendedor)
    a, b = criar_pf(nome="Denunciante A"), criar_pf(nome="Denunciante B")
    for u in (a, b):
        r = client.post(f"/api/anuncios/{anuncio['id']}/denuncias", headers=u["headers"],
                        json={"categoria": "FOTOS_ENGANOSAS", "descricao": ""})
        assert r.status_code == 201, r.text
    return {"admin": _admin(client, criar_pf), "vendedor": vendedor, "anuncio": anuncio, "denunciantes": (a, b)}


def _decidir(client, c, acao="BLOQUEAR", motivo=MOTIVO):
    return client.post(f"/api/admin/anuncios/{c['anuncio']['id']}/denuncias/decisao",
                       headers=c["admin"]["headers"], json={"acao": acao, "motivo": motivo})


def _estado(client, c):
    return client.db.execute("SELECT estado_comercial, estado_moderacao FROM safradireta.anuncio WHERE id = %s",
                             (c["anuncio"]["id"],)).fetchone()


def _status(client, c):
    return sorted(r["status"] for r in client.db.execute(
        "SELECT status FROM safradireta.denuncia_anuncio WHERE anuncio_id = %s", (c["anuncio"]["id"],)))


def _tipos(client, usuario):
    return [n["tipo"] for n in client.get("/api/notificacoes", headers=usuario["headers"]).json()["itens"]]


def test_exige_admin(client, cenario, criar_pf):
    a = cenario["anuncio"]["id"]
    rotas = [("get", "/api/admin/denuncias", None), ("get", f"/api/admin/denuncias/{a}", None),
             ("post", f"/api/admin/anuncios/{a}/denuncias/em-analise", None),
             ("post", f"/api/admin/anuncios/{a}/denuncias/decisao", {"acao": "BLOQUEAR", "motivo": MOTIVO})]
    for metodo, url, corpo in rotas:
        assert client.request(metodo.upper(), url, json=corpo).status_code == 401
        for quem in (criar_pf(), cenario["vendedor"], *cenario["denunciantes"]):
            assert client.request(metodo.upper(), url, headers=quem["headers"], json=corpo).status_code == 403
    assert _status(client, cenario) == ["PENDENTE", "PENDENTE"]


def test_fila_traz_nomes_e_titulo_das_entidades_e_ordem(client, cenario):
    h = cenario["admin"]["headers"]
    corpo = client.get("/api/admin/denuncias", headers=h, params={"filtro": "ABERTAS", "tamanho": 50}).json()
    meus = [i for i in corpo["itens"] if i["anuncioId"] == cenario["anuncio"]["id"]]
    assert len(meus) == 2 and corpo["totalAbertas"] >= 2
    assert {i["denuncianteNome"] for i in meus} == {"Denunciante A", "Denunciante B"}
    assert meus[0]["anuncioTitulo"] == cenario["anuncio"]["titulo"] and meus[0]["vendedorNome"]
    datas = [i["criadoEm"] for i in corpo["itens"]]
    assert datas == sorted(datas)  # fila aberta: mais antigas primeiro
    um = client.get(f"/api/admin/denuncias/{meus[0]['id']}", headers=h).json()
    assert um["protocolo"] == meus[0]["protocolo"] and um["status"] == "PENDENTE"
    assert client.get("/api/admin/denuncias/00000000-0000-0000-0000-000000000000", headers=h).status_code == 404


def test_em_analise_continua_aberta(client, cenario):
    h = cenario["admin"]["headers"]
    r = client.post(f"/api/admin/anuncios/{cenario['anuncio']['id']}/denuncias/em-analise", headers=h)
    assert r.status_code == 200 and r.json()["emAnalise"] == 2
    assert _status(client, cenario) == ["EM_ANALISE", "EM_ANALISE"]
    assert client.post(f"/api/admin/anuncios/{cenario['anuncio']['id']}/denuncias/em-analise", headers=h).json()["emAnalise"] == 0
    a = cenario["denunciantes"][0]  # ainda e "aberta": nao da para denunciar de novo
    assert client.post(f"/api/anuncios/{cenario['anuncio']['id']}/denuncias", headers=a["headers"],
                       json={"categoria": "OUTRO", "descricao": "x" * 20}).status_code == 409


def test_descartar_encerra_improcedente_sem_mexer_no_anuncio_nem_notificar(client, cenario):
    r = _decidir(client, cenario, "DESCARTAR", "Sem irregularidade verificada.")
    assert r.status_code == 200 and r.json()["decisao"] == "IMPROCEDENTE"
    assert _status(client, cenario) == ["IMPROCEDENTE", "IMPROCEDENTE"]
    assert dict(_estado(client, cenario)) == {"estado_comercial": "ATIVO", "estado_moderacao": "LIBERADO"}
    assert "AD_MODERATED" not in _tipos(client, cenario["vendedor"])
    assert "REPORT_RESOLVED" not in _tipos(client, cenario["denunciantes"][0])
    linha = client.db.execute("SELECT * FROM safradireta.denuncia_anuncio WHERE anuncio_id = %s LIMIT 1",
                              (cenario["anuncio"]["id"],)).fetchone()
    assert linha["analisado_por"] and linha["analisado_em"] and linha["decisao_moderacao"] == "Sem irregularidade verificada."


def test_pausar_procedente_pausa_e_notifica(client, cenario):
    r = _decidir(client, cenario, "PAUSAR")
    assert r.status_code == 200 and r.json()["anuncioEstadoComercial"] == "PAUSADO"
    assert _status(client, cenario) == ["PROCEDENTE", "PROCEDENTE"]
    assert dict(_estado(client, cenario)) == {"estado_comercial": "PAUSADO", "estado_moderacao": "LIBERADO"}
    assert "AD_MODERATED" in _tipos(client, cenario["vendedor"])
    for u in cenario["denunciantes"]:
        assert "REPORT_RESOLVED" in _tipos(client, u)
    assert client.get(f"/api/anuncios/{cenario['anuncio']['id']}").status_code == 404  # saiu do ar


def test_bloquear_preserva_o_estado_comercial_e_tira_do_catalogo(client, cenario):
    assert _decidir(client, cenario, "BLOQUEAR").status_code == 200
    assert dict(_estado(client, cenario)) == {"estado_comercial": "ATIVO", "estado_moderacao": "BLOQUEADO"}
    ids = {i["id"] for i in client.get("/api/anuncios", params={"vendedorId": cenario["vendedor"]["id"]}).json()["itens"]}
    assert cenario["anuncio"]["id"] not in ids
    acoes = [e["acao"] for e in client.db.execute(
        "SELECT acao FROM safradireta.evento_auditoria WHERE entidade_id = %s", (cenario["anuncio"]["id"],))]
    assert "ADMIN_DENUNCIA_DECIDIDA" in acoes


def test_so_decide_estado_aberto_e_valida_entrada(client, cenario):
    assert _decidir(client, cenario, "DESCARTAR").status_code == 200
    segunda = _decidir(client, cenario, "BLOQUEAR")
    assert segunda.status_code == 409  # nada aberto: nao reabre nem bloqueia
    assert dict(_estado(client, cenario))["estado_moderacao"] == "LIBERADO"
    assert _decidir(client, cenario, "BLOQUEAR", "abc").status_code == 422
    assert _decidir(client, cenario, "APAGAR").status_code == 422
    falso = client.post("/api/admin/anuncios/00000000-0000-0000-0000-000000000000/denuncias/decisao",
                        headers=cenario["admin"]["headers"], json={"acao": "BLOQUEAR", "motivo": MOTIVO})
    assert falso.status_code == 404


def test_falha_no_meio_desfaz_tudo(client, cenario, monkeypatch):
    def quebrar(*a, **k):
        raise RuntimeError("falha ao notificar")
    monkeypatch.setattr(svc, "notificar", quebrar)
    with pytest.raises(RuntimeError):
        _decidir(client, cenario, "BLOQUEAR")
    assert dict(_estado(client, cenario)) == {"estado_comercial": "ATIVO", "estado_moderacao": "LIBERADO"}
    assert _status(client, cenario) == ["PENDENTE", "PENDENTE"]
    assert not client.db.execute("SELECT 1 FROM safradireta.evento_auditoria WHERE acao = 'ADMIN_DENUNCIA_DECIDIDA' "
                                 "AND entidade_id = %s", (cenario["anuncio"]["id"],)).fetchone()


def test_admin_rebaixado_nao_decide(client, cenario):
    cid = client.get("/api/auth/me", headers=cenario["admin"]["headers"]).json()["conta"]["id"]
    client.db.execute("UPDATE safradireta.conta SET estado = 'SUSPENSA' WHERE id = %s", (cid,))
    assert _decidir(client, cenario).status_code in (401, 403)
    assert _status(client, cenario) == ["PENDENTE", "PENDENTE"]

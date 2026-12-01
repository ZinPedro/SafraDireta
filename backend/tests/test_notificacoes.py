"""US-031: central de notificacoes e pendencias, com banco real."""
from io import BytesIO
from uuid import uuid4

import pytest
from PIL import Image

from app.services import notificacao_service


def _id(client, conta):
    return client.get("/api/auth/me", headers=conta["headers"]).json()["conta"]["id"]


def _criar(client, conta_id, tipo="CHAT_MESSAGE", titulo="t", chave=None, link="/negociacoes/x"):
    notificacao_service.notificar(client.db, conta_id, tipo, titulo, "m", link, chave or str(uuid4()))


def _listar(client, conta, **params):
    return client.get("/api/notificacoes", headers=conta["headers"], params=params)


def test_exige_login(client):
    assert client.get("/api/notificacoes").status_code == 401
    assert client.get("/api/notificacoes/nao-lidas").status_code == 401
    assert client.post("/api/notificacoes/lidas").status_code == 401
    assert client.post(f"/api/notificacoes/{uuid4()}/lida").status_code == 401


def test_lista_so_as_proprias_em_ordem_e_com_formato(client, criar_pf):
    a, b = criar_pf(), criar_pf()
    ida, idb = _id(client, a), _id(client, b)
    for i in range(3):
        client.db.execute(
            """INSERT INTO safradireta.notificacao (conta_id, tipo, titulo, mensagem, link_destino, criado_em)
               VALUES (%s, 'CHAT_MESSAGE', %s, 'm', '/negociacoes/x', clock_timestamp())""",
            (ida, f"n{i}"),
        )
    _criar(client, idb)
    r = _listar(client, a)
    assert r.status_code == 200
    d = r.json()
    assert [n["titulo"] for n in d["itens"]] == ["n2", "n1", "n0"]
    assert d["total"] == 3 and d["naoLidas"] == 3 and d["pagina"] == 1
    n = d["itens"][0]
    assert set(n) == {"id", "tipo", "titulo", "mensagem", "linkDestino", "lida", "lidaEm", "criadoEm"}
    assert n["lida"] is False and n["lidaEm"] is None and n["linkDestino"] == "/negociacoes/x"
    assert _listar(client, b).json()["total"] == 1


def test_filtros_e_paginacao(client, criar_pf):
    conta = criar_pf()
    cid = _id(client, conta)
    for tipo in ["CHAT_MESSAGE", "CHAT_MESSAGE", "DOCUMENT_REQUEST", "FAVORITE_PAUSED"]:
        _criar(client, cid, tipo, link="/favoritos")
    lida = _listar(client, conta).json()["itens"][0]["id"]
    assert client.post(f"/api/notificacoes/{lida}/lida", headers=conta["headers"]).status_code == 200

    assert _listar(client, conta, filtro="TODAS").json()["total"] == 4
    assert _listar(client, conta, filtro="NAO_LIDAS").json()["total"] == 3
    assert _listar(client, conta, filtro="NEGOCIACOES").json()["total"] == 2
    d = _listar(client, conta, filtro="LOTES_DOCUMENTOS").json()
    assert d["total"] == 2 and {n["tipo"] for n in d["itens"]} == {"DOCUMENT_REQUEST", "FAVORITE_PAUSED"}
    # naoLidas e geral, nao depende do filtro
    assert d["naoLidas"] == 3

    p = _listar(client, conta, tamanho=3, pagina=2).json()
    assert len(p["itens"]) == 1 and p["total"] == 4
    assert _listar(client, conta, filtro="INVENTADO").status_code == 422
    assert _listar(client, conta, tamanho=0).status_code == 422
    assert _listar(client, conta, tamanho=51).status_code == 422
    assert _listar(client, conta, pagina=0).status_code == 422


def test_marcar_uma_como_lida_e_idempotente(client, criar_pf):
    conta = criar_pf()
    cid = _id(client, conta)
    _criar(client, cid)
    _criar(client, cid)
    nid = _listar(client, conta).json()["itens"][0]["id"]
    assert client.get("/api/notificacoes/nao-lidas", headers=conta["headers"]).json() == {"naoLidas": 2}

    r = client.post(f"/api/notificacoes/{nid}/lida", headers=conta["headers"])
    assert r.status_code == 200
    primeiro = r.json()
    assert primeiro["lida"] is True and primeiro["lidaEm"] and primeiro["naoLidas"] == 1
    # lida_em fixo: marcar de novo nao muda a primeira data
    client.db.execute(
        "UPDATE safradireta.notificacao SET lida_em = lida_em - interval '1 hour' WHERE id = %s", (nid,))
    antes = client.db.execute("SELECT lida_em FROM safradireta.notificacao WHERE id = %s", (nid,)).fetchone()
    r2 = client.post(f"/api/notificacoes/{nid}/lida", headers=conta["headers"])
    assert r2.status_code == 200
    depois = client.db.execute("SELECT lida_em FROM safradireta.notificacao WHERE id = %s", (nid,)).fetchone()
    assert antes["lida_em"] == depois["lida_em"]
    assert client.get("/api/notificacoes/nao-lidas", headers=conta["headers"]).json() == {"naoLidas": 1}


def test_nao_le_nem_altera_notificacao_de_outra_conta(client, criar_pf):
    dona, intruso = criar_pf(), criar_pf()
    _criar(client, _id(client, dona))
    nid = _listar(client, dona).json()["itens"][0]["id"]
    assert client.post(f"/api/notificacoes/{nid}/lida", headers=intruso["headers"]).status_code == 404
    assert client.post(f"/api/notificacoes/{uuid4()}/lida", headers=dona["headers"]).status_code == 404
    assert client.post("/api/notificacoes/nao-e-uuid/lida", headers=dona["headers"]).status_code == 422
    assert _listar(client, dona).json()["naoLidas"] == 1
    client.post("/api/notificacoes/lidas", headers=intruso["headers"])
    assert _listar(client, dona).json()["naoLidas"] == 1


def test_marcar_todas(client, criar_pf):
    a, b = criar_pf(), criar_pf()
    for _ in range(3):
        _criar(client, _id(client, a))
    _criar(client, _id(client, b))
    r = client.post("/api/notificacoes/lidas", headers=a["headers"])
    assert r.json() == {"marcadas": 3, "naoLidas": 0}
    assert client.post("/api/notificacoes/lidas", headers=a["headers"]).json()["marcadas"] == 0
    assert _listar(client, b).json()["naoLidas"] == 1


def test_ler_notificacao_nao_marca_mensagens_como_lidas(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    anuncio = criar_anuncio(vendedor)
    comprador = criar_pf()
    conv = client.post(f"/api/anuncios/{anuncio['id']}/conversas", headers=comprador["headers"]).json()["id"]
    client.post(f"/api/conversas/{conv}/mensagens", headers=comprador["headers"], json={"texto": "oi"})
    n = _listar(client, vendedor).json()["itens"][0]
    assert n["tipo"] == "CHAT_MESSAGE" and n["linkDestino"] == f"/negociacoes/{conv}"
    client.post(f"/api/notificacoes/{n['id']}/lida", headers=vendedor["headers"])
    assert client.get(f"/api/conversas/{conv}", headers=vendedor["headers"]).json()["naoLidas"] == 1


def _png():
    b = BytesIO()
    Image.new("RGB", (4, 4)).save(b, "PNG")
    return b.getvalue()


def test_fluxo_de_documentos_gera_pendencia_e_respostas(
    client, criar_vendedor, criar_pf, criar_anuncio, monkeypatch, tmp_path
):
    from app.services import midia_service

    monkeypatch.setattr(midia_service, "pasta_uploads", lambda: tmp_path)
    vendedor = criar_vendedor()
    comprador = criar_pf(nome="Joao Comprador")
    anuncio = criar_anuncio(vendedor)
    rota = f"/api/anuncios/{anuncio['id']}/documentos"
    client.post(rota, headers=vendedor["headers"], data={"tipo": "GTA"}, files={"arquivo": ("g.png", _png(), "image/png")})

    pedido = client.post(f"{rota}/solicitar", headers=comprador["headers"], json={"mensagem": "Posso ver?"}).json()
    # repetir a solicitacao nao duplica a pendencia
    client.post(f"{rota}/solicitar", headers=comprador["headers"], json={"mensagem": "Posso ver?"})
    pend = _listar(client, vendedor, filtro="LOTES_DOCUMENTOS").json()["itens"]
    assert len(pend) == 1
    assert pend[0]["tipo"] == "DOCUMENT_REQUEST"
    assert "Joao Comprador" in pend[0]["mensagem"]
    assert pend[0]["linkDestino"] == f"/anuncios/{anuncio['id']}#heading-documentacao"
    assert _listar(client, comprador).json()["total"] == 0

    decisao = f"/api/documentos/solicitacoes/{pedido['id']}"
    assert client.patch(decisao, headers=vendedor["headers"], json={"status": "APROVADO"}).status_code == 200
    resp = _listar(client, comprador).json()["itens"]
    assert [n["tipo"] for n in resp] == ["DOCUMENT_APPROVED"]


def test_recusa_gera_aviso_de_rejeicao(client, criar_vendedor, criar_pf, criar_anuncio, monkeypatch, tmp_path):
    from app.services import midia_service

    monkeypatch.setattr(midia_service, "pasta_uploads", lambda: tmp_path)
    vendedor, comprador = criar_vendedor(), criar_pf()
    anuncio = criar_anuncio(vendedor)
    rota = f"/api/anuncios/{anuncio['id']}/documentos"
    client.post(rota, headers=vendedor["headers"], data={"tipo": "GTA"}, files={"arquivo": ("g.png", _png(), "image/png")})
    pedido = client.post(f"{rota}/solicitar", headers=comprador["headers"], json={"mensagem": "Posso?"}).json()
    r = client.patch(f"/api/documentos/solicitacoes/{pedido['id']}", headers=vendedor["headers"],
                     json={"status": "RECUSADO", "motivo_recusa": "Sem contexto"})
    assert r.status_code == 200, r.text
    assert [n["tipo"] for n in _listar(client, comprador).json()["itens"]] == ["DOCUMENT_REJECTED"]


def test_pausar_e_encerrar_avisam_quem_favoritou(client, criar_vendedor, criar_pf, criar_anuncio):
    vendedor = criar_vendedor()
    fa, fb, nao_fav = criar_pf(), criar_pf(), criar_pf()
    anuncio = criar_anuncio(vendedor)
    rota = f"/api/anuncios/{anuncio['id']}"
    for c in (fa, fb):
        assert client.post(f"{rota}/favoritar", headers=c["headers"]).status_code == 204
    # o dono tambem favoritou o proprio lote: nao se avisa
    client.db.execute(
        "INSERT INTO safradireta.favorito_anuncio (conta_id, anuncio_id) VALUES (%s, %s)",
        (vendedor["id"], anuncio["id"]))

    assert client.post(f"/api/vendedor/anuncios/{anuncio['id']}/pausar", headers=vendedor["headers"]).status_code == 200
    for c in (fa, fb):
        itens = _listar(client, c).json()["itens"]
        assert [n["tipo"] for n in itens] == ["FAVORITE_PAUSED"]
        assert itens[0]["linkDestino"] == "/favoritos"
    assert _listar(client, nao_fav).json()["total"] == 0
    assert _listar(client, vendedor).json()["total"] == 0

    # reativar nao avisa; pausar de novo gera novo aviso (evento novo)
    client.post(f"/api/vendedor/anuncios/{anuncio['id']}/reativar", headers=vendedor["headers"])
    assert _listar(client, fa).json()["total"] == 1
    client.post(f"/api/vendedor/anuncios/{anuncio['id']}/pausar", headers=vendedor["headers"])
    assert _listar(client, fa).json()["total"] == 2

    r = client.patch(f"{rota}/status", headers=vendedor["headers"],
                     json={"status": "VENDIDO", "motivo": "VENDA_EXTERNA"})
    assert r.status_code == 200, r.text
    tipos = [n["tipo"] for n in _listar(client, fb).json()["itens"]]
    assert tipos[0] == "FAVORITE_CLOSED" and len(tipos) == 3
    assert "vendido" in _listar(client, fb).json()["itens"][0]["titulo"]


def test_link_aceita_ancora_e_recusa_externo(client, criar_pf):
    cid = _id(client, criar_pf())
    notificacao_service.notificar(client.db, cid, "DOCUMENT_REQUEST", "t", "m", "/anuncios/abc#heading-documentacao")
    for ruim in ["//evil.com", "https://evil.com", "javascript:alert(1)", "/a b", "/x#y#z"]:
        with pytest.raises(ValueError):
            notificacao_service.notificar(client.db, cid, "CHAT_MESSAGE", "t", "m", ruim)

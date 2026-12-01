"""US-029: mensagens e notificacao do destinatario, com banco real."""
from uuid import uuid4

import pytest

from app.services import notificacao_service


def _cenario(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    anuncio = criar_anuncio(vendedor)
    comprador = criar_pf(nome="Joao Comprador")
    r = client.post(f"/api/anuncios/{anuncio['id']}/conversas", headers=comprador["headers"])
    assert r.status_code == 201, r.text
    return vendedor, anuncio, comprador, r.json()["id"]


def _enviar(client, conta, conversa_id, texto="Ola", **extra):
    return client.post(
        f"/api/conversas/{conversa_id}/mensagens", headers=conta["headers"], json={"texto": texto, **extra}
    )


def _notificacoes(client, conta_id=None):
    sql = "SELECT * FROM safradireta.notificacao"
    if conta_id:
        return client.db.execute(sql + " WHERE conta_id = %s", (conta_id,)).fetchall()
    return client.db.execute(sql).fetchall()


def _id(client, conta):
    return client.get("/api/auth/me", headers=conta["headers"]).json()["conta"]["id"]


def test_comprador_envia_e_vendedor_e_notificado(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor, anuncio, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    r = _enviar(client, comprador, conv, "  Ainda disponivel?  ")
    assert r.status_code == 201, r.text
    m = r.json()
    assert m["texto"] == "Ainda disponivel?"
    assert m["remetenteId"] == _id(client, comprador)
    assert m["remetenteNome"] == "Joao Comprador"
    assert m["lida"] is False and m["anexos"] == []

    para_vendedor = _notificacoes(client, vendedor["id"])
    assert len(para_vendedor) == 1
    n = para_vendedor[0]
    assert n["tipo"] == "CHAT_MESSAGE"
    assert n["link_destino"] == f"/negociacoes/{conv}"
    assert n["chave_evento"] == f"mensagem:{m['id']}"
    assert n["lida_em"] is None
    assert "Joao Comprador" in n["titulo"]
    assert _notificacoes(client, _id(client, comprador)) == []


def test_vendedor_responde_e_comprador_e_notificado(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor, _, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    r = _enviar(client, vendedor, conv, "Sim, disponivel.")
    assert r.status_code == 201
    assert len(_notificacoes(client, _id(client, comprador))) == 1
    assert _notificacoes(client, vendedor["id"]) == []


def test_remetente_do_corpo_e_ignorado(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor, _, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    r = _enviar(client, comprador, conv, "oi", remetenteId=vendedor["id"], conversaId=str(uuid4()))
    assert r.status_code == 201
    assert r.json()["remetenteId"] == _id(client, comprador)


@pytest.mark.parametrize("texto", ["", "   ", None])
def test_texto_vazio_422(client, criar_pf, criar_vendedor, criar_anuncio, texto):
    _, _, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    r = _enviar(client, comprador, conv, texto)
    assert r.status_code == 422
    assert "texto" in r.json()["erro"]["campos"]


def test_limite_2000(client, criar_pf, criar_vendedor, criar_anuncio):
    _, _, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    assert _enviar(client, comprador, conv, "a" * 2000).status_code == 201
    assert _enviar(client, comprador, conv, "a" * 2001).status_code == 422


def test_nao_participante_404_e_sem_token_401(client, criar_pf, criar_vendedor, criar_anuncio):
    _, _, _, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    intruso = criar_pf(nome="Intruso")
    assert _enviar(client, intruso, conv).status_code == 404
    assert client.get(f"/api/conversas/{conv}/mensagens", headers=intruso["headers"]).status_code == 404
    assert client.post(f"/api/conversas/{conv}/lidas", headers=intruso["headers"]).status_code == 404
    assert client.post(f"/api/conversas/{conv}/mensagens", json={"texto": "x"}).status_code == 401
    assert _notificacoes(client) == []


def test_reenvio_com_mesmo_id_e_idempotente(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor, _, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    mid = str(uuid4())
    a = _enviar(client, comprador, conv, "oi", id=mid)
    b = _enviar(client, comprador, conv, "oi", id=mid)
    assert (a.status_code, b.status_code) == (201, 200)
    assert a.json()["id"] == b.json()["id"] == mid
    n = client.db.execute("SELECT count(*) AS n FROM safradireta.mensagem WHERE id = %s", (mid,)).fetchone()["n"]
    assert n == 1
    assert len(_notificacoes(client, vendedor["id"])) == 1


def test_mesmo_id_com_outro_texto_ou_conversa_409(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor, _, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    mid = str(uuid4())
    assert _enviar(client, comprador, conv, "oi", id=mid).status_code == 201
    assert _enviar(client, comprador, conv, "outro texto", id=mid).status_code == 409
    # outro remetente tentando reaproveitar o id
    assert _enviar(client, vendedor, conv, "oi", id=mid).status_code == 409


@pytest.mark.parametrize("estado", ["VENDIDO", "CANCELADO"])
def test_anuncio_encerrado_bloqueia_envio_mas_permite_leitura(
    client, criar_pf, criar_vendedor, criar_anuncio, estado
):
    vendedor, anuncio, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    assert _enviar(client, comprador, conv, "antes").status_code == 201
    client.db.execute(
        "UPDATE safradireta.anuncio SET estado_comercial = %s, "
        "vendido_em = CASE WHEN %s = 'VENDIDO' THEN now() END, "
        "origem_encerramento = CASE WHEN %s = 'VENDIDO' THEN 'MANUAL' END WHERE id = %s",
        (estado, estado, estado, anuncio["id"]),
    )
    assert _enviar(client, comprador, conv, "depois").status_code == 409
    r = client.get(f"/api/conversas/{conv}/mensagens", headers=comprador["headers"])
    assert r.status_code == 200 and len(r.json()["itens"]) == 1


def test_anuncio_pausado_permite_envio(client, criar_pf, criar_vendedor, criar_anuncio):
    _, anuncio, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    client.db.execute("UPDATE safradireta.anuncio SET estado_comercial = 'PAUSADO' WHERE id = %s", (anuncio["id"],))
    assert _enviar(client, comprador, conv, "ainda quero").status_code == 201


def _muitas(client, comprador, vendedor, conv, n):
    ids = []
    for i in range(n):
        quem = comprador if i % 2 == 0 else vendedor
        ids.append(_enviar(client, quem, conv, f"msg {i}").json()["id"])
    return ids


def test_listagem_ordem_e_paginacao(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor, _, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    ids = _muitas(client, comprador, vendedor, conv, 5)
    url = f"/api/conversas/{conv}/mensagens"

    r = client.get(url, headers=comprador["headers"]).json()
    assert [m["id"] for m in r["itens"]] == ids
    assert r["temMaisAntigas"] is False and r["temMaisRecentes"] is False

    r = client.get(url, params={"limite": 2}, headers=comprador["headers"]).json()
    assert [m["id"] for m in r["itens"]] == ids[3:]
    assert r["temMaisAntigas"] is True

    r = client.get(url, params={"limite": 2, "antes": ids[3]}, headers=comprador["headers"]).json()
    assert [m["id"] for m in r["itens"]] == ids[1:3]
    assert r["temMaisAntigas"] is True and r["temMaisRecentes"] is True

    r = client.get(url, params={"depois": ids[2]}, headers=comprador["headers"]).json()
    assert [m["id"] for m in r["itens"]] == ids[3:]
    assert r["temMaisRecentes"] is False

    r = client.get(url, params={"depois": ids[0], "limite": 2}, headers=comprador["headers"]).json()
    assert [m["id"] for m in r["itens"]] == ids[1:3]
    assert r["temMaisRecentes"] is True


def test_cursores_invalidos(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor, anuncio, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    mid = _enviar(client, comprador, conv, "a").json()["id"]
    url = f"/api/conversas/{conv}/mensagens"
    assert client.get(url, params={"antes": mid, "depois": mid}, headers=comprador["headers"]).status_code == 422
    assert client.get(url, params={"antes": str(uuid4())}, headers=comprador["headers"]).status_code == 404
    # mensagem de outra conversa nao serve de cursor
    outro = criar_pf(nome="Outro")
    outra = client.post(f"/api/anuncios/{anuncio['id']}/conversas", headers=outro["headers"]).json()["id"]
    alheia = _enviar(client, outro, outra, "x").json()["id"]
    assert client.get(url, params={"antes": alheia}, headers=comprador["headers"]).status_code == 404
    assert client.get(url, params={"limite": 0}, headers=comprador["headers"]).status_code == 422


def test_marcar_lidas(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor, _, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    _enviar(client, comprador, conv, "1")
    _enviar(client, comprador, conv, "2")
    _enviar(client, vendedor, conv, "minha")

    # listar nao marca como lido
    client.get(f"/api/conversas/{conv}/mensagens", headers=vendedor["headers"])
    assert client.get(f"/api/conversas/{conv}", headers=vendedor["headers"]).json()["naoLidas"] == 2

    r = client.post(f"/api/conversas/{conv}/lidas", headers=vendedor["headers"])
    assert r.status_code == 200 and r.json() == {"marcadas": 2}
    assert client.get(f"/api/conversas/{conv}", headers=vendedor["headers"]).json()["naoLidas"] == 0
    assert client.post(f"/api/conversas/{conv}/lidas", headers=vendedor["headers"]).json() == {"marcadas": 0}

    # a mensagem do proprio vendedor continua nao lida para o comprador
    assert client.get(f"/api/conversas/{conv}", headers=comprador["headers"]).json()["naoLidas"] == 1
    msgs = client.get(f"/api/conversas/{conv}/mensagens", headers=comprador["headers"]).json()["itens"]
    assert [m["lida"] for m in msgs] == [True, True, False]
    # ler a mensagem nao marca a notificacao como lida
    assert all(n["lida_em"] is None for n in _notificacoes(client, vendedor["id"]))


def test_primeira_mensagem_junto_com_a_conversa(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    anuncio = criar_anuncio(vendedor)
    comprador = criar_pf()
    mid = str(uuid4())
    url = f"/api/anuncios/{anuncio['id']}/conversas"

    r = client.post(url, headers=comprador["headers"], json={"id": mid, "texto": "Bom dia"})
    assert r.status_code == 201, r.text
    assert r.json()["mensagem"]["id"] == mid
    assert r.json()["ultimaMensagem"]["texto"] == "Bom dia"

    r2 = client.post(url, headers=comprador["headers"], json={"id": mid, "texto": "Bom dia"})
    assert r2.status_code == 200
    assert client.db.execute(
        "SELECT count(*) AS n FROM safradireta.mensagem WHERE id = %s", (mid,)
    ).fetchone()["n"] == 1
    assert len(_notificacoes(client, vendedor["id"])) == 1


def test_primeira_mensagem_invalida_nao_cria_conversa(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    anuncio = criar_anuncio(vendedor)
    comprador = criar_pf()
    r = client.post(
        f"/api/anuncios/{anuncio['id']}/conversas", headers=comprador["headers"], json={"texto": "a" * 2001}
    )
    assert r.status_code == 422
    n = client.db.execute("SELECT count(*) AS n FROM safradireta.conversa WHERE anuncio_id = %s", (anuncio["id"],))
    assert n.fetchone()["n"] == 0


def test_iniciar_sem_corpo_continua_funcionando(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    anuncio = criar_anuncio(vendedor)
    comprador = criar_pf()
    r = client.post(f"/api/anuncios/{anuncio['id']}/conversas", headers=comprador["headers"], json={})
    assert r.status_code == 201 and "mensagem" not in r.json()


def test_notificacao_service_valida_tipo_e_link(client, criar_pf):
    conta = _id(client, criar_pf())
    for tipo, link in [("INVENTADO", "/ok"), ("CHAT_MESSAGE", "//evil.com"),
                       ("CHAT_MESSAGE", "http://x.com"), ("CHAT_MESSAGE", "javascript:alert(1)"),
                       ("CHAT_MESSAGE", "")]:
        with pytest.raises(ValueError):
            notificacao_service.notificar(client.db, conta, tipo, "t", "m", link)


def test_notificacao_service_deduplica_por_chave(client, criar_pf):
    conta = _id(client, criar_pf())
    f = lambda chave: notificacao_service.notificar(client.db, conta, "CHAT_MESSAGE", "t", "m", "/negociacoes/x", chave)
    assert f("k:1") is True
    assert f("k:1") is False
    assert f("k:2") is True
    # sem chave, o banco aceita repeticao
    assert f(None) is True and f(None) is True
    assert len(_notificacoes(client, conta)) == 4


def test_resumo_nao_expoe_texto_longo(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor, _, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    _enviar(client, comprador, conv, "x" * 1500)
    n = _notificacoes(client, vendedor["id"])[0]
    assert len(n["mensagem"]) <= 240 and len(n["titulo"]) <= 120

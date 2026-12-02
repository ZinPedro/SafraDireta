"""US-028: iniciar conversa sobre um anuncio, com banco real."""
from uuid import uuid4


def _id(client, conta):
    return client.get("/api/auth/me", headers=conta["headers"]).json()["conta"]["id"]


def _contar(client, anuncio_id=None):
    if anuncio_id:
        return client.db.execute(
            "SELECT count(*) AS n FROM safradireta.conversa WHERE anuncio_id = %s", (anuncio_id,)
        ).fetchone()["n"]
    return client.db.execute("SELECT count(*) AS n FROM safradireta.conversa").fetchone()["n"]


def _mensagem(client, conversa_id, remetente_id, texto, lida=False):
    # clock_timestamp(): dentro da transacao do teste now() seria igual para todas as mensagens
    client.db.execute(
        "INSERT INTO safradireta.mensagem (conversa_id, remetente_id, texto, criado_em, lida_em) "
        "VALUES (%s, %s, %s, clock_timestamp(), CASE WHEN %s THEN now() END)",
        (conversa_id, remetente_id, texto, lida),
    )


def _iniciar(client, comprador, anuncio):
    return client.post(f"/api/anuncios/{anuncio['id']}/conversas", headers=comprador["headers"])


def test_inicia_conversa_com_participantes_corretos(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    anuncio = criar_anuncio(vendedor)
    comprador = criar_pf(nome="Joao Comprador")

    r = _iniciar(client, comprador, anuncio)

    assert r.status_code == 201, r.text
    c = r.json()
    assert c["anuncio"]["id"] == anuncio["id"]
    assert c["anuncio"]["titulo"] == anuncio["titulo"]
    assert c["anuncio"]["categoria"] == "ANIMAL"
    assert c["comprador"]["id"] == _id(client, comprador)
    assert c["comprador"]["nome"] == "Joao Comprador"
    assert c["vendedor"]["id"] == vendedor["id"]
    assert c["meuPapel"] == "COMPRADOR"
    assert c["ultimaMensagem"] is None
    assert c["naoLidas"] == 0
    # o banco guarda so os ids; nada do anuncio foi copiado
    linha = client.db.execute(
        "SELECT comprador_id, vendedor_id FROM safradireta.conversa WHERE id = %s", (c["id"],)
    ).fetchone()
    assert str(linha["vendedor_id"]) == vendedor["id"]


def test_nao_cria_conversa_duplicada(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    anuncio = criar_anuncio(vendedor)
    comprador = criar_pf()

    primeira = _iniciar(client, comprador, anuncio)
    segunda = _iniciar(client, comprador, anuncio)

    assert primeira.status_code == 201
    assert segunda.status_code == 200
    assert segunda.json()["id"] == primeira.json()["id"]
    assert _contar(client, anuncio["id"]) == 1


def test_compradores_diferentes_tem_conversas_separadas(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    anuncio = criar_anuncio(vendedor)

    a = _iniciar(client, criar_pf(), anuncio).json()
    b = _iniciar(client, criar_pf(), anuncio).json()

    assert a["id"] != b["id"]
    assert _contar(client, anuncio["id"]) == 2


def test_cliente_nao_escolhe_comprador_nem_vendedor(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    outro = criar_vendedor()
    anuncio = criar_anuncio(vendedor)
    comprador = criar_pf()

    r = client.post(
        f"/api/anuncios/{anuncio['id']}/conversas", headers=comprador["headers"],
        json={"vendedorId": outro["id"], "compradorId": outro["id"]},
    )

    assert r.status_code == 201
    assert r.json()["vendedor"]["id"] == vendedor["id"]
    assert r.json()["comprador"]["id"] == _id(client, comprador)


def test_dono_nao_conversa_no_proprio_anuncio(client, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    anuncio = criar_anuncio(vendedor)

    r = _iniciar(client, vendedor, anuncio)

    assert r.status_code == 403
    assert _contar(client, anuncio["id"]) == 0


def test_exige_login(client, criar_vendedor, criar_anuncio):
    anuncio = criar_anuncio(criar_vendedor())

    assert client.post(f"/api/anuncios/{anuncio['id']}/conversas").status_code == 401
    assert client.get("/api/conversas").status_code == 401
    assert client.get(f"/api/conversas/{uuid4()}").status_code == 401


def test_conta_administrativa_nao_conversa(client, criar_pf, criar_vendedor, criar_anuncio):
    anuncio = criar_anuncio(criar_vendedor())
    admin = criar_pf()
    client.db.execute("UPDATE safradireta.conta SET tipo = 'ADMIN' WHERE id = %s", (_id(client, admin),))

    assert _iniciar(client, admin, anuncio).status_code == 403


def test_anuncio_inexistente_ou_fora_do_ar_nao_abre_conversa(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    anuncio = criar_anuncio(vendedor)
    comprador = criar_pf()

    r = client.post(f"/api/anuncios/{uuid4()}/conversas", headers=comprador["headers"])
    assert r.status_code == 404

    client.db.execute("UPDATE safradireta.anuncio SET estado_comercial = 'PAUSADO' WHERE id = %s", (anuncio["id"],))
    assert _iniciar(client, comprador, anuncio).status_code == 404
    assert _contar(client, anuncio["id"]) == 0


def test_anuncio_bloqueado_pela_moderacao_nao_abre_conversa(client, criar_pf, criar_vendedor, criar_anuncio):
    anuncio = criar_anuncio(criar_vendedor())
    client.db.execute(
        "UPDATE safradireta.anuncio SET estado_moderacao = 'BLOQUEADO' WHERE id = %s", (anuncio["id"],)
    )

    assert _iniciar(client, criar_pf(), anuncio).status_code == 404


def test_vendedor_suspenso_nao_recebe_conversa_nova(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    anuncio = criar_anuncio(vendedor)
    client.db.execute("UPDATE safradireta.conta SET estado = 'SUSPENSA' WHERE id = %s", (vendedor["id"],))

    assert _iniciar(client, criar_pf(), anuncio).status_code == 404


def test_conversa_existente_continua_acessivel_se_anuncio_sair_do_ar(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    anuncio = criar_anuncio(vendedor)
    comprador = criar_pf()
    criada = _iniciar(client, comprador, anuncio).json()

    client.db.execute("UPDATE safradireta.anuncio SET estado_comercial = 'PAUSADO' WHERE id = %s", (anuncio["id"],))

    de_novo = _iniciar(client, comprador, anuncio)
    assert de_novo.status_code == 200
    assert de_novo.json()["id"] == criada["id"]
    assert de_novo.json()["anuncio"]["estadoComercial"] == "PAUSADO"
    assert client.get(f"/api/conversas/{criada['id']}", headers=vendedor["headers"]).status_code == 200


def test_acesso_restrito_aos_participantes(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    anuncio = criar_anuncio(vendedor)
    comprador = criar_pf()
    intruso = criar_pf()
    conversa = _iniciar(client, comprador, anuncio).json()

    ok_comprador = client.get(f"/api/conversas/{conversa['id']}", headers=comprador["headers"])
    ok_vendedor = client.get(f"/api/conversas/{conversa['id']}", headers=vendedor["headers"])
    negado = client.get(f"/api/conversas/{conversa['id']}", headers=intruso["headers"])

    assert ok_comprador.status_code == 200 and ok_comprador.json()["meuPapel"] == "COMPRADOR"
    assert ok_vendedor.status_code == 200 and ok_vendedor.json()["meuPapel"] == "VENDEDOR"
    assert negado.status_code == 404
    assert client.get(f"/api/conversas/{uuid4()}", headers=comprador["headers"]).status_code == 404
    assert client.get("/api/conversas/nao-e-uuid", headers=comprador["headers"]).status_code == 422
    assert client.get("/api/conversas", headers=intruso["headers"]).json()["total"] == 0


def test_minha_conversa_no_anuncio(client, criar_pf, criar_vendedor, criar_anuncio):
    anuncio = criar_anuncio(criar_vendedor())
    comprador = criar_pf()
    outro = criar_pf()
    url = f"/api/anuncios/{anuncio['id']}/conversa"

    assert client.get(url, headers=comprador["headers"]).status_code == 404
    criada = _iniciar(client, comprador, anuncio).json()

    assert client.get(url, headers=comprador["headers"]).json()["id"] == criada["id"]
    assert client.get(url, headers=outro["headers"]).status_code == 404


def test_lista_ordenada_por_atividade_com_paginacao(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    comprador = criar_pf()
    ids = []
    for _ in range(3):
        ids.append(_iniciar(client, comprador, criar_anuncio(vendedor)).json()["id"])
    # a primeira conversa ganha atividade e sobe para o topo
    client.db.execute(
        "UPDATE safradireta.conversa SET atualizado_em = now() + interval '1 hour' WHERE id = %s", (ids[0],)
    )

    r = client.get("/api/conversas", headers=comprador["headers"])
    assert r.status_code == 200
    assert r.json()["total"] == 3
    assert [i["id"] for i in r.json()["itens"]][0] == ids[0]

    pagina1 = client.get("/api/conversas", params={"tamanho": 2}, headers=comprador["headers"]).json()
    pagina2 = client.get("/api/conversas", params={"tamanho": 2, "pagina": 2}, headers=comprador["headers"]).json()
    assert len(pagina1["itens"]) == 2 and len(pagina2["itens"]) == 1
    assert {i["id"] for i in pagina1["itens"] + pagina2["itens"]} == set(ids)

    # o vendedor ve as tres como VENDEDOR
    do_vendedor = client.get("/api/conversas", headers=vendedor["headers"]).json()
    assert do_vendedor["total"] == 3
    assert {i["meuPapel"] for i in do_vendedor["itens"]} == {"VENDEDOR"}


def test_lista_mostra_ultima_mensagem_e_nao_lidas(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    comprador = criar_pf()
    conversa = _iniciar(client, comprador, criar_anuncio(vendedor)).json()
    comprador_id = _id(client, comprador)
    _mensagem(client, conversa["id"], comprador_id, "Bom dia, ainda tem o lote?")
    _mensagem(client, conversa["id"], comprador_id, "Qual o prazo de retirada?")

    do_vendedor = client.get(f"/api/conversas/{conversa['id']}", headers=vendedor["headers"]).json()
    do_comprador = client.get(f"/api/conversas/{conversa['id']}", headers=comprador["headers"]).json()

    assert do_vendedor["naoLidas"] == 2
    assert do_comprador["naoLidas"] == 0  # o que eu mesmo enviei nao conta como nao lido
    assert do_vendedor["ultimaMensagem"]["texto"] == "Qual o prazo de retirada?"
    assert do_vendedor["ultimaMensagem"]["remetenteId"] == comprador_id
    assert do_vendedor["ultimaMensagem"]["temAnexo"] is False


def test_detalhe_publico_do_anuncio_traz_id_do_vendedor(client, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    anuncio = criar_anuncio(vendedor)

    d = client.get(f"/api/anuncios/{anuncio['id']}").json()

    assert d["vendedor"]["id"] == vendedor["id"]
    assert d["vendedor"]["nome"]
    assert "vendedorId" not in d
    # so dados publicos do vendedor
    assert set(d["vendedor"]) == {"id", "nome", "avatarUrl", "nomePropriedade", "seloVerificado"}

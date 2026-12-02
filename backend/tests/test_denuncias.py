"""US037: denunciar anuncio. A denuncia nao e publica e a aberta e unica por conta e anuncio."""
import re

import pytest


@pytest.fixture()
def lote(client, criar_vendedor, criar_anuncio):
    v = criar_vendedor()
    return v, criar_anuncio(v)


def _denunciar(client, usuario, anuncio, categoria="FOTOS_ENGANOSAS", descricao="", **extra):
    return client.post(f"/api/anuncios/{anuncio['id']}/denuncias", headers=usuario["headers"],
                       json={"categoria": categoria, "descricao": descricao, **extra})


def test_exige_login(client, lote):
    _, anuncio = lote
    r = client.post(f"/api/anuncios/{anuncio['id']}/denuncias", json={"categoria": "OUTRO"})
    assert r.status_code == 401


def test_cria_com_protocolo_e_nao_expoe_nada_publico(client, lote, criar_pf):
    v, anuncio = lote
    u = criar_pf()
    r = _denunciar(client, u, anuncio, "SUSPEITA_FRAUDE", "  pediu pagamento antecipado por pix  ")
    assert r.status_code == 201, r.text
    corpo = r.json()
    assert re.fullmatch(r"DEN-\d{4}-[0-9A-F]{8}", corpo["protocolo"]) and corpo["status"] == "PENDENTE"
    linha = client.db.execute("SELECT descricao, denunciante_id FROM safradireta.denuncia_anuncio WHERE id = %s",
                              (corpo["id"],)).fetchone()
    assert linha["descricao"] == "pediu pagamento antecipado por pix"  # sem espacos nas pontas
    # vendedor e visitantes nao enxergam a denuncia em nenhuma tela publica
    assert corpo["protocolo"] not in client.get(f"/api/anuncios/{anuncio['id']}").text
    assert corpo["protocolo"] not in client.get(f"/api/perfis/{v['id']}").text
    assert client.db.execute("SELECT 1 FROM safradireta.evento_auditoria WHERE acao = 'DENUNCIA_ANUNCIO_CRIADA' "
                             "AND entidade_id = %s", (anuncio["id"],)).fetchone()


def test_nao_denuncia_o_proprio_anuncio(client, lote):
    v, anuncio = lote
    assert _denunciar(client, v, anuncio).status_code == 403


def test_so_anuncio_ativo_e_liberado(client, lote, criar_pf):
    _, anuncio = lote
    u = criar_pf()
    client.db.execute("UPDATE safradireta.anuncio SET estado_moderacao = 'BLOQUEADO' WHERE id = %s", (anuncio["id"],))
    assert _denunciar(client, u, anuncio).status_code == 409
    client.db.execute("UPDATE safradireta.anuncio SET estado_moderacao = 'LIBERADO', estado_comercial = 'PAUSADO' "
                      "WHERE id = %s", (anuncio["id"],))
    assert _denunciar(client, u, anuncio).status_code == 409
    assert _denunciar(client, u, {"id": "00000000-0000-0000-0000-000000000000"}).status_code == 404


def test_uma_aberta_por_conta_e_anuncio_e_outra_conta_pode(client, lote, criar_pf):
    _, anuncio = lote
    a, b = criar_pf(), criar_pf()
    primeira = _denunciar(client, a, anuncio).json()
    dup = _denunciar(client, a, anuncio, "LOTE_JA_VENDIDO")
    assert dup.status_code == 409 and primeira["protocolo"] in dup.json()["erro"]["mensagem"]
    assert _denunciar(client, b, anuncio).status_code == 201
    assert client.get(f"/api/anuncios/{anuncio['id']}/denuncias/minha", headers=a["headers"]).json()["id"] == primeira["id"]


def test_apos_concluir_pode_denunciar_de_novo(client, lote, criar_pf):
    v, anuncio = lote
    u = criar_pf()
    d = _denunciar(client, u, anuncio).json()
    client.db.execute(
        """UPDATE safradireta.denuncia_anuncio SET status = 'IMPROCEDENTE', analisado_por = %s,
           analisado_em = now(), decisao_moderacao = 'Sem irregularidade.' WHERE id = %s""", (v["id"], d["id"]))
    assert client.get(f"/api/anuncios/{anuncio['id']}/denuncias/minha", headers=u["headers"]).json() is None
    assert _denunciar(client, u, anuncio).status_code == 201


@pytest.mark.parametrize("categoria", ["OUTRO", "SUSPEITA_FRAUDE"])
def test_fraude_e_outro_exigem_15_caracteres(client, lote, criar_pf, categoria):
    _, anuncio = lote
    u = criar_pf()
    curta = _denunciar(client, u, anuncio, categoria, "   catorze chars   ".strip()[:14])
    assert curta.status_code == 422 and "descricao" in curta.json()["erro"]["campos"]
    assert _denunciar(client, u, anuncio, categoria, "x" * 14 + "     ").status_code == 422  # espacos nao contam
    assert _denunciar(client, u, anuncio, categoria, "x" * 15).status_code == 201


def test_outros_motivos_aceitam_sem_descricao_e_limite_de_600(client, lote, criar_pf):
    _, anuncio = lote
    assert _denunciar(client, criar_pf(), anuncio, "CONTEUDO_INADEQUADO").status_code == 201
    assert _denunciar(client, criar_pf(), anuncio, "LOCALIZACAO_FALSA", "y" * 600).status_code == 201
    longa = _denunciar(client, criar_pf(), anuncio, "LOCALIZACAO_FALSA", "y" * 601)
    assert longa.status_code == 422 and "descricao" in longa.json()["erro"]["campos"]


def test_motivo_invalido_e_os_sete_do_front(client, lote, criar_pf):
    _, anuncio = lote
    assert _denunciar(client, criar_pf(), anuncio, "INVENTADO").status_code == 422
    for cat in ("SUSPEITA_FRAUDE", "FOTOS_ENGANOSAS", "LOTE_JA_VENDIDO", "LOCALIZACAO_FALSA",
                "DOCUMENTACAO_SUSPEITA", "CONTEUDO_INADEQUADO", "OUTRO"):
        assert _denunciar(client, criar_pf(), anuncio, cat, "descricao com mais de 15").status_code == 201

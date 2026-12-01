"""US-030: anexos no chat e link temporario assinado."""
import base64
from io import BytesIO
from uuid import uuid4

import pytest
from PIL import Image

from app.services import anexo_service


def _png(cor=(200, 30, 30)):
    b = BytesIO()
    Image.new("RGB", (8, 8), cor).save(b, "PNG")
    return b.getvalue()


PDF = b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF"


def _cenario(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor = criar_vendedor()
    anuncio = criar_anuncio(vendedor)
    comprador = criar_pf(nome="Joao Comprador")
    conv = client.post(f"/api/anuncios/{anuncio['id']}/conversas", headers=comprador["headers"]).json()["id"]
    return vendedor, anuncio, comprador, conv


def _enviar(client, conta, conv, arquivos, texto=None, **form):
    dados = dict(form)
    if texto is not None:
        dados["texto"] = texto
    return client.post(
        f"/api/conversas/{conv}/mensagens/anexos",
        headers=conta["headers"],
        data=dados,
        files=[("arquivos", a) for a in arquivos],
    )


def test_envia_imagem_e_pdf_com_texto(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor, _, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    r = _enviar(client, comprador, conv, [("foto.png", _png(), "image/png"), ("laudo.pdf", PDF, "application/pdf")], "Segue")
    assert r.status_code == 201, r.text
    m = r.json()
    assert m["texto"] == "Segue"
    assert [(a["nomeOriginal"], a["mimeType"], a["tipo"]) for a in m["anexos"]] == [
        ("foto.png", "image/png", "IMAGEM"), ("laudo.pdf", "application/pdf", "DOCUMENTO")]
    assert "url" not in m["anexos"][0] and "chaveStorage" not in str(m)
    n = client.db.execute(
        "SELECT * FROM safradireta.notificacao WHERE conta_id = %s", (vendedor["id"],)
    ).fetchall()
    assert len(n) == 1 and "2 anexos" in n[0]["mensagem"]


def test_so_anexo_sem_texto(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor, _, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    r = _enviar(client, comprador, conv, [("a.png", _png(), "image/png")])
    assert r.status_code == 201 and r.json()["texto"] == ""
    ult = client.get(f"/api/conversas/{conv}", headers=comprador["headers"]).json()["ultimaMensagem"]
    assert ult["temAnexo"] is True
    msgs = client.get(f"/api/conversas/{conv}/mensagens", headers=vendedor["headers"]).json()["itens"]
    assert len(msgs[0]["anexos"]) == 1


def test_sem_arquivo_ou_sem_nada_422(client, criar_pf, criar_vendedor, criar_anuncio):
    _, _, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    r = client.post(f"/api/conversas/{conv}/mensagens/anexos", headers=comprador["headers"], data={"texto": "oi"})
    assert r.status_code == 422


def test_tipo_e_decidido_pelo_conteudo(client, criar_pf, criar_vendedor, criar_anuncio):
    _, _, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    # extensao e content-type de imagem, conteudo de script
    r = _enviar(client, comprador, conv, [("foto.png", b"<script>alert(1)</script>", "image/png")])
    assert r.status_code == 422
    # imagem corrompida
    r = _enviar(client, comprador, conv, [("x.png", _png()[:20], "image/png")])
    assert r.status_code == 422
    # arquivo vazio
    assert _enviar(client, comprador, conv, [("v.png", b"", "image/png")]).status_code == 422
    # PDF falso (sem %%EOF)
    assert _enviar(client, comprador, conv, [("f.pdf", b"%PDF-1.4 quebrado", "application/pdf")]).status_code == 422
    n = client.db.execute(
        "SELECT count(*) AS n FROM safradireta.mensagem WHERE conversa_id = %s", (conv,)
    ).fetchone()["n"]
    assert n == 0


def test_limites_de_quantidade_e_tamanho(client, criar_pf, criar_vendedor, criar_anuncio):
    _, _, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    seis = [(f"{i}.png", _png((i, 0, 0)), "image/png") for i in range(6)]
    assert _enviar(client, comprador, conv, seis).status_code == 422
    cinco = seis[:5]
    assert _enviar(client, comprador, conv, cinco).status_code == 201
    grande = PDF[:-6] + b"0" * (anexo_service.MAX_TAMANHO + 10) + b"\n%%EOF"
    assert _enviar(client, comprador, conv, [("g.pdf", grande, "application/pdf")]).status_code == 422


def test_falha_nao_deixa_arquivo_nem_mensagem(client, criar_pf, criar_vendedor, criar_anuncio, tmp_path):
    from app.config import get_settings
    pasta = get_settings().upload_dir
    antes = set(pasta.glob("*")) if pasta.exists() else set()
    _, anuncio, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    client.db.execute(
        "UPDATE safradireta.anuncio SET estado_comercial='CANCELADO' WHERE id = %s", (anuncio["id"],))
    r = _enviar(client, comprador, conv, [("a.png", _png(), "image/png")])
    assert r.status_code == 409
    depois = set(pasta.glob("*")) if pasta.exists() else set()
    assert depois == antes


def test_nao_participante_e_sem_token(client, criar_pf, criar_vendedor, criar_anuncio):
    _, _, _, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    intruso = criar_pf(nome="Intruso")
    assert _enviar(client, intruso, conv, [("a.png", _png(), "image/png")]).status_code == 404
    r = client.post(f"/api/conversas/{conv}/mensagens/anexos", files=[("arquivos", ("a.png", _png(), "image/png"))])
    assert r.status_code == 401


def test_reenvio_idempotente_e_conflito(client, criar_pf, criar_vendedor, criar_anuncio):
    _, _, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    mid = str(uuid4())
    arq = [("a.png", _png(), "image/png")]
    a = _enviar(client, comprador, conv, arq, "oi", id=mid)
    b = _enviar(client, comprador, conv, arq, "oi", id=mid)
    assert (a.status_code, b.status_code) == (201, 200)
    n = client.db.execute(
        "SELECT count(*) AS n FROM safradireta.mensagem_anexo WHERE mensagem_id = %s", (mid,)
    ).fetchone()["n"]
    assert n == 1
    assert len(b.json()["anexos"]) == 1
    outro = _enviar(client, comprador, conv, [("b.png", _png((1, 2, 3)), "image/png")], "oi", id=mid)
    assert outro.status_code == 409


def _link(client, conta, conv, arquivo_id):
    return client.get(f"/api/conversas/{conv}/anexos/{arquivo_id}/link", headers=conta["headers"])


def test_link_temporario_serve_o_arquivo(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor, _, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    png = _png()
    anexo = _enviar(client, comprador, conv, [("a.png", png, "image/png")]).json()["anexos"][0]
    r = _link(client, vendedor, conv, anexo["id"])  # o outro participante tambem abre
    assert r.status_code == 200
    d = r.json()
    assert d["validadeSegundos"] == 300 and d["url"].startswith("/api/anexos/")
    arq = client.get(d["url"])  # sem Authorization
    assert arq.status_code == 200
    assert arq.content == png and arq.headers["content-type"] == "image/png"
    assert arq.headers["x-content-type-options"] == "nosniff"
    assert "no-store" in arq.headers["cache-control"]


def test_link_so_para_participante_e_anexo_da_conversa(client, criar_pf, criar_vendedor, criar_anuncio):
    vendedor, anuncio, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    anexo = _enviar(client, comprador, conv, [("a.png", _png(), "image/png")]).json()["anexos"][0]
    intruso = criar_pf(nome="Intruso")
    assert _link(client, intruso, conv, anexo["id"]).status_code == 404
    assert client.get(f"/api/conversas/{conv}/anexos/{anexo['id']}/link").status_code == 401
    # anexo de outra conversa nao e acessivel pela conversa errada
    outro = criar_pf(nome="Outro")
    conv2 = client.post(f"/api/anuncios/{anuncio['id']}/conversas", headers=outro["headers"]).json()["id"]
    assert _link(client, outro, conv2, anexo["id"]).status_code == 404
    assert _link(client, comprador, conv, str(uuid4())).status_code == 404


def test_link_expirado_ou_adulterado_404(client, criar_pf, criar_vendedor, criar_anuncio):
    _, _, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    anexo = _enviar(client, comprador, conv, [("a.png", _png(), "image/png")]).json()["anexos"][0]
    # expirado: gerado "no passado"
    velho = anexo_service.gerar_link(client.db, conv, anexo["id"], agora=1_000_000)
    assert client.get(velho["url"]).status_code == 404
    valido = _link(client, comprador, conv, anexo["id"]).json()["url"]
    token = valido.rsplit("/", 1)[1]
    parte, assinatura = token.split(".")
    # troca o arquivo mantendo a assinatura
    corpo = base64.urlsafe_b64decode(parte + "=" * (-len(parte) % 4)).decode()
    falso = base64.urlsafe_b64encode(corpo.replace(corpo[:8], "00000000").encode()).decode().rstrip("=")
    assert client.get(f"/api/anexos/{falso}.{assinatura}").status_code == 404
    assert client.get(f"/api/anexos/{parte}.{'0' * 64}").status_code == 404
    assert client.get("/api/anexos/lixo").status_code == 404
    assert client.get(valido).status_code == 200


def test_arquivo_removido_nao_e_servido(client, criar_pf, criar_vendedor, criar_anuncio):
    _, _, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    anexo = _enviar(client, comprador, conv, [("a.png", _png(), "image/png")]).json()["anexos"][0]
    url = _link(client, comprador, conv, anexo["id"]).json()["url"]
    client.db.execute("UPDATE safradireta.arquivo SET removido_em = now() WHERE id = %s", (anexo["id"],))
    assert client.get(url).status_code == 404
    assert _link(client, comprador, conv, anexo["id"]).status_code == 404


def test_nome_malicioso_e_normalizado(client, criar_pf, criar_vendedor, criar_anuncio):
    _, _, comprador, conv = _cenario(client, criar_pf, criar_vendedor, criar_anuncio)
    r = _enviar(client, comprador, conv, [("../../etc/passwd.png", _png(), "image/png")])
    assert r.status_code == 201
    assert r.json()["anexos"][0]["nomeOriginal"] == "passwd.png"

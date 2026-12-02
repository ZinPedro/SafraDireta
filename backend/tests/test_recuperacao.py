"""US007: recuperar acesso. O envio do link e trocado por uma captura, para o teste ler o token."""
import pytest

from app.services import canal_recuperacao

NOVA = "outraSenha456"
_LINHAS = """SELECT r.token_hash FROM safradireta.recuperacao_acesso r
             JOIN safradireta.conta c ON c.id = r.conta_id WHERE c.email_acesso = %s"""


@pytest.fixture()
def links(monkeypatch):
    enviados = []
    monkeypatch.setattr(canal_recuperacao, "enviar_link", lambda email, token: enviados.append((email, token)))
    return enviados


def _pedir(client, email):
    return client.post("/api/auth/esqueci-senha", json={"email": email})


def _redefinir(client, token, senha=NOVA):
    return client.post("/api/auth/redefinir-senha", json={"token": token, "novaSenha": senha, "password": senha})


def _login(client, email, senha):
    return client.post("/api/auth/login", json={"email": email, "password": senha})


def test_resposta_igual_para_email_conhecido_e_desconhecido(client, criar_pf, links):
    conta = criar_pf()
    a = _pedir(client, conta["email"])
    b = _pedir(client, "ninguem@exemplo.com")
    assert a.status_code == b.status_code == 200
    assert a.json() == b.json()
    assert [e for e, _ in links] == [conta["email"]]  # so a conta real recebe o link


def test_banco_guarda_so_o_digest(client, criar_pf, links):
    conta = criar_pf()
    _pedir(client, conta["email"])
    token = links[0][1]
    linhas = client.db.execute(_LINHAS, (conta["email"],)).fetchall()
    assert len(linhas) == 1 and linhas[0]["token_hash"] != token and len(token) >= 40


def test_redefinir_troca_senha_e_encerra_sessoes(client, criar_pf, links):
    conta = criar_pf()
    _pedir(client, conta["email"])
    r = _redefinir(client, links[0][1])
    assert r.status_code == 200, r.text
    assert _login(client, conta["email"], conta["senha"]).status_code == 401
    assert _login(client, conta["email"], NOVA).status_code == 200
    assert client.get("/api/auth/me", headers=conta["headers"]).status_code == 401  # sessao antiga caiu


def test_token_nao_pode_ser_reutilizado(client, criar_pf, links):
    conta = criar_pf()
    _pedir(client, conta["email"])
    assert _redefinir(client, links[0][1]).status_code == 200
    r = _redefinir(client, links[0][1], "terceiraSenha789")
    assert r.status_code == 400 and r.json()["erro"]["codigo"] == "TOKEN_INVALIDO"
    assert _login(client, conta["email"], NOVA).status_code == 200


def test_token_expirado_e_recusado(client, criar_pf, links):
    conta = criar_pf()
    _pedir(client, conta["email"])
    client.db.execute(
        """UPDATE safradireta.recuperacao_acesso
           SET emitido_em = now() - interval '2 hours', expira_em = now() - interval '1 hour'
           WHERE conta_id = (SELECT id FROM safradireta.conta WHERE email_acesso = %s)""",
        (conta["email"],),
    )
    assert _redefinir(client, links[0][1]).status_code == 400
    assert _login(client, conta["email"], conta["senha"]).status_code == 200  # senha intacta


def test_reemitir_invalida_o_link_anterior(client, criar_pf, links):
    conta = criar_pf()
    _pedir(client, conta["email"])
    _pedir(client, conta["email"])
    antigo, novo = links[0][1], links[1][1]
    assert _redefinir(client, antigo).status_code == 400
    assert _redefinir(client, novo).status_code == 200
    assert len(client.db.execute(_LINHAS, (conta["email"],)).fetchall()) == 1


def test_token_inventado_e_senha_curta(client, criar_pf, links):
    assert _redefinir(client, "token-que-nao-existe").status_code == 400
    r = client.post("/api/auth/redefinir-senha", json={"token": "x", "novaSenha": "curta"})
    assert r.status_code == 422
    r = client.post("/api/auth/redefinir-senha", json={"token": "x"})
    assert r.status_code == 422


def test_email_invalido_na_solicitacao_da_422(client):
    assert _pedir(client, "sem-arroba").status_code == 422

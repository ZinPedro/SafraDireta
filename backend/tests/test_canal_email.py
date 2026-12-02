"""Canal de e-mail da recuperacao de senha (US007): SMTP falso, sem rede."""
import dataclasses
import logging

from app.config import get_settings
from app.services import canal_recuperacao


class _SmtpFalso:
    enviados: list = []
    falhar = False

    def __init__(self, host, port, timeout=None):
        self.host, self.port = host, port

    def __enter__(self):
        if _SmtpFalso.falhar:
            raise OSError("sem rede")
        return self

    def __exit__(self, *a):
        return False

    def starttls(self):
        pass

    def login(self, usuario, senha):
        self.login_usado = (usuario, senha)

    def send_message(self, msg):
        _SmtpFalso.enviados.append(msg)


def _com_smtp(monkeypatch):
    cfg = dataclasses.replace(get_settings(), smtp_host="smtp.teste", smtp_port=587, smtp_user="app@teste.com",
                              smtp_password="segredo", smtp_from="SafraDireta <app@teste.com>")
    monkeypatch.setattr(canal_recuperacao, "get_settings", lambda: cfg)
    monkeypatch.setattr(canal_recuperacao.smtplib, "SMTP", _SmtpFalso)
    _SmtpFalso.enviados, _SmtpFalso.falhar = [], False


def test_com_smtp_envia_o_link_no_corpo_do_email(monkeypatch):
    _com_smtp(monkeypatch)
    canal_recuperacao.enviar_link("ana@exemplo.com", "tok123")
    assert len(_SmtpFalso.enviados) == 1
    msg = _SmtpFalso.enviados[0]
    assert msg["To"] == "ana@exemplo.com"
    assert "/recuperar-senha?token=tok123" in msg.get_content()


def test_falha_de_envio_nao_estoura_e_nao_vaza_o_token(monkeypatch, caplog):
    _com_smtp(monkeypatch)
    _SmtpFalso.falhar = True
    with caplog.at_level(logging.ERROR, logger="safradireta.recuperacao"):
        canal_recuperacao.enviar_link("ana@exemplo.com", "tok-secreto-999")  # nao levanta
    assert "Falha ao enviar" in caplog.text
    assert "tok-secreto-999" not in caplog.text


def test_sem_smtp_so_escreve_no_log(monkeypatch, caplog):
    cfg = dataclasses.replace(get_settings(), smtp_host="", brevo_api_key="", resend_api_key="")
    monkeypatch.setattr(canal_recuperacao, "get_settings", lambda: cfg)
    _SmtpFalso.enviados = []
    with caplog.at_level(logging.WARNING, logger="safradireta.recuperacao"):
        canal_recuperacao.enviar_link("ana@exemplo.com", "tokabc")
    assert "CANAL DE DESENVOLVIMENTO" in caplog.text
    assert _SmtpFalso.enviados == []


def test_com_brevo_envia_via_http_sem_usar_smtp(monkeypatch):
    chamadas = []

    class _RespFalsa:
        def raise_for_status(self):
            pass

    def _post_falso(url, headers=None, json=None, timeout=None):
        chamadas.append((url, headers, json))
        return _RespFalsa()

    cfg = dataclasses.replace(
        get_settings(),
        brevo_api_key="xkeysib-teste",
        resend_api_key="",
        smtp_host="smtp.teste",
        smtp_from="SafraDireta <app@teste.com>",
    )
    monkeypatch.setattr(canal_recuperacao, "get_settings", lambda: cfg)
    monkeypatch.setattr(canal_recuperacao.httpx, "post", _post_falso)
    _SmtpFalso.enviados = []

    canal_recuperacao.enviar_link("ana@exemplo.com", "tok-brevo")
    assert len(chamadas) == 1
    assert chamadas[0][0] == "https://api.brevo.com/v3/smtp/email"
    assert "/recuperar-senha?token=tok-brevo" in chamadas[0][2]["textContent"]
    assert _SmtpFalso.enviados == []


def test_com_resend_envia_via_http_sem_usar_smtp(monkeypatch):
    chamadas = []

    class _RespFalsa:
        def raise_for_status(self):
            pass

    def _post_falso(url, headers=None, json=None, timeout=None):
        chamadas.append((url, headers, json))
        return _RespFalsa()

    cfg = dataclasses.replace(
        get_settings(),
        brevo_api_key="",
        resend_api_key="re_teste",
        smtp_host="smtp.teste",
        smtp_from="SafraDireta <app@teste.com>",
    )
    monkeypatch.setattr(canal_recuperacao, "get_settings", lambda: cfg)
    monkeypatch.setattr(canal_recuperacao.httpx, "post", _post_falso)
    _SmtpFalso.enviados = []

    canal_recuperacao.enviar_link("ana@exemplo.com", "tok-resend")
    assert len(chamadas) == 1
    assert chamadas[0][0] == "https://api.resend.com/emails"
    assert "/recuperar-senha?token=tok-resend" in chamadas[0][2]["text"]
    assert _SmtpFalso.enviados == []

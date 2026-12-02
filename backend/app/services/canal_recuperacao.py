"""Canal de envio do link de recuperacao de senha.

Hoje o projeto nao tem e-mail. Esta versao de DESENVOLVIMENTO so escreve o link no log da API
(terminal do uvicorn). Para producao, troque o corpo de `enviar_link` por um envio real
(SMTP ou provedor) sem mexer no resto: o servico so conhece esta funcao.
"""
import logging

from app.config import get_settings

_log = logging.getLogger("safradireta.recuperacao")


def montar_link(token: str) -> str:
    return f"{get_settings().frontend_url}/recuperar-senha?token={token}"


def enviar_link(email: str, token: str) -> None:
    _log.warning("[CANAL DE DESENVOLVIMENTO] link de recuperacao para %s: %s", email, montar_link(token))

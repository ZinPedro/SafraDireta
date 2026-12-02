"""Canal de envio do link de recuperacao de senha.

Com SMTP configurado (SMTP_HOST no .env), envia o e-mail de verdade. Sem SMTP, escreve o link no log
da API (terminal do uvicorn), que e o modo de desenvolvimento. Uma falha de envio nunca derruba a
resposta da API: a resposta e neutra de qualquer forma, e o erro vai para o log sem o token.
"""
import logging
import smtplib
from email.message import EmailMessage

from app.config import get_settings

_log = logging.getLogger("safradireta.recuperacao")

_TIMEOUT_SEGUNDOS = 10


def montar_link(token: str) -> str:
    return f"{get_settings().frontend_url}/recuperar-senha?token={token}"


def _montar_mensagem(email: str, token: str) -> EmailMessage:
    cfg = get_settings()
    link = montar_link(token)
    msg = EmailMessage()
    msg["Subject"] = "SafraDireta: redefinição de senha"
    msg["From"] = cfg.smtp_from or cfg.smtp_user
    msg["To"] = email
    msg.set_content(
        "Olá!\n\n"
        "Recebemos um pedido para redefinir a senha da sua conta no SafraDireta.\n"
        f"Para criar uma nova senha, abra o link abaixo (vale por {cfg.recuperacao_minutos} minutos e só pode ser usado uma vez):\n\n"
        f"{link}\n\n"
        "Se você não fez esse pedido, ignore este e-mail. Sua senha continua a mesma.\n"
    )
    return msg


def _enviar_smtp(msg: EmailMessage) -> None:
    cfg = get_settings()
    if cfg.smtp_port == 465:
        with smtplib.SMTP_SSL(cfg.smtp_host, cfg.smtp_port, timeout=_TIMEOUT_SEGUNDOS) as servidor:
            if cfg.smtp_user:
                servidor.login(cfg.smtp_user, cfg.smtp_password)
            servidor.send_message(msg)
        return
    with smtplib.SMTP(cfg.smtp_host, cfg.smtp_port, timeout=_TIMEOUT_SEGUNDOS) as servidor:
        servidor.starttls()
        if cfg.smtp_user:
            servidor.login(cfg.smtp_user, cfg.smtp_password)
        servidor.send_message(msg)


def enviar_link(email: str, token: str) -> None:
    cfg = get_settings()
    if not cfg.smtp_host:
        _log.warning("[CANAL DE DESENVOLVIMENTO] link de recuperacao para %s: %s", email, montar_link(token))
        return
    try:
        _enviar_smtp(_montar_mensagem(email, token))
    except Exception:  # falha de rede ou credencial: a API continua respondendo de forma neutra
        _log.exception("Falha ao enviar o e-mail de recuperacao para %s", email)

"""Canal de envio do link de recuperacao de senha.

Com BREVO_API_KEY ou RESEND_API_KEY configurada, envia via API HTTPS (ideal quando o provedor
bloqueia portas SMTP, como no plano gratuito do Render). Com SMTP_HOST, envia via SMTP. Sem
nenhum deles, escreve o link no log da API (modo de desenvolvimento).
"""
import logging
import smtplib
from email.message import EmailMessage
from email.utils import parseaddr

import httpx

from app.config import Settings, get_settings

_log = logging.getLogger("safradireta.recuperacao")

_TIMEOUT_SEGUNDOS = 10
_ASSUNTO = "SafraDireta: redefinição de senha"


def montar_link(token: str) -> str:
    return f"{get_settings().frontend_url}/recuperar-senha?token={token}"


def _corpo_texto(cfg: Settings, token: str) -> str:
    link = montar_link(token)
    return (
        "Olá!\n\n"
        "Recebemos um pedido para redefinir a senha da sua conta no SafraDireta.\n"
        f"Para criar uma nova senha, abra o link abaixo (vale por {cfg.recuperacao_minutos} minutos e só pode ser usado uma vez):\n\n"
        f"{link}\n\n"
        "Se você não fez esse pedido, ignore este e-mail. Sua senha continua a mesma.\n"
    )


def _montar_mensagem(email: str, token: str) -> EmailMessage:
    cfg = get_settings()
    msg = EmailMessage()
    msg["Subject"] = _ASSUNTO
    msg["From"] = cfg.smtp_from or cfg.smtp_user
    msg["To"] = email
    msg.set_content(_corpo_texto(cfg, token))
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


def _enviar_brevo(cfg: Settings, email: str, token: str) -> None:
    nome_remetente, email_remetente = parseaddr(cfg.smtp_from or cfg.smtp_user)
    remetente = {"email": email_remetente or cfg.smtp_user}
    if nome_remetente:
        remetente["name"] = nome_remetente
    resp = httpx.post(
        "https://api.brevo.com/v3/smtp/email",
        headers={"api-key": cfg.brevo_api_key, "Content-Type": "application/json"},
        json={
            "sender": remetente,
            "to": [{"email": email}],
            "subject": _ASSUNTO,
            "textContent": _corpo_texto(cfg, token),
        },
        timeout=_TIMEOUT_SEGUNDOS,
    )
    resp.raise_for_status()


def _enviar_resend(cfg: Settings, email: str, token: str) -> None:
    remetente = cfg.smtp_from or cfg.smtp_user or "SafraDireta <onboarding@resend.dev>"
    resp = httpx.post(
        "https://api.resend.com/emails",
        headers={
            "Authorization": f"Bearer {cfg.resend_api_key}",
            "Content-Type": "application/json",
        },
        json={
            "from": remetente,
            "to": [email],
            "subject": _ASSUNTO,
            "text": _corpo_texto(cfg, token),
        },
        timeout=_TIMEOUT_SEGUNDOS,
    )
    resp.raise_for_status()


def enviar_link(email: str, token: str) -> None:
    cfg = get_settings()
    if not (cfg.brevo_api_key or cfg.resend_api_key or cfg.smtp_host):
        _log.warning("[CANAL DE DESENVOLVIMENTO] link de recuperacao para %s: %s", email, montar_link(token))
        return
    try:
        if cfg.brevo_api_key:
            _enviar_brevo(cfg, email, token)
        elif cfg.resend_api_key:
            _enviar_resend(cfg, email, token)
        else:
            _enviar_smtp(_montar_mensagem(email, token))
    except Exception:  # falha de rede ou credencial: a API continua respondendo de forma neutra
        _log.exception("Falha ao enviar o e-mail de recuperacao para %s", email)

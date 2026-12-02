"""Recuperacao de acesso (US007): emitir o link e redefinir a senha.

Regras: token aleatorio de alta entropia enviado ao usuario; no banco so o SHA256. Uma linha por
conta (reemitir substitui o digest e limpa o consumo). O link expira e so vale uma vez. A resposta
da solicitacao e igual para e-mail conhecido e desconhecido.
"""
from psycopg import Connection

from app import ratelimit
from app.config import get_settings
from app.errors import ErroApp
from app.security import gastar_tempo_de_verificacao, gerar_hash_senha, gerar_token, hash_token
from app.services import canal_recuperacao
from app.services.auth_service import _auditar

MENSAGEM_NEUTRA = (
    "Se este e-mail estiver cadastrado no SafraDireta, você receberá as instruções "
    "para redefinir sua senha em instantes."
)


def _token_invalido() -> ErroApp:
    return ErroApp(400, "TOKEN_INVALIDO", "O link de recuperação é inválido ou expirou. Solicite um novo.")


def solicitar(conn: Connection, email: str, ip: str) -> dict:
    email = email.strip().lower()
    chave = f"recuperacao:{email}"
    ratelimit.verificar(chave, ip)
    # Toda solicitacao conta, exista a conta ou nao: assim o limite nao revela cadastros.
    ratelimit.registrar_falha(chave, ip)

    token = gerar_token()
    enviar = False
    with conn.transaction():
        # Serializa por conta: duas solicitacoes simultaneas nao se atropelam.
        conta = conn.execute(
            """SELECT id FROM safradireta.conta
               WHERE email_acesso = %s AND estado = 'ATIVA' AND tipo IN ('PF', 'PJ')
               FOR UPDATE""",
            (email,),
        ).fetchone()
        if conta:
            conn.execute(
                """INSERT INTO safradireta.recuperacao_acesso
                       (conta_id, token_hash, emitido_em, expira_em, consumido_em)
                   VALUES (%s, %s, now(), now() + make_interval(mins => %s), NULL)
                   ON CONFLICT (conta_id) DO UPDATE
                   SET token_hash = EXCLUDED.token_hash, emitido_em = EXCLUDED.emitido_em,
                       expira_em = EXCLUDED.expira_em, consumido_em = NULL""",
                (conta["id"], hash_token(token), get_settings().recuperacao_minutos),
            )
            _auditar(conn, conta["id"], None, "RECUPERACAO_SOLICITADA", "conta", conta["id"])
            enviar = True
    if enviar:
        canal_recuperacao.enviar_link(email, token)
    else:
        gastar_tempo_de_verificacao(email)  # iguala o tempo de resposta
    return {"ok": True, "mensagem": MENSAGEM_NEUTRA}


def redefinir(conn: Connection, token: str, nova_senha: str, ip: str) -> dict:
    ratelimit.verificar("redefinir-senha", ip)
    digest = hash_token(token.strip())

    previa = conn.execute(
        "SELECT conta_id FROM safradireta.recuperacao_acesso WHERE token_hash = %s", (digest,)
    ).fetchone()
    if previa is None:
        ratelimit.registrar_falha("redefinir-senha", ip)
        raise _token_invalido()
    novo_hash = gerar_hash_senha(nova_senha)  # fora da transacao: o hash e lento

    with conn.transaction():
        # Bloqueia a conta ANTES de mexer na recuperacao (ordem fixa, sem deadlock).
        conta = conn.execute(
            "SELECT id FROM safradireta.conta WHERE id = %s AND estado = 'ATIVA' FOR UPDATE",
            (previa["conta_id"],),
        ).fetchone()
        consumido = conn.execute(
            """UPDATE safradireta.recuperacao_acesso SET consumido_em = statement_timestamp()
               WHERE token_hash = %s AND consumido_em IS NULL AND expira_em > statement_timestamp()
               RETURNING conta_id""",
            (digest,),
        ).fetchone() if conta else None
        # So prossegue se o primeiro UPDATE devolveu a conta esperada; senao nada e gravado.
        if consumido is None or consumido["conta_id"] != previa["conta_id"]:
            ratelimit.registrar_falha("redefinir-senha", ip)
            raise _token_invalido()
        conta_id = consumido["conta_id"]
        conn.execute(
            "UPDATE safradireta.conta SET senha_hash = %s, atualizado_em = now() WHERE id = %s",
            (novo_hash, conta_id),
        )
        revogadas = conn.execute(
            """UPDATE safradireta.sessao SET revogada_em = now()
               WHERE conta_id = %s AND revogada_em IS NULL""",
            (conta_id,),
        ).rowcount
        _auditar(conn, conta_id, None, "SENHA_REDEFINIDA", "conta", conta_id,
                 {"sessoes_revogadas": revogadas})
    return {"ok": True, "mensagem": "Sua senha foi redefinida com sucesso! Você já pode entrar na sua conta."}

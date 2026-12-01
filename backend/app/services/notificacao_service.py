"""Criacao de notificacoes. Todo evento que avisa alguem passa por aqui.

A notificacao e criada pela aplicacao (nao ha trigger nem envio de email/push no banco) e deve
rodar DENTRO da transacao do evento: ou o evento e o aviso sao gravados juntos, ou nenhum dos dois.
"""
import re

from psycopg import Connection

# Tipos validados pelo backend; no banco o campo e texto livre.
TIPOS = frozenset({
    "CHAT_MESSAGE",
    "DOCUMENT_REQUEST",
    "DOCUMENT_APPROVED",
    "DOCUMENT_REJECTED",
    "FAVORITE_CLOSED",
    "FAVORITE_PAUSED",
})

MAX_TITULO = 120
MAX_MENSAGEM = 240
MAX_LINK = 300

# Rota interna do app: comeca com uma barra e nao carrega host, esquema nem espacos.
_LINK_INTERNO = re.compile(r"^/(?!/)[A-Za-z0-9._~!$&'()*+,;=:@%/\-]*(\?[A-Za-z0-9._~!$&'()*+,;=:@%/?\-]*)?$")


def resumir(texto: str, limite: int) -> str:
    """Uma linha so, cortada no limite. Usado para nao expor o conteudo completo de uma mensagem."""
    limpo = " ".join((texto or "").split())
    if len(limpo) <= limite:
        return limpo
    return limpo[: limite - 1].rstrip() + "…"


def link_interno_valido(link: str) -> bool:
    return bool(link) and len(link) <= MAX_LINK and _LINK_INTERNO.match(link) is not None


def notificar(
    conn: Connection,
    conta_id,
    tipo: str,
    titulo: str,
    mensagem: str,
    link_destino: str,
    chave_evento: str | None = None,
) -> bool:
    """Cria a notificacao do destinatario. Devolve False se a chave de evento ja tinha sido usada.

    * O destinatario e escolhido pelo servidor, nunca pelo cliente.
    * `chave_evento` evita repeticao por destinatario (ex.: `mensagem:<uuid>`). Sem chave, o banco
      aceita repeticoes: eventos que podem se repetir devem trazer o id ou a versao na chave.
    * O link e so navegacao; abrir a rota nao concede acesso ao recurso de destino.
    """
    if tipo not in TIPOS:
        raise ValueError(f"Tipo de notificação desconhecido: {tipo}")
    if not link_interno_valido(link_destino):
        raise ValueError("link_destino deve ser uma rota interna.")

    linha = conn.execute(
        """INSERT INTO safradireta.notificacao
               (conta_id, tipo, titulo, mensagem, link_destino, chave_evento)
           VALUES (%s, %s, %s, %s, %s, %s)
           ON CONFLICT ON CONSTRAINT uq_notificacao_conta_evento DO NOTHING
           RETURNING id""",
        (conta_id, tipo, resumir(titulo, MAX_TITULO), resumir(mensagem, MAX_MENSAGEM),
         link_destino, chave_evento),
    ).fetchone()
    return linha is not None

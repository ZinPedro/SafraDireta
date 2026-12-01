"""Anexos de mensagens do chat (US-030).

Aceita imagens (JPEG, PNG, WEBP) e PDF de ate 10 MB, no maximo 5 por mensagem. O tipo vem do
conteudo real do arquivo, nunca do nome nem do Content-Type enviado. O download usa um link
temporario assinado: `<img src>` nao envia o Bearer, e o link expira em poucos minutos.
"""
import base64
import hashlib
import hmac
import time
from pathlib import Path
from uuid import UUID

from psycopg import Connection

from app.config import get_settings
from app.errors import invalido, nao_encontrado
from app.services import documento_service, midia_service

MAX_ANEXOS = 5
MAX_TAMANHO = documento_service.MAX_TAMANHO
TTL_LINK_SEGUNDOS = 300


def nome_seguro(nome: str) -> str:
    return Path((nome or "").replace("\\", "/")).name.replace("\x00", "")[:255] or "arquivo"


def validar(arquivos: list[tuple[str, bytes]]) -> list[dict]:
    """Confere quantidade, tamanho e tipo real. Devolve nome, conteudo, mime e checksum de cada um."""
    if len(arquivos) > MAX_ANEXOS:
        raise invalido(f"Envie no máximo {MAX_ANEXOS} arquivos por mensagem.", {"arquivos": "Muitos arquivos."})
    validos = []
    for nome, conteudo in arquivos:
        mime = documento_service._mime(conteudo)  # PDF ou imagem real, ate 10 MB
        validos.append({
            "nome": nome_seguro(nome),
            "conteudo": conteudo,
            "mime": mime,
            "checksum": hashlib.sha256(conteudo).hexdigest(),
        })
    return validos


def gravar(conn: Connection, conta_id, mensagem_id, validos: list[dict]) -> list[Path]:
    """Salva os arquivos e liga-os a mensagem. Devolve os caminhos para limpar em caso de erro."""
    caminhos = []
    for a in validos:
        chave, caminho = midia_service.salvar_arquivo(a["conteudo"], a["mime"])
        caminhos.append(caminho)
        arquivo = conn.execute(
            """INSERT INTO safradireta.arquivo
                   (conta_enviante_id, chave_storage, nome_original, mime_type, tamanho_bytes, checksum, criado_em)
               VALUES (%s, %s, %s, %s, %s, %s, clock_timestamp()) RETURNING id""",
            (conta_id, chave, a["nome"], a["mime"], len(a["conteudo"]), a["checksum"]),
        ).fetchone()
        conn.execute(
            "INSERT INTO safradireta.mensagem_anexo (mensagem_id, arquivo_id) VALUES (%s, %s)",
            (mensagem_id, arquivo["id"]),
        )
    return caminhos


def da_mensagem(conn: Connection, mensagem_ids: list) -> dict:
    """Anexos agrupados por mensagem. Sem URL: o front pede o link temporario quando for abrir."""
    if not mensagem_ids:
        return {}
    linhas = conn.execute(
        """SELECT x.mensagem_id, f.id, f.nome_original, f.mime_type, f.tamanho_bytes
           FROM safradireta.mensagem_anexo x
           JOIN safradireta.arquivo f ON f.id = x.arquivo_id AND f.removido_em IS NULL
           WHERE x.mensagem_id = ANY(%s)
           ORDER BY f.criado_em, f.id""",
        (list(mensagem_ids),),
    ).fetchall()
    por_mensagem: dict = {}
    for l in linhas:
        por_mensagem.setdefault(l["mensagem_id"], []).append({
            "id": str(l["id"]),
            "nomeOriginal": l["nome_original"],
            "mimeType": l["mime_type"],
            "tamanhoBytes": l["tamanho_bytes"],
            "tipo": "DOCUMENTO" if l["mime_type"] == "application/pdf" else "IMAGEM",
        })
    return por_mensagem


def checksums_da_mensagem(conn: Connection, mensagem_id) -> list[str]:
    return [
        l["checksum"]
        for l in conn.execute(
            """SELECT f.checksum FROM safradireta.mensagem_anexo x
               JOIN safradireta.arquivo f ON f.id = x.arquivo_id WHERE x.mensagem_id = %s""",
            (mensagem_id,),
        ).fetchall()
    ]


# ---- link temporario assinado ----

def _assinar(corpo: str) -> str:
    chave = get_settings().anexo_secret
    return hmac.new(chave, corpo.encode(), hashlib.sha256).hexdigest()


def gerar_link(conn: Connection, conversa_id, arquivo_id, agora: float | None = None) -> dict:
    """Link valido por 5 minutos. A conversa ja foi checada pelo chamador (so participantes)."""
    existe = conn.execute(
        """SELECT 1 FROM safradireta.mensagem_anexo x
           JOIN safradireta.mensagem m ON m.id = x.mensagem_id
           JOIN safradireta.arquivo f ON f.id = x.arquivo_id AND f.removido_em IS NULL
           WHERE m.conversa_id = %s AND x.arquivo_id = %s""",
        (conversa_id, arquivo_id),
    ).fetchone()
    if existe is None:
        raise nao_encontrado("Anexo não encontrado.")
    expira = int((agora if agora is not None else time.time()) + TTL_LINK_SEGUNDOS)
    corpo = f"{arquivo_id}.{expira}"
    token = base64.urlsafe_b64encode(corpo.encode()).decode().rstrip("=") + "." + _assinar(corpo)
    return {"url": f"/api/anexos/{token}", "expiraEm": expira, "validadeSegundos": TTL_LINK_SEGUNDOS}


def arquivo_do_link(conn: Connection, token: str, agora: float | None = None) -> dict:
    """Valida assinatura e validade e devolve o arquivo. Qualquer falha vira 404 igual."""
    invalido_ = nao_encontrado("Link inválido ou expirado.")
    try:
        parte, assinatura = token.split(".", 1)
        corpo = base64.urlsafe_b64decode(parte + "=" * (-len(parte) % 4)).decode()
        id_txt, expira_txt = corpo.split(".", 1)
        arquivo_id, expira = UUID(id_txt), int(expira_txt)
    except (ValueError, UnicodeDecodeError):
        raise invalido_
    if not hmac.compare_digest(assinatura, _assinar(corpo)):
        raise invalido_
    if (agora if agora is not None else time.time()) > expira:
        raise invalido_
    linha = conn.execute(
        """SELECT f.chave_storage, f.mime_type, f.nome_original FROM safradireta.arquivo f
           WHERE f.id = %s AND f.removido_em IS NULL
             AND EXISTS (SELECT 1 FROM safradireta.mensagem_anexo x WHERE x.arquivo_id = f.id)""",
        (arquivo_id,),
    ).fetchone()
    if linha is None:
        raise invalido_
    return linha

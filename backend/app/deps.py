"""Dependencias reutilizaveis das rotas (equivalente a middlewares no Express)."""
from uuid import UUID

from fastapi import Depends
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from psycopg import Connection

from app.database import get_connection
from app.errors import ErroApp, nao_autenticado, nao_encontrado, proibido
from app.security import hash_token
from app.services import reserva_service

# auto_error=False: quem decide a resposta de erro somos nos (formato padrao).
# Usar HTTPBearer tambem faz aparecer o botao "Authorize" na /docs.
_esquema = HTTPBearer(auto_error=False)


def conta_autenticada(
    credenciais: HTTPAuthorizationCredentials | None = Depends(_esquema),
    conn: Connection = Depends(get_connection),
) -> dict:
    """Token Bearer -> sessao valida -> conta. A conta SEMPRE vem do token, nunca do corpo."""
    if credenciais is None:
        raise nao_autenticado("Envie o token no cabeçalho Authorization: Bearer <token>.")

    linha = conn.execute(
        """SELECT s.id AS sessao_id, s.expira_em,
                  c.id AS conta_id, c.tipo, c.email_acesso, c.estado,
                  COALESCE(c.nome_publico, e.razao_social, c.email_acesso) AS nome,
                  COALESCE(p.avatar_url, e.logo_url) AS avatar_url
           FROM safradireta.sessao s
           JOIN safradireta.conta c ON c.id = s.conta_id
           LEFT JOIN safradireta.empresa e ON e.conta_id = c.id
           LEFT JOIN safradireta.perfil_pf p ON p.conta_id = c.id
           WHERE s.token_hash = %s AND s.revogada_em IS NULL AND s.expira_em > now()""",
        (hash_token(credenciais.credentials),),
    ).fetchone()

    if linha is None:
        raise nao_autenticado()
    if linha["estado"] != "ATIVA":
        raise proibido("Esta conta está suspensa ou encerrada.")
    return linha



def conta_opcional(
    credenciais: HTTPAuthorizationCredentials | None = Depends(_esquema),
    conn: Connection = Depends(get_connection),
) -> dict | None:
    """Rotas publicas que mostram um pouco mais para quem esta logado. Token ruim vira visitante."""
    if credenciais is None:
        return None
    try:
        return conta_autenticada(credenciais, conn)
    except ErroApp:
        return None


def vendedor_habilitado(
    atual: dict = Depends(conta_autenticada),
    conn: Connection = Depends(get_connection),
) -> dict:
    """Permite acesso apenas a vendedores habilitados e aprovados."""

    if atual["tipo"] not in ("PF", "PJ"):
        raise proibido("Tipo de conta invalido para vendedor.")

    habilitacao = conn.execute(
        """
        SELECT h.estado
        FROM safradireta.habilitacao_vendedor h
        WHERE h.conta_id = %s
          AND h.estado = 'HABILITADO'
          AND (
              h.decisao_aprovacao_id IS NULL OR EXISTS (
                  SELECT 1
                  FROM safradireta.decisao_verificacao d
                  JOIN safradireta.verificacao v
                    ON v.id = d.verificacao_id
                  WHERE d.id = h.decisao_aprovacao_id
                    AND v.conta_id = h.conta_id
                    AND v.tipo = 'HABILITACAO_VENDEDOR'
                    AND d.resultado = 'APROVADA'
              )
          )
        """,
        (atual["conta_id"],),
    ).fetchone()

    if habilitacao is None or habilitacao["estado"] != "HABILITADO":
        raise proibido(
            "Esta conta nao possui habilitacao de vendedor aprovada."
        )

    return atual


def anuncio_do_dono(
    anuncio_id: UUID,
    atual: dict = Depends(vendedor_habilitado),
    conn: Connection = Depends(get_connection),
) -> dict:
    """Rotas com {anuncio_id}: so o vendedor dono do anuncio passa.

    Devolve o anuncio (id, vendedor_id, estado_comercial, versao) para a rota usar.
    """
    anuncio = conn.execute(
        """SELECT id, vendedor_id, estado_comercial, versao
           FROM safradireta.anuncio WHERE id = %s""",
        (anuncio_id,),
    ).fetchone()

    if anuncio is None:
        raise nao_encontrado("Anúncio não encontrado.")
    if anuncio["vendedor_id"] != atual["conta_id"]:
        raise proibido("Este anúncio pertence a outro vendedor.")
    return anuncio

def exigir_admin(
    atual: dict = Depends(conta_autenticada)
) -> dict:
    """Permite acesso apenas a contas administrativas (painel interno)."""
    
    if atual["tipo"] != "ADMIN":
        raise proibido("Acesso negado. Requer privilégios de administrador.")
        
    return atual


def liberar_reservas_vencidas(conn: Connection = Depends(get_connection)) -> None:
    """Roda antes de rotas que mostram ou usam disponibilidade de lote (US040)."""
    reserva_service.expirar(conn)

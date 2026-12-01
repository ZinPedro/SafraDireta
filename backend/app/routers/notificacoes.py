"""Central de notificacoes e pendencias (US-031). So a propria conta le e altera as suas."""
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from psycopg import Connection

from app.database import get_connection
from app.deps import conta_autenticada
from app.services import notificacao_service

router = APIRouter(prefix="/api/notificacoes", tags=["Notificações"])


@router.get(
    "",
    summary="Minhas notificações e pendências",
    description="Filtros: TODAS, NAO_LIDAS, NEGOCIACOES (mensagens) e LOTES_DOCUMENTOS (documentos e favoritos). "
                "Mais recentes primeiro. `naoLidas` é o total geral da conta, independente do filtro.",
)
def listar(
    filtro: Literal["TODAS", "NAO_LIDAS", "NEGOCIACOES", "LOTES_DOCUMENTOS"] = "TODAS",
    pagina: int = Query(1, ge=1, le=2_147_483_647),
    tamanho: int = Query(20, ge=1, le=50),
    atual: dict = Depends(conta_autenticada),
    conn: Connection = Depends(get_connection),
):
    return notificacao_service.listar(conn, atual["conta_id"], filtro, pagina, tamanho)


@router.get(
    "/nao-lidas",
    summary="Total de não lidas (selo do sino)",
)
def nao_lidas(atual: dict = Depends(conta_autenticada), conn: Connection = Depends(get_connection)):
    return {"naoLidas": notificacao_service.total_nao_lidas(conn, atual["conta_id"])}


@router.post(
    "/lidas",
    summary="Marcar todas como lidas",
)
def marcar_todas(atual: dict = Depends(conta_autenticada), conn: Connection = Depends(get_connection)):
    return notificacao_service.marcar_todas(conn, atual["conta_id"])


@router.post(
    "/{notificacao_id}/lida",
    summary="Marcar uma notificação como lida",
    description="Repetir a chamada não muda a data da primeira leitura. Notificação de outra conta dá 404.",
)
def marcar_lida(
    notificacao_id: UUID,
    atual: dict = Depends(conta_autenticada),
    conn: Connection = Depends(get_connection),
):
    return notificacao_service.marcar_lida(conn, atual["conta_id"], notificacao_id)

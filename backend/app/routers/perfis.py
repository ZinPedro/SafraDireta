"""Perfil publico de outras contas (US-035)."""
from uuid import UUID

from fastapi import APIRouter, Depends
from psycopg import Connection

from app.database import get_connection
from app.deps import conta_opcional
from app.services import perfil_publico_service

router = APIRouter(prefix="/api/perfis", tags=["Perfil público"])


@router.get(
    "/{conta_id}",
    summary="Perfil público de uma conta (US-035)",
    description="Aberto a visitantes. Mostra nome, foto e, para vendedor habilitado, os dados da propriedade. "
                "O telefone comercial só aparece para quem está logado. Conta inexistente, inativa ou "
                "administrativa dá 404. Os lotes do produtor saem em `GET /api/anuncios?vendedorId=`.",
)
def perfil(
    conta_id: UUID,
    visitante: dict | None = Depends(conta_opcional),
    conn: Connection = Depends(get_connection),
):
    return perfil_publico_service.obter(conn, conta_id, visitante)

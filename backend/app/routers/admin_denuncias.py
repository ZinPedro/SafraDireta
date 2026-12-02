"""Rotas administrativas de moderacao de anuncios denunciados (US038)."""
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from psycopg import Connection

from app.database import get_connection
from app.deps import exigir_admin
from app.schemas.denuncia import DecisaoModeracao
from app.services import moderacao_denuncia_service

router = APIRouter(prefix="/api/admin", tags=["Admin"])


@router.get(
    "/denuncias",
    summary="Fila de denúncias de anúncios (US038)",
    description="Só administradores. ABERTAS (pendentes e em análise, mais antigas primeiro), PROCEDENTES, "
                "IMPROCEDENTES ou TODAS. Títulos e nomes vêm das entidades relacionadas.",
)
def fila_denuncias(
    filtro: Literal["ABERTAS", "PROCEDENTES", "IMPROCEDENTES", "TODAS"] = "ABERTAS",
    pagina: int = Query(1, ge=1, le=2_147_483_647),
    tamanho: int = Query(20, ge=1, le=50),
    admin: dict = Depends(exigir_admin),
    conn: Connection = Depends(get_connection),
):
    return moderacao_denuncia_service.listar(conn, filtro, pagina, tamanho)


@router.get("/denuncias/{denuncia_id}", summary="Abrir uma denúncia (US038)")
def abrir_denuncia(
    denuncia_id: UUID,
    admin: dict = Depends(exigir_admin),
    conn: Connection = Depends(get_connection),
):
    return moderacao_denuncia_service.detalhe(conn, denuncia_id)


@router.post(
    "/anuncios/{anuncio_id}/denuncias/em-analise",
    summary="Colocar as denúncias pendentes do anúncio em análise (US038)",
)
def denuncias_em_analise(
    anuncio_id: UUID,
    admin: dict = Depends(exigir_admin),
    conn: Connection = Depends(get_connection),
):
    return moderacao_denuncia_service.colocar_em_analise(conn, admin, anuncio_id)


@router.post(
    "/anuncios/{anuncio_id}/denuncias/decisao",
    summary="Decidir as denúncias abertas de um anúncio (US038)",
    description="Só administradores. DESCARTAR encerra como improcedente. PAUSAR e BLOQUEAR encerram como "
                "procedente e mudam o estado comercial (PAUSADO) ou de moderação (BLOQUEADO, preservando o "
                "histórico). Tudo, com auditoria e notificações, numa transação. Sem denúncia aberta, 409.",
)
def decidir_denuncias(
    anuncio_id: UUID,
    corpo: DecisaoModeracao,
    admin: dict = Depends(exigir_admin),
    conn: Connection = Depends(get_connection),
):
    return moderacao_denuncia_service.decidir(conn, admin, anuncio_id, corpo.acao, corpo.motivo)

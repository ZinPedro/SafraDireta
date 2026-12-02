from uuid import UUID

from typing import Literal

from fastapi import APIRouter, Depends, Query, Request, status
from psycopg import Connection

from app.database import get_connection
from app.deps import exigir_admin

from app.schemas.admin import (
    AdminLoginSchema,
    AdminSessionResponseSchema,
    ListaEmpresasPendentesResponse,
    AvaliacaoDocumentoSchema,
    AplicarPunicaoSchema,
    AuditoriaProdutorSchema,
)

from app.services import admin_moderacao_service, selo_service
from app.services.admin_service import (
    autenticar_admin,
    listar_empresas_pendentes,
    avaliar_documento_pj,
    suspender_conta_produtor,
)


router = APIRouter(prefix="/api/admin", tags=["Admin"])


@router.post(
    "/auth/login",
    response_model=AdminSessionResponseSchema,
    status_code=status.HTTP_200_OK,
)
def login_admin(
    payload: AdminLoginSchema,
    request: Request,
    conn: Connection = Depends(get_connection),
):
    """Autentica o administrador usando e-mail, senha e PIN."""

    ip = request.client.host if request.client else "desconhecido"

    return autenticar_admin(
        db=conn,
        email=payload.email,
        senha=payload.senha,
        pin=payload.pin,
        ip=ip,
    )


@router.get(
    "/empresas/pendentes",
    response_model=ListaEmpresasPendentesResponse,
)
def listar_empresas(
    admin: dict = Depends(exigir_admin),
    conn: Connection = Depends(get_connection),
):
    """Lista as empresas que aguardam análise de dossiê."""

    return listar_empresas_pendentes(db=conn)


@router.patch("/empresas/documentos/{documento_id}/avaliar")
def avaliar_documento(
    documento_id: UUID,
    payload: AvaliacaoDocumentoSchema,
    admin: dict = Depends(exigir_admin),
    conn: Connection = Depends(get_connection),
):
    """Aprova ou recusa um documento de uma empresa."""

    return avaliar_documento_pj(
        db=conn,
        documento_id=documento_id,
        payload=payload,
        admin_id=admin["conta_id"],
    )


@router.post("/contas/{conta_id}/suspender")
def suspender_conta(
    conta_id: UUID,
    payload: AplicarPunicaoSchema,
    admin: dict = Depends(exigir_admin),
    conn: Connection = Depends(get_connection),
):
    """Aplica uma sanção a uma conta de produtor."""

    return suspender_conta_produtor(
        db=conn,
        conta_id=conta_id,
        payload=payload,
        admin_id=admin["conta_id"],
    )


@router.get(
    "/produtores",
    summary="Contas de produtores para moderação (US-044)",
    description="Só administradores. Busca por nome, propriedade ou e-mail. Documento mascarado; "
                "o dado completo fica na ficha.",
)
def listar_produtores(
    busca: str | None = Query(None, max_length=100),
    estado: Literal["HABILITADO", "SUSPENSO", "BANIDO"] | None = None,
    revisado: bool | None = None,
    pagina: int = Query(1, ge=1, le=2_147_483_647),
    tamanho: int = Query(20, ge=1, le=50),
    admin: dict = Depends(exigir_admin),
    conn: Connection = Depends(get_connection),
):
    return admin_moderacao_service.listar(conn, busca, estado, revisado, pagina, tamanho)


@router.get(
    "/produtores/{conta_id}",
    summary="Ficha completa de uma conta (perfil e cadastro) (US-044)",
    description="Só administradores. Cada consulta é registrada na auditoria.",
)
def ficha_produtor(
    conta_id: UUID,
    admin: dict = Depends(exigir_admin),
    conn: Connection = Depends(get_connection),
):
    return admin_moderacao_service.ficha(conn, admin, conta_id)


@router.patch(
    "/produtores/{conta_id}/auditoria",
    summary="Registrar revisão interna da conta (US-044)",
)
def auditar_produtor(
    conta_id: UUID,
    corpo: AuditoriaProdutorSchema,
    admin: dict = Depends(exigir_admin),
    conn: Connection = Depends(get_connection),
):
    return admin_moderacao_service.auditar(conn, admin, conta_id, corpo.revisado, corpo.observacoes)


@router.post(
    "/produtores/{conta_id}/selo",
    status_code=status.HTTP_201_CREATED,
    summary="Conceder o selo de vendedor verificado (US036)",
    description="Só administradores. Exige vendedor habilitado e sem selo vigente. Abre um novo período, "
                "grava auditoria e notifica o vendedor na mesma transação.",
)
def conceder_selo(
    conta_id: UUID,
    admin: dict = Depends(exigir_admin),
    conn: Connection = Depends(get_connection),
):
    return selo_service.conceder(conn, admin, conta_id)


@router.delete(
    "/produtores/{conta_id}/selo",
    summary="Revogar o selo de vendedor verificado (US036)",
    description="Só administradores. Encerra o período vigente preservando quem concedeu.",
)
def revogar_selo(
    conta_id: UUID,
    admin: dict = Depends(exigir_admin),
    conn: Connection = Depends(get_connection),
):
    return selo_service.revogar(conn, admin, conta_id)

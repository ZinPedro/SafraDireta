from uuid import UUID

from fastapi import APIRouter, Depends
from psycopg import Connection

from app.database import get_connection
from app.deps import conta_autenticada
from app.schemas.denuncia import NovaDenuncia
from app.services import denuncia_service

router = APIRouter(prefix="/api/anuncios", tags=["Denúncias"])


@router.post(
    "/{anuncio_id}/denuncias",
    status_code=201,
    summary="Denunciar um anúncio (US037)",
    description="Exige login. Só anúncio ativo e de outro vendedor. Fraude e outro pedem 15 caracteres; máximo 600. "
                "Uma denúncia aberta por conta e anúncio (409). A denúncia não é pública.",
)
def denunciar(anuncio_id: UUID, dados: NovaDenuncia, atual: dict = Depends(conta_autenticada),
              conn: Connection = Depends(get_connection)):
    return denuncia_service.criar(conn, atual, anuncio_id, dados)


@router.get(
    "/{anuncio_id}/denuncias/minha",
    summary="Minha denúncia aberta neste anúncio (US037)",
    description="Exige login. Devolve a denúncia em aberto do próprio usuário ou null.",
)
def minha_denuncia(anuncio_id: UUID, atual: dict = Depends(conta_autenticada),
                   conn: Connection = Depends(get_connection)):
    return denuncia_service.ativa_do_usuario(conn, atual, anuncio_id)

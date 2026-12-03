from uuid import UUID

from fastapi import APIRouter, Depends, Response
from psycopg import Connection

from app.database import get_connection
from app.deps import conta_autenticada
from app.services import carrinho_service

router = APIRouter(prefix="/api/carrinho", tags=["Carrinho"])


@router.get("", summary="Meu carrinho (US039)")
def listar(atual: dict = Depends(conta_autenticada), conn: Connection = Depends(get_connection)):
    return carrinho_service.listar(conn, atual)


@router.post("/{anuncio_id}", summary="Adicionar lote ao carrinho (US039)",
             description="201 se entrou agora, 200 se já estava. 403 no próprio anúncio, 409 se indisponível.")
def adicionar(anuncio_id: UUID, resposta: Response, atual: dict = Depends(conta_autenticada),
              conn: Connection = Depends(get_connection)):
    carrinho, novo = carrinho_service.adicionar(conn, atual, anuncio_id)
    resposta.status_code = 201 if novo else 200
    return carrinho


@router.delete("/{anuncio_id}", summary="Remover lote do carrinho (US039)")
def remover(anuncio_id: UUID, atual: dict = Depends(conta_autenticada),
            conn: Connection = Depends(get_connection)):
    return carrinho_service.remover(conn, atual, anuncio_id)

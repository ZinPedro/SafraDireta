from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from psycopg import Connection
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from app.database import get_connection
from app.deps import conta_autenticada
from app.services import frete_service

router = APIRouter(prefix="/api/anuncios", tags=["Frete"])


class CotacaoFreteEntrada(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)
    modalidade: Literal["FOB", "SAFRALOG"]
    destino_cidade: str | None = Field(None, max_length=120)
    destino_uf: str | None = Field(None, min_length=2, max_length=2)


@router.post(
    "/{anuncio_id}/frete",
    summary="Simular frete do anúncio (US041)",
    description="Exige login. FOB é retirada na origem (frete zero). SafraLog exige município e UF de destino; "
                "o servidor recalcula tudo e grava a última simulação do comprador. Não gera pedido nem cobrança.",
)
def simular_frete(anuncio_id: UUID, dados: CotacaoFreteEntrada, atual: dict = Depends(conta_autenticada),
                  conn: Connection = Depends(get_connection)):
    return frete_service.cotar(conn, atual, anuncio_id, dados.modalidade, dados.destino_cidade, dados.destino_uf)


@router.get(
    "/{anuncio_id}/frete",
    summary="Última simulação de frete do comprador (US041)",
    description="Exige login. Cada comprador vê só a própria simulação; sem simulação devolve null.",
)
def ultima_simulacao(anuncio_id: UUID, atual: dict = Depends(conta_autenticada),
                     conn: Connection = Depends(get_connection)):
    return frete_service.ultima(conn, atual, anuncio_id)

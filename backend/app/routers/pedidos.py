from decimal import Decimal
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from psycopg import Connection
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel

from app.database import get_connection
from app.deps import conta_autenticada
from app.services import avaliacao_service, pagamento_service, pedido_service

router = APIRouter(prefix="/api/pedidos", tags=["Pedidos"])


class _Entrada(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")


class Checkout(_Entrada):
    precos_esperados: dict[UUID, Decimal] | None = None


class Pagamento(_Entrada):
    bandeira: Literal["Visa", "Mastercard", "Elo", "Amex", "Outro"]
    ultimos_quatro: str = Field(pattern=r"^[0-9]{4}$")
    parcelas: int = Field(ge=1, le=12)
    id_tentativa: UUID | None = None


class Recebimento(_Entrada):
    observacao_entrega: str | None = Field(None, max_length=500)


class Avaliacao(_Entrada):
    nota: int = Field(ge=1, le=5, strict=True)
    comentario: str | None = Field(None, max_length=500)


@router.post("", status_code=201, summary="Finalizar o carrinho (US040)",
             description="Um pedido por lote, reserva de 30 min, máximo 2 aguardando pagamento. Tudo ou nada. "
                         "`precosEsperados` (anuncioId: preço visto) é opcional e dá 409 se o preço mudou.")
def finalizar(dados: Checkout | None = None, atual: dict = Depends(conta_autenticada),
              conn: Connection = Depends(get_connection)):
    return pedido_service.finalizar(conn, atual, dados.precos_esperados if dados else None)


@router.get("", summary="Meus pedidos como comprador ou vendedor (US040)")
def listar(papel: Literal["comprador", "vendedor"] = "comprador", atual: dict = Depends(conta_autenticada),
           conn: Connection = Depends(get_connection)):
    return pedido_service.listar(conn, atual, papel)


@router.get("/{pedido_id}", summary="Detalhe do pedido (US040)")
def obter(pedido_id: UUID, atual: dict = Depends(conta_autenticada), conn: Connection = Depends(get_connection)):
    return pedido_service.obter(conn, atual, pedido_id)


@router.post("/{pedido_id}/cancelar", summary="Cancelar a reserva (US040)")
def cancelar(pedido_id: UUID, atual: dict = Depends(conta_autenticada), conn: Connection = Depends(get_connection)):
    return pedido_service.cancelar(conn, atual, pedido_id)


@router.post("/{pedido_id}/pagamento", summary="Pagar com cartão, gateway simulado (US043)",
             description="Nunca envie número completo ou CVV (422). Final 0000 simula recusa (402). "
                         "Repetir o mesmo `idTentativa` não duplica o pagamento.")
def pagar(pedido_id: UUID, dados: Pagamento, atual: dict = Depends(conta_autenticada),
          conn: Connection = Depends(get_connection)):
    return pagamento_service.pagar(conn, atual, pedido_id, dados.bandeira, dados.ultimos_quatro,
                                   dados.parcelas, dados.id_tentativa)


@router.post("/{pedido_id}/envio", summary="Vendedor marca em transporte (US042)")
def enviar(pedido_id: UUID, atual: dict = Depends(conta_autenticada), conn: Connection = Depends(get_connection)):
    return pedido_service.registrar_envio(conn, atual, pedido_id)


@router.post("/{pedido_id}/recebimento", summary="Comprador confirma o recebimento (US042)")
def receber(pedido_id: UUID, dados: Recebimento | None = None, atual: dict = Depends(conta_autenticada),
            conn: Connection = Depends(get_connection)):
    return pedido_service.confirmar_recebimento(conn, atual, pedido_id,
                                                dados.observacao_entrega if dados else None)


@router.post("/{pedido_id}/avaliacoes", status_code=201, summary="Avaliar a outra parte (US034)")
def avaliar(pedido_id: UUID, dados: Avaliacao, atual: dict = Depends(conta_autenticada),
            conn: Connection = Depends(get_connection)):
    return avaliacao_service.avaliar(conn, atual, pedido_id, dados.nota, dados.comentario)


@router.get("/{pedido_id}/avaliacoes/minha", summary="Minha avaliação deste pedido ou null (US034)")
def minha_avaliacao(pedido_id: UUID, atual: dict = Depends(conta_autenticada),
                    conn: Connection = Depends(get_connection)):
    return avaliacao_service.minha(conn, atual, pedido_id)

from uuid import UUID

from pydantic import BaseModel


class NovaMensagem(BaseModel):
    """Corpo para enviar mensagem. Remetente, conversa e destinatario nunca vem do cliente.

    `id` e opcional: para repetir um envio que falhou na rede, mande o mesmo UUID e a API
    responde com a mensagem ja gravada, sem duplicar a mensagem nem a notificacao.
    """

    id: UUID | None = None
    texto: str | None = None

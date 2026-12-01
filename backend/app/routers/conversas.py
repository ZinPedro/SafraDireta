"""Conversas de negociacao (US-028). Todas as rotas exigem login e valem so para os participantes."""
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Query, Response, UploadFile
from fastapi.responses import FileResponse
from psycopg import Connection

from app.database import get_connection
from app.deps import conta_autenticada
from app.errors import invalido, nao_encontrado
from app.schemas.conversa import NovaMensagem
from app.services import anexo_service, conversa_service, mensagem_service, midia_service

router = APIRouter(prefix="/api", tags=["Conversas"])


@router.post(
    "/anuncios/{anuncio_id}/conversas",
    summary="Iniciar conversa sobre um anúncio (US-028)",
    description="Comprador = conta da sessão; vendedor = dono do anúncio. "
                "Se a conversa já existe, devolve a mesma (200) em vez de criar outra (201).",
)
def iniciar(
    anuncio_id: UUID,
    resposta: Response,
    corpo: NovaMensagem | None = None,
    atual: dict = Depends(conta_autenticada),
    conn: Connection = Depends(get_connection),
):
    if corpo is not None and (corpo.texto or "").strip():
        conversa, mensagem, criada = mensagem_service.iniciar_e_enviar(
            conn, atual, anuncio_id, corpo.texto, corpo.id
        )
        resposta.status_code = 201 if criada else 200
        return {**conversa, "mensagem": mensagem}
    conversa, criada = conversa_service.iniciar(conn, atual, anuncio_id)
    resposta.status_code = 201 if criada else 200
    return conversa


@router.get(
    "/anuncios/{anuncio_id}/conversa",
    summary="Minha conversa neste anúncio",
    description="Ponto de entrada do detalhe do anúncio: 200 se o comprador já conversa, 404 se ainda não.",
)
def minha_conversa(
    anuncio_id: UUID,
    atual: dict = Depends(conta_autenticada),
    conn: Connection = Depends(get_connection),
):
    return conversa_service.da_conta_no_anuncio(conn, anuncio_id, atual["conta_id"])


@router.get(
    "/conversas",
    summary="Minhas negociações",
    description="Conversas em que a conta é comprador ou vendedor, da atividade mais recente para a mais antiga.",
)
def listar(
    pagina: int = Query(1, ge=1, le=2_147_483_647),
    tamanho: int = Query(20, ge=1, le=50),
    atual: dict = Depends(conta_autenticada),
    conn: Connection = Depends(get_connection),
):
    return conversa_service.listar(conn, atual["conta_id"], pagina, tamanho)


@router.get(
    "/conversas/{conversa_id}",
    summary="Detalhe de uma conversa",
    description="Só participantes. Quem não participa recebe 404.",
)
def detalhe(
    conversa_id: UUID,
    atual: dict = Depends(conta_autenticada),
    conn: Connection = Depends(get_connection),
):
    return conversa_service.obter(conn, conversa_id, atual["conta_id"])


@router.post(
    "/conversas/{conversa_id}/mensagens",
    status_code=201,
    summary="Enviar mensagem (US-029)",
    description="Remetente = conta da sessão. Reenvio com o mesmo `id` devolve a mensagem já gravada (200). "
                "Anúncio vendido ou cancelado bloqueia o envio (409).",
)
def enviar(
    conversa_id: UUID,
    corpo: NovaMensagem,
    resposta: Response,
    atual: dict = Depends(conta_autenticada),
    conn: Connection = Depends(get_connection),
):
    mensagem, criada = mensagem_service.enviar(conn, atual, conversa_id, corpo.texto, corpo.id)
    resposta.status_code = 201 if criada else 200
    return mensagem


@router.get(
    "/conversas/{conversa_id}/mensagens",
    summary="Mensagens da conversa",
    description="Ordem cronológica. Sem cursor: as mais recentes. `antes=<id>` carrega histórico, "
                "`depois=<id>` busca novas (polling). Não marca nada como lido.",
)
def mensagens(
    conversa_id: UUID,
    limite: int = Query(50, ge=1, le=100),
    antes: UUID | None = None,
    depois: UUID | None = None,
    atual: dict = Depends(conta_autenticada),
    conn: Connection = Depends(get_connection),
):
    return mensagem_service.listar(conn, atual, conversa_id, limite, antes, depois)


@router.post(
    "/conversas/{conversa_id}/lidas",
    summary="Marcar mensagens recebidas como lidas",
)
def lidas(
    conversa_id: UUID,
    atual: dict = Depends(conta_autenticada),
    conn: Connection = Depends(get_connection),
):
    return mensagem_service.marcar_lidas(conn, atual, conversa_id)


@router.post(
    "/conversas/{conversa_id}/mensagens/anexos",
    status_code=201,
    summary="Enviar mensagem com anexos (US-030)",
    description="Multipart: `arquivos` (1 a 5; imagem JPEG/PNG/WEBP ou PDF, até 10 MB cada), "
                "`texto` e `id` opcionais. O tipo é conferido pelo conteúdo do arquivo. "
                "Mesmas regras da mensagem de texto (participante, anúncio encerrado, idempotência).",
)
def enviar_com_anexos(
    conversa_id: UUID,
    resposta: Response,
    arquivos: list[UploadFile] = File(...),
    texto: str | None = Form(None),
    id: UUID | None = Form(None),
    atual: dict = Depends(conta_autenticada),
    conn: Connection = Depends(get_connection),
):
    lidos = []
    try:
        if len(arquivos) > anexo_service.MAX_ANEXOS:
            raise invalido(
                f"Envie no máximo {anexo_service.MAX_ANEXOS} arquivos por mensagem.",
                {"arquivos": "Muitos arquivos."},
            )
        for a in arquivos:
            # le 1 byte alem do limite: o servico recusa arquivo grande sem carregar tudo
            lidos.append((a.filename or "", a.file.read(anexo_service.MAX_TAMANHO + 1)))
    finally:
        for a in arquivos:
            a.file.close()
    mensagem, criada = mensagem_service.enviar(conn, atual, conversa_id, texto, id, lidos)
    resposta.status_code = 201 if criada else 200
    return mensagem


@router.get(
    "/conversas/{conversa_id}/anexos/{arquivo_id}/link",
    summary="Link temporário de um anexo",
    description="Só participantes. Devolve uma URL assinada, válida por 5 minutos, para abrir em <img> ou nova aba.",
)
def link_do_anexo(
    conversa_id: UUID,
    arquivo_id: UUID,
    atual: dict = Depends(conta_autenticada),
    conn: Connection = Depends(get_connection),
):
    return mensagem_service.link_anexo(conn, atual, conversa_id, arquivo_id)


@router.get(
    "/anexos/{token}",
    summary="Arquivo de um anexo pelo link temporário",
    description="Sem Bearer: quem autoriza é a assinatura do link. Expirado ou adulterado dá 404.",
)
def arquivo_do_anexo(token: str, conn: Connection = Depends(get_connection)):
    dados = anexo_service.arquivo_do_link(conn, token)
    caminho = midia_service.pasta_uploads() / dados["chave_storage"]
    if not caminho.is_file():
        raise nao_encontrado("Arquivo não encontrado.")
    return FileResponse(
        caminho,
        media_type=dados["mime_type"],
        filename=dados["nome_original"],
        content_disposition_type="inline",
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )

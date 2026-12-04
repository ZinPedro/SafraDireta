"""Rotas publicas (sem login): catalogo, detalhe do anuncio e arquivos das midias."""
from decimal import Decimal
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from fastapi.responses import FileResponse
from psycopg import Connection

from app.config import get_settings
from app.database import get_connection
from app.errors import nao_encontrado
from app.services import catalogo_service

router = APIRouter(prefix="/api", tags=["Catálogo"])


@router.get(
    "/anuncios",
    summary="Catálogo de anúncios (Sprint 3)",
    description="Público. Só anúncios PUBLICADOS e LIBERADOS. Filtros opcionais, ordenação e paginação.",
)
def catalogo(
    q: str | None = Query(None, max_length=100, description="Palavra-chave (US20)"),
    busca: str | None = Query(None, max_length=100, description="Alias para palavra-chave"),
    categoria_id: str | None = Query(None, description="UUID da categoria (US21)"),
    categoria: str | None = Query(None, description="Categoria ANIMAL ou GRAOS"),
    cultura: str | None = Query(None, description="Cultura do lote agrícola"),
    uf: str | None = Query(None, description="UF do anúncio"),
    preco_min: Decimal | None = Query(None, ge=0),
    preco_max: Decimal | None = Query(None, ge=0),
    peso_min: Decimal | None = Query(None, ge=0),
    peso_max: Decimal | None = Query(None, ge=0),
    precoMin: Decimal | None = Query(None, ge=0),
    precoMax: Decimal | None = Query(None, ge=0),
    pesoMin: Decimal | None = Query(None, ge=0),
    pesoMax: Decimal | None = Query(None, ge=0),
    vendedorId: UUID | None = Query(None, description="Só os anúncios deste vendedor (vitrine do produtor, US-035)"),
    origemUf: str | None = Query(None, min_length=2, max_length=2, description="UF de origem (US022)"),
    origemCidade: str | None = Query(None, max_length=120, description="Município de origem (US022)"),
    raio: float | None = Query(None, gt=0, le=20000, description="Raio em km, só com origemCidade (US022)"),
    ordem: str = Query("recentes", description="Ordenação (US24); menor_distancia exige origemCidade (US022)"),
    pagina: int = Query(1, ge=1),
    tamanho: int = Query(12, ge=1, le=50),
    conn: Connection = Depends(get_connection),
):
    filtros = {
        "q": q or busca,
        "categoria_id": categoria_id,
        "categoria": categoria,
        "cultura": cultura,
        "uf": uf,
        "preco_min": preco_min if preco_min is not None else precoMin,
        "preco_max": preco_max if preco_max is not None else precoMax,
        "peso_min": peso_min if peso_min is not None else pesoMin,
        "peso_max": peso_max if peso_max is not None else pesoMax,
        "vendedor_id": vendedorId,
        "origem_uf": origemUf,
        "origem_cidade": origemCidade,
        "raio": raio,
        "ordem": ordem,
        "pagina": pagina,
        "tamanho": tamanho,
    }
    return catalogo_service.listar_catalogo(conn, filtros)


@router.get(
    "/anuncios/{anuncio_id}",
    summary="Detalhe do anúncio (US019)",
    description="Público. Anúncio pausado, vendido ou inexistente retorna 404.",
)
def detalhe(anuncio_id: UUID, conn: Connection = Depends(get_connection)):
    return catalogo_service.detalhe_publico(conn, anuncio_id)


@router.get(
    "/anuncios/{anuncio_id}/localizacao",
    summary="Localização aproximada do anúncio (US-033)",
    description="Público. Só município, UF, região e, quando houver, um ponto com raio de incerteza "
                "(mínimo 1 km). Nunca traz o endereço de retirada. Anúncio fora do ar dá 404.",
)
def localizacao(anuncio_id: UUID, conn: Connection = Depends(get_connection)):
    return catalogo_service.localizacao_publica(conn, anuncio_id)


@router.get(
    "/midias/{midia_id}",
    summary="Arquivo de uma foto ou vídeo do anúncio",
    description="Público. Só para mídias de anúncios ATIVOS. Serve o arquivo para o front exibir.",
)
def arquivo_da_midia(midia_id: UUID, conn: Connection = Depends(get_connection)):
    dados = catalogo_service.arquivo_da_midia(conn, midia_id)
    caminho = get_settings().upload_dir / dados["chave_storage"]
    if not caminho.is_file():
        raise nao_encontrado("Arquivo não encontrado.")
    return FileResponse(caminho, media_type=dados["mime_type"])

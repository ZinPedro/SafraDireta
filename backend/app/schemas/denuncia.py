"""Entrada da denuncia de anuncio (US037). Os sete motivos seguem adReportsStorage.ts do front."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationInfo, field_validator
from pydantic.alias_generators import to_camel

CATEGORIAS = ("SUSPEITA_FRAUDE", "FOTOS_ENGANOSAS", "LOTE_JA_VENDIDO", "LOCALIZACAO_FALSA",
              "DOCUMENTACAO_SUSPEITA", "CONTEUDO_INADEQUADO", "OUTRO")
EXIGEM_DESCRICAO = ("OUTRO", "SUSPEITA_FRAUDE")
MIN_DESCRICAO = 15
MAX_DESCRICAO = 600


class NovaDenuncia(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    categoria: Literal["SUSPEITA_FRAUDE", "FOTOS_ENGANOSAS", "LOTE_JA_VENDIDO", "LOCALIZACAO_FALSA",
                       "DOCUMENTACAO_SUSPEITA", "CONTEUDO_INADEQUADO", "OUTRO"]
    descricao: str = Field("", max_length=2000)

    @field_validator("descricao")
    @classmethod
    def _descricao(cls, v: str, info: ValidationInfo) -> str:
        v = v.strip()
        if len(v) > MAX_DESCRICAO:
            raise ValueError(f"A descrição deve ter no máximo {MAX_DESCRICAO} caracteres.")
        if info.data.get("categoria") in EXIGEM_DESCRICAO and len(v) < MIN_DESCRICAO:
            raise ValueError(f"Para este motivo, detalhe o ocorrido com pelo menos {MIN_DESCRICAO} caracteres.")
        return v


class DecisaoModeracao(BaseModel):
    """Decisao do moderador sobre as denuncias abertas de um anuncio (US038)."""
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    acao: Literal["DESCARTAR", "PAUSAR", "BLOQUEAR"]
    motivo: str = Field(max_length=2000)

    @field_validator("motivo")
    @classmethod
    def _motivo(cls, v: str) -> str:
        v = v.strip()
        if len(v) < 5:
            raise ValueError("Informe uma justificativa formal com pelo menos 5 caracteres.")
        if len(v) > MAX_DESCRICAO:
            raise ValueError(f"A justificativa deve ter no máximo {MAX_DESCRICAO} caracteres.")
        return v

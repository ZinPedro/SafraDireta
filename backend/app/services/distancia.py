"""Coordenadas dos municipios (US022). Mesma base do front (municipiosCoordenadas.json).

A chave e UF|nome, sem acento e em minusculas, igual ao front. A distancia em si e calculada no
banco, pela funcao distancia_municipal_km, para o filtro e a ordenacao usarem o mesmo numero.
"""
import json
import unicodedata
from pathlib import Path

_BASE = Path(__file__).resolve().parents[1] / "data" / "municipios_coordenadas.json"
_COORDENADAS: dict[str, list[float]] = json.loads(_BASE.read_text(encoding="utf-8"))


def _normalizar(nome: str) -> str:
    texto = unicodedata.normalize("NFD", " ".join(nome.split()))
    return "".join(c for c in texto if not unicodedata.combining(c)).lower().strip()


def coordenadas(cidade: str | None, uf: str | None) -> tuple[float, float] | None:
    """(latitude, longitude) do centro do municipio, ou None se nao constar na base."""
    if not cidade or not uf:
        return None
    par = _COORDENADAS.get(f"{uf.strip().upper()}|{_normalizar(cidade)}")
    return (par[0], par[1]) if par else None

"""Configuracoes da aplicacao, lidas do ambiente (.env)."""
import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv # carrega o .env aqui para as configuracoes do back


def _carregar_env() -> None:
    caminho = Path(os.environ.get(
        "SAFRADIRETA_ENV_FILE", str(Path(__file__).resolve().parents[1] / ".env")
    ))
    load_dotenv(caminho, override=False)


@dataclass(frozen=True)
class Settings:
    cors_origins: list[str]
    sessao_horas: int
    upload_dir: Path
    anexo_secret: bytes
    frontend_url: str
    recuperacao_minutos: int
    smtp_host: str
    smtp_port: int
    smtp_user: str
    smtp_password: str
    smtp_from: str
    brevo_api_key: str = ""
    resend_api_key: str = ""


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    # Com o cache, o .env e lido uma unica vez, e nao a cada login ou cadastro.
    _carregar_env()
    origens = os.environ.get("CORS_ORIGINS", "http://localhost:5173")
    return Settings(
    cors_origins=[o.strip() for o in origens.split(",") if o.strip()],
    sessao_horas=int(os.environ.get("SESSAO_HORAS", "12")),
    upload_dir=Path(
        os.environ.get(
            "UPLOAD_DIR",
            str(Path(__file__).resolve().parents[1] / "uploads"),
        )
    ).resolve(),
    # Chave dos links temporarios de anexo. Em producao defina ANEXO_SECRET; sem ela, em dev,
    # deriva da senha do banco para nao quebrar entre reinicios.
    anexo_secret=(
        os.environ.get("ANEXO_SECRET")
        or "safradireta-anexo:" + os.environ.get("PGPASSWORD", "dev")
    ).encode(),
    # Base do link de recuperacao de senha e validade do token, em minutos.
    frontend_url=os.environ.get("FRONTEND_URL", "http://localhost:5173").rstrip("/"),
    recuperacao_minutos=int(os.environ.get("RECUPERACAO_MINUTOS", "30")),
    # Envio de e-mail (SMTP ou API HTTP para ambientes que bloqueiam portas SMTP).
    smtp_host=os.environ.get("SMTP_HOST", "").strip(),
    smtp_port=int(os.environ.get("SMTP_PORT", "587")),
    smtp_user=os.environ.get("SMTP_USER", "").strip(),
    smtp_password=os.environ.get("SMTP_PASSWORD", ""),
    smtp_from=os.environ.get("SMTP_FROM", "").strip(),
    brevo_api_key=os.environ.get("BREVO_API_KEY", "").strip(),
    resend_api_key=os.environ.get("RESEND_API_KEY", "").strip(),
)
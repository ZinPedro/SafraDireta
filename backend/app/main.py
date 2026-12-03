from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from psycopg import Error
from psycopg_pool import ConnectionPool, PoolTimeout

from app.config import get_settings
from app.database import create_pool, get_pool
from app.errors import registrar_handlers

from app.routers import admin, admin_denuncias, anuncios, auth, catalogo, categorias, conversas, denuncias, documentos, favoritos, frete, notificacoes, perfis, termos, vendedores
from app.deps import liberar_reservas_vencidas
from app.routers import carrinho, pedidos


@asynccontextmanager
async def lifespan(app: FastAPI):
    pool = create_pool()
    try:
        # A API so inicia quando consegue conectar ao banco.
        pool.open(wait=True, timeout=10)
        app.state.db_pool = pool
        yield
    finally:
        pool.close()


app = FastAPI(
    title="SafraDireta API",
    description="API do marketplace SafraDireta: cadastro PF e PJ, autenticacao, perfil e habilitacao de vendedor.",
    version="0.2.0",
    lifespan=lifespan,
)

settings = get_settings()
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)
registrar_handlers(app)
_RESERVAS = [Depends(liberar_reservas_vencidas)]
app.include_router(admin.router)
app.include_router(admin_denuncias.router)
app.include_router(auth.router)
app.include_router(termos.router)
app.include_router(vendedores.router)
app.include_router(categorias.router)
app.include_router(anuncios.router, dependencies=_RESERVAS)
app.include_router(anuncios.ciclo_router, dependencies=_RESERVAS)
app.include_router(documentos.router)
app.include_router(favoritos.router)
app.include_router(catalogo.router, dependencies=_RESERVAS)
app.include_router(conversas.router)
app.include_router(notificacoes.router)
app.include_router(perfis.router)
app.include_router(frete.router, dependencies=_RESERVAS)
app.include_router(denuncias.router)
app.include_router(auth.perfil_router)
app.include_router(carrinho.router, dependencies=_RESERVAS)
app.include_router(pedidos.router, dependencies=_RESERVAS)


@app.get("/health", tags=["Saude"])
def health():
    return {"status": "ok"}


@app.get("/health/db", tags=["Saude"])
def health_db(pool: ConnectionPool = Depends(get_pool)):
    try:
        with pool.connection() as conn:
            ready = conn.execute(
                "SELECT to_regclass('safradireta.conta') IS NOT NULL AS pronto"
            ).fetchone()["pronto"]
            if not ready:
                raise HTTPException(status_code=503, detail="Estrutura do banco indisponivel")
    except (Error, PoolTimeout):
        # Nao expor host, senha, query ou stacktrace na resposta HTTP.
        raise HTTPException(status_code=503, detail="Banco indisponivel") from None
    return {"status": "ok", "database": "conectado"}
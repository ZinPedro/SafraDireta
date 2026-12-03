"""Perfil publico de uma conta, visto por outras pessoas (US-035).

Mostra so o que a pessoa ja exibe na plataforma: nome publico, foto, desde quando participa e, se
for vendedor habilitado, os dados da propriedade. Nada de e-mail, documento, endereco, telefone de
recuperacao ou dados de verificacao.
"""
from psycopg import Connection

from app.errors import nao_encontrado
from app.services import avaliacao_service
from app.services.conversa_service import _AVATAR, _NOME

# Uma conta suspensa ou banida continua com perfil basico, mas sem a vitrine de vendedor.
_VENDEDOR_ATIVO = """h.estado = 'HABILITADO' AND h.banido_em IS NULL
                     AND (h.suspenso_ate IS NULL OR h.suspenso_ate <= now())"""


def obter(conn: Connection, conta_id, visitante: dict | None) -> dict:
    linha = conn.execute(
        f"""SELECT c.id, c.tipo, c.criado_em, {_NOME.format(p='')} AS nome, {_AVATAR.format(p='')} AS avatar,
                   (h.conta_id IS NOT NULL AND {_VENDEDOR_ATIVO}) AS vendedor_ativo,
                   h.nome_propriedade, h.bio, h.municipio, h.uf, h.categorias, h.telefone_comercial,
                   h.possui_transportadora,
                   EXISTS (SELECT 1 FROM safradireta.selo_vendedor s WHERE s.vendedor_id = c.id
                           AND s.revogado_em IS NULL) AS possui_selo_verificado
            FROM safradireta.conta c
            LEFT JOIN safradireta.perfil_pf pf ON pf.conta_id = c.id
            LEFT JOIN safradireta.empresa e ON e.conta_id = c.id
            LEFT JOIN safradireta.habilitacao_vendedor h ON h.conta_id = c.id
            WHERE c.id = %s AND c.tipo IN ('PF', 'PJ') AND c.estado = 'ATIVA'""",
        (conta_id,),
    ).fetchone()
    if linha is None:
        raise nao_encontrado("Perfil não encontrado.")

    vendedor = None
    if linha["vendedor_ativo"]:
        lotes = conn.execute(
            """SELECT count(*) AS n FROM safradireta.anuncio a
               WHERE a.vendedor_id = %s AND a.estado_comercial = 'ATIVO' AND a.estado_moderacao = 'LIBERADO'""",
            (conta_id,),
        ).fetchone()["n"]
        vendedor = {
            "nomePropriedade": linha["nome_propriedade"],
            "bio": linha["bio"],
            "cidade": linha["municipio"],
            "uf": linha["uf"],
            "categorias": list(linha["categorias"] or []),
            "possuiTransporte": bool(linha["possui_transportadora"]),
            "seloVerificado": linha["possui_selo_verificado"],
            "lotesAtivos": lotes,
            # Contato comercial so para quem esta logado: evita coleta em massa por visitantes anonimos.
            "telefoneComercial": linha["telefone_comercial"] if visitante else None,
        }
    resumo, avaliacoes = avaliacao_service.reputacao(conn, conta_id)
    return {
        "id": str(linha["id"]),
        "tipo": linha["tipo"],
        "nome": linha["nome"],
        "avatarUrl": linha["avatar"],
        "membroDesde": linha["criado_em"],
        "vendedor": vendedor,
        "reputacao": resumo,
        "avaliacoes": avaliacoes,
    }

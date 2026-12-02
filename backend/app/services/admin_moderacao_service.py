"""Perfil e cadastro de contas vistos pelo administrador, para moderacao (US-044).

Dados pessoais completos so existem na ficha, e cada consulta a uma ficha fica registrada na
auditoria (quem viu, quando, qual conta). A listagem mostra o documento mascarado.
"""
from psycopg import Connection
from psycopg.types.json import Jsonb

from app.errors import nao_encontrado
from app.services.conversa_service import _AVATAR, _NOME

ESTADOS = ("HABILITADO", "SUSPENSO", "BANIDO")

# Estado exibido ao admin, derivado da conta e da habilitacao de vendedor.
_ESTADO = """CASE
    WHEN h.banido_em IS NOT NULL THEN 'BANIDO'
    WHEN c.estado = 'SUSPENSA' OR h.suspenso_ate > now() THEN 'SUSPENSO'
    ELSE h.estado
END"""

_BASE = f"""
FROM safradireta.conta c
JOIN safradireta.habilitacao_vendedor h ON h.conta_id = c.id
LEFT JOIN safradireta.perfil_pf pf ON pf.conta_id = c.id
LEFT JOIN safradireta.empresa e ON e.conta_id = c.id
WHERE c.tipo IN ('PF', 'PJ')
"""


def mascarar_documento(doc: str | None) -> str | None:
    d = "".join(ch for ch in (doc or "") if ch.isdigit())
    if len(d) == 11:
        return f"***.{d[3:6]}.{d[6:9]}-**"
    if len(d) == 14:
        return f"**.***.{d[5:8]}/{d[8:12]}-**"
    return None


def _auditar(conn: Connection, admin: dict, acao: str, conta_id, resumo: dict | None = None) -> None:
    conn.execute(
        """INSERT INTO safradireta.evento_auditoria
               (conta_ator_id, sessao_id, origem, acao, entidade, entidade_id, resumo)
           VALUES (%s, %s, 'API', %s, 'conta', %s, %s)""",
        (admin["conta_id"], admin["sessao_id"], acao, conta_id, Jsonb(resumo or {})),
    )


def listar(conn: Connection, busca: str | None, estado: str | None, revisado: bool | None,
           pagina: int, tamanho: int) -> dict:
    onde, p = [], {"limite": tamanho, "desloc": (pagina - 1) * tamanho}
    if busca:
        # nome, nome da propriedade ou e-mail; o % e o _ digitados pelo admin valem como texto
        trecho = busca.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        p["busca"] = f"%{trecho}%"
        onde.append(f"""({_NOME.format(p='')} ILIKE %(busca)s OR h.nome_propriedade ILIKE %(busca)s
                         OR c.email_acesso ILIKE %(busca)s)""")
    if estado:
        p["estado"] = estado
        onde.append(f"({_ESTADO}) = %(estado)s")
    if revisado is not None:
        p["revisado"] = revisado
        onde.append("h.revisado_pelo_admin = %(revisado)s")
    filtro = "".join(f" AND {o}" for o in onde)

    total = conn.execute(f"SELECT count(*) AS n {_BASE} {filtro}", p).fetchone()["n"]
    linhas = conn.execute(
        f"""SELECT c.id, c.tipo, c.criado_em, {_NOME.format(p='')} AS nome, h.nome_propriedade,
                   h.municipio, h.uf, h.revisado_pelo_admin, ({_ESTADO}) AS estado,
                   COALESCE(pf.cpf, e.cnpj) AS documento
            {_BASE} {filtro}
            ORDER BY c.criado_em DESC, c.id DESC LIMIT %(limite)s OFFSET %(desloc)s""",
        p,
    ).fetchall()
    return {
        "itens": [{
            "id": str(l["id"]),
            "tipoDocumento": "CNPJ" if l["tipo"] == "PJ" else "CPF",
            "nome": l["nome"],
            "farmName": l["nome_propriedade"],
            "documento": mascarar_documento(l["documento"]),
            "cidade": l["municipio"],
            "uf": l["uf"],
            "dataEntrada": l["criado_em"],
            "estado": l["estado"],
            "revisadoPeloAdmin": l["revisado_pelo_admin"],
        } for l in linhas],
        "pagina": pagina, "tamanho": tamanho, "total": total,
    }


def ficha(conn: Connection, admin: dict, conta_id) -> dict:
    c = conn.execute(
        f"""SELECT c.id, c.tipo, c.email_acesso, c.telefone_recuperacao, c.criado_em,
                   {_NOME.format(p='')} AS nome, {_AVATAR.format(p='')} AS avatar,
                   COALESCE(pf.cpf, e.cnpj) AS documento,
                   h.nome_propriedade, h.bio, h.municipio, h.uf, h.categorias, h.telefone_comercial,
                   h.possui_transportadora, h.revisado_pelo_admin,
                   h.auditado_em, h.observacoes_auditoria, h.motivo_punicao, h.suspenso_ate,
                   h.banido_em, ({_ESTADO}) AS estado,
                   (SELECT s.concedido_em FROM safradireta.selo_vendedor s
                     WHERE s.vendedor_id = h.conta_id AND s.revogado_em IS NULL) AS selo_em,
                   (SELECT {_NOME.format(p='')} FROM safradireta.selo_vendedor s
                      JOIN safradireta.conta c ON c.id = s.concedido_por
                      LEFT JOIN safradireta.perfil_pf pf ON pf.conta_id = c.id
                      LEFT JOIN safradireta.empresa e ON e.conta_id = c.id
                     WHERE s.vendedor_id = h.conta_id AND s.revogado_em IS NULL) AS selo_por,
                   (SELECT {_NOME.format(p='')} FROM safradireta.conta c
                      LEFT JOIN safradireta.perfil_pf pf ON pf.conta_id = c.id
                      LEFT JOIN safradireta.empresa e ON e.conta_id = c.id
                     WHERE c.id = h.auditado_por) AS auditado_por
            {_BASE} AND c.id = %s""",
        (conta_id,),
    ).fetchone()
    if c is None:
        raise nao_encontrado("Conta de produtor não encontrada.")

    endereco = conn.execute(
        """SELECT cep, logradouro, numero, complemento, bairro, municipio, uf
           FROM safradireta.endereco WHERE conta_id = %s AND ativo
           ORDER BY principal DESC, id LIMIT 1""",
        (conta_id,),
    ).fetchone()
    anuncios = conn.execute(
        """SELECT count(*) AS total,
                  count(*) FILTER (WHERE estado_comercial = 'ATIVO' AND estado_moderacao = 'LIBERADO') AS ativos,
                  count(*) FILTER (WHERE estado_comercial = 'PAUSADO') AS pausados,
                  count(*) FILTER (WHERE estado_moderacao <> 'LIBERADO') AS bloqueados
           FROM safradireta.anuncio WHERE vendedor_id = %s""",
        (conta_id,),
    ).fetchone()
    representante = None
    if c["tipo"] == "PJ":
        representante = conn.execute(
            """SELECT nome, cpf, vinculo FROM safradireta.representante_empresa
               WHERE empresa_id = %s AND fim_vigencia IS NULL ORDER BY inicio_vigencia DESC LIMIT 1""",
            (conta_id,),
        ).fetchone()
    documentos = conn.execute(
        """SELECT DISTINCT ON (d.tipo_documento) d.id, d.tipo_documento, d.status, d.motivo_recusa,
                  d.enviado_em, d.atualizado_em, d.is_nova_versao
           FROM safradireta.documento_verificacao d
           JOIN safradireta.verificacao v ON v.id = d.verificacao_id
           WHERE v.conta_id = %s
           ORDER BY d.tipo_documento, d.enviado_em DESC, d.id""",
        (conta_id,),
    ).fetchall()
    historico = conn.execute(
        f"""SELECT p.id, p.tipo, p.motivo, p.prazo_dias, p.suspenso_ate, p.criado_em,
                   {_NOME.format(p='')} AS autor
            FROM safradireta.historico_punicao p
            JOIN safradireta.conta c ON c.id = p.autor_id
            LEFT JOIN safradireta.perfil_pf pf ON pf.conta_id = c.id
            LEFT JOIN safradireta.empresa e ON e.conta_id = c.id
            WHERE p.conta_id = %s ORDER BY p.criado_em DESC, p.id DESC""",
        (conta_id,),
    ).fetchall()

    # Consultar dados pessoais completos e um acesso auditavel.
    _auditar(conn, admin, "ADMIN_CONSULTA_FICHA", conta_id)

    return {
        "id": str(c["id"]),
        "tipoDocumento": "CNPJ" if c["tipo"] == "PJ" else "CPF",
        "isPJ": c["tipo"] == "PJ",
        "nome": c["nome"],
        "documento": c["documento"],
        "email": c["email_acesso"],
        "telefone": c["telefone_comercial"] or c["telefone_recuperacao"],
        "avatarUrl": c["avatar"],
        "dataEntrada": c["criado_em"],
        "estado": c["estado"],
        "motivoPunicao": c["motivo_punicao"],
        "suspensoAte": c["suspenso_ate"],
        "banidoEm": c["banido_em"],
        "revisadoPeloAdmin": c["revisado_pelo_admin"],
        "auditadoEm": c["auditado_em"],
        "auditadoPor": c["auditado_por"],
        "observacoesAuditoria": c["observacoes_auditoria"],
        "farmName": c["nome_propriedade"],
        "bio": c["bio"],
        "endereco": None if endereco is None else {
            "cep": endereco["cep"], "logradouro": endereco["logradouro"], "numero": endereco["numero"],
            "complemento": endereco["complemento"], "bairro": endereco["bairro"],
            "cidade": endereco["municipio"], "uf": endereco["uf"],
        },
        "hasOwnTransport": bool(c["possui_transportadora"]),
        "seloVerificado": c["selo_em"] is not None,
        "seloVerificadoEm": c["selo_em"],
        "seloVerificadoPor": c["selo_por"],
        "categories": list(c["categorias"] or []),
        "totalAnuncios": anuncios["total"],
        "anunciosAtivos": anuncios["ativos"],
        "anunciosPausados": anuncios["pausados"],
        "anunciosBloqueados": anuncios["bloqueados"],
        "representante": representante,
        "documentos": [{
            "id": str(d["id"]), "tipo": d["tipo_documento"], "status": d["status"],
            "motivoRecusa": d["motivo_recusa"], "enviadoEm": d["enviado_em"],
            "atualizadoEm": d["atualizado_em"], "novaVersao": d["is_nova_versao"],
        } for d in documentos],
        "historicoPunicoes": [{
            "id": str(h["id"]), "tipo": h["tipo"], "motivo": h["motivo"], "prazoDias": h["prazo_dias"],
            "suspensoAte": h["suspenso_ate"], "data": h["criado_em"], "autor": h["autor"],
        } for h in historico],
    }


def auditar(conn: Connection, admin: dict, conta_id, revisado: bool, observacoes: str | None) -> dict:
    """Registra a revisao interna da conta: quem revisou, quando e a observacao."""
    observacoes = (observacoes or "").strip() or None
    with conn.transaction():
        linha = conn.execute(
            """UPDATE safradireta.habilitacao_vendedor h
               SET revisado_pelo_admin = %s, auditado_em = now(), auditado_por = %s,
                   observacoes_auditoria = %s
               FROM safradireta.conta c
               WHERE h.conta_id = %s AND c.id = h.conta_id AND c.tipo IN ('PF', 'PJ')
               RETURNING h.revisado_pelo_admin, h.auditado_em, h.observacoes_auditoria""",
            (revisado, admin["conta_id"], observacoes, conta_id),
        ).fetchone()
        if linha is None:
            raise nao_encontrado("Conta de produtor não encontrada.")
        _auditar(conn, admin, "ADMIN_AUDITORIA_CONTA", conta_id, {"revisado": revisado})
    return {
        "revisadoPeloAdmin": linha["revisado_pelo_admin"],
        "auditadoEm": linha["auditado_em"],
        "auditadoPor": admin["nome"],
        "observacoesAuditoria": linha["observacoes_auditoria"],
    }

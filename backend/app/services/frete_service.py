"""Cotacao de frete (US041). Porta de freightCalculator.ts: o servidor recalcula e grava a ultima
simulacao por comprador e anuncio (UPSERT em cotacao_frete). E uma simulacao: nao gera pedido nem cobranca.
"""
from decimal import ROUND_HALF_UP, Decimal
from math import ceil

from psycopg import Connection
from psycopg.types.json import Jsonb

from app.errors import ErroApp, invalido, nao_encontrado, proibido
from app.services import distancia
from app.services.localizacao import validar_municipio

D = Decimal
FATOR_RODOVIARIO = D("1.2")
DISTANCIA_MINIMA_KM = 25

ANIMAL_CAP_CABECAS = 28
ANIMAL_CAP_KG = D(14000)
ANIMAL_TAXA_EMBARQUE = D(450)
ANIMAL_TAXA_KM = D("7.8")
ANIMAL_PISO_VIAGEM = D(1200)

GRAOS_CAP_TON = D(37)
GRAOS_TAXA_OPERACIONAL = D(350)
GRAOS_TAXA_TON_KM = D("0.24")
GRAOS_PISO_VIAGEM = D(950)

MARGEM = D("0.15")
SEGURO = D("0.004")
TRANSPORTADORA = "SafraLog Transportes Agro"


def _r2(v: Decimal) -> Decimal:
    return v.quantize(D("0.01"), ROUND_HALF_UP)


def _inteiro(v: Decimal) -> int:
    return int(v.quantize(D(1), ROUND_HALF_UP))


def prazo_estimado(rodoviaria_km: int) -> str:
    if rodoviaria_km <= 250:
        return "1 a 2 dias úteis"
    if rodoviaria_km <= 700:
        return "2 a 4 dias úteis"
    return "4 a 7 dias úteis"


def calcular_safralog(*, animal: bool, preco_lote: Decimal, peso_kg: Decimal | None, cabecas: int,
                      sacas: Decimal, geodesica_km: int) -> dict:
    """Motor puro. Devolve o objeto FreightQuote sem os municipios (quem chama acrescenta)."""
    rodoviaria = max(DISTANCIA_MINIMA_KM, _inteiro(D(geodesica_km) * FATOR_RODOVIARIO))
    piso_aplicado = False

    if animal:
        veiculo = "Caminhão Boiadeiro"
        kg = peso_kg or D(0)
        viagens = max(1, ceil((cabecas or 1) / ANIMAL_CAP_CABECAS), ceil(kg / ANIMAL_CAP_KG) if kg > 0 else 1)
        bruto = ANIMAL_TAXA_EMBARQUE + ANIMAL_TAXA_KM * rodoviaria
        piso_aplicado = bruto < ANIMAL_PISO_VIAGEM
        base = _r2(viagens * max(ANIMAL_PISO_VIAGEM, bruto))
    else:
        veiculo = "Carreta Graneleira"
        ton = peso_kg / 1000 if peso_kg else sacas * 60 / 1000
        efetivo = max(D("0.1"), ton)
        viagens = max(1, ceil(efetivo / GRAOS_CAP_TON))
        restante, soma = efetivo, D(0)
        for _ in range(viagens):
            carga = min(GRAOS_CAP_TON, restante)
            restante = max(D(0), restante - carga)
            bruto = GRAOS_TAXA_OPERACIONAL + GRAOS_TAXA_TON_KM * carga * rodoviaria
            piso_aplicado = piso_aplicado or bruto < GRAOS_PISO_VIAGEM
            soma += max(GRAOS_PISO_VIAGEM, bruto)
        base = _r2(soma)

    margem = _r2(base * MARGEM)
    operacional = _r2(base + margem)
    seguro = _r2(max(D(0), preco_lote) * SEGURO)
    total = _r2(operacional + seguro)  # taxa da plataforma: zero na Sprint 5

    if animal:
        arrobas = (peso_kg / 15) if peso_kg else D(cabecas) * 15
        impacto, unidade = (_r2(total / arrobas) if arrobas > 0 else D(0)), "@"
    else:
        impacto, unidade = (_r2(total / sacas) if sacas > 0 else D(0)), "saca"

    return {
        "modalidade": "SAFRALOG", "transportadora": TRANSPORTADORA,
        "distanciaGeodesicaKm": geodesica_km, "distanciaRodoviariaKm": rodoviaria,
        "tipoVeiculo": veiculo, "numeroViagens": viagens,
        "custoBaseViagens": float(base), "margemOperacional": float(margem),
        "freteOperacional": float(operacional), "seguroCarga": float(seguro), "taxaPlataforma": 0,
        "valorTotalFrete": float(total), "prazoEstimado": prazo_estimado(rodoviaria),
        "impactoUnitario": float(impacto), "unidadeImpacto": unidade, "pisoMinimoAplicado": piso_aplicado,
    }


def _anuncio_cotavel(conn: Connection, anuncio_id) -> dict:
    a = conn.execute(
        """SELECT a.vendedor_id, a.preco_lote, a.peso_total_kg, l.municipio_publico, l.uf_publica,
                  la.quantidade_animais, lg.quantidade AS sacas
           FROM safradireta.anuncio a
           LEFT JOIN safradireta.localizacao_anuncio l ON l.anuncio_id = a.id
           LEFT JOIN safradireta.lote_animal la ON la.anuncio_id = a.id
           LEFT JOIN safradireta.lote_agricola lg ON lg.anuncio_id = a.id
           WHERE a.id = %s AND a.estado_comercial = 'ATIVO' AND a.estado_moderacao = 'LIBERADO'""",
        (anuncio_id,),
    ).fetchone()
    if a is None:
        raise nao_encontrado("Anúncio não encontrado.")
    return a


def _formatar(anuncio_id, modalidade, cidade, uf, total, memoria, atualizado_em) -> dict:
    return {"anuncioId": str(anuncio_id), "modalidade": modalidade, "destinoCidade": cidade or "",
            "destinoUf": uf or "", "valorTotalFrete": float(total), "quote": memoria, "atualizadoEm": atualizado_em}


def cotar(conn: Connection, atual: dict, anuncio_id, modalidade: str, cidade: str | None, uf: str | None) -> dict:
    if atual["tipo"] == "ADMIN":
        raise proibido("Contas administrativas não simulam frete.")
    a = _anuncio_cotavel(conn, anuncio_id)
    if a["vendedor_id"] == atual["conta_id"]:
        raise proibido("Você não pode cotar frete do próprio anúncio.")

    cidade = " ".join((cidade or "").split()) or None
    uf = (uf or "").strip().upper() or None
    if modalidade == "FOB":
        # Retirada na origem: frete zero e nenhuma memoria de calculo.
        total, memoria = D(0), None
    else:
        if not cidade or not uf:
            raise invalido("Informe o município e a UF de destino.",
                           {"destinoCidade": "Informe o município de destino.", "destinoUf": "Informe a UF de destino."})
        if not validar_municipio(cidade, uf):
            raise invalido("Município de destino não encontrado.", {"destinoCidade": "Município não encontrado nesta UF."})
        destino = distancia.coordenadas(cidade, uf)
        origem = distancia.coordenadas(a["municipio_publico"], a["uf_publica"])
        if destino is None or origem is None:
            raise ErroApp(422, "FRETE_INDISPONIVEL",
                          "Não foi possível localizar a origem ou o destino para calcular o frete.")
        geodesica = conn.execute(
            "SELECT safradireta.distancia_municipal_km(%s, %s, %s, %s) AS km", (*origem, *destino)
        ).fetchone()["km"]
        animal = a["quantidade_animais"] is not None
        memoria = {
            "origemCidade": a["municipio_publico"], "origemUf": a["uf_publica"],
            "destinoCidade": cidade, "destinoUf": uf,
            **calcular_safralog(
                animal=animal, preco_lote=a["preco_lote"] or D(0), peso_kg=a["peso_total_kg"],
                cabecas=a["quantidade_animais"] or 0, sacas=a["sacas"] or D(0), geodesica_km=geodesica),
        }
        total = D(str(memoria["valorTotalFrete"]))

    linha = conn.execute(
        """INSERT INTO safradireta.cotacao_frete
               (comprador_id, anuncio_id, modalidade, destino_cidade, destino_uf,
                valor_total_frete, memoria_calculo, atualizado_em)
           VALUES (%s, %s, %s, %s, %s, %s, %s, now())
           ON CONFLICT (comprador_id, anuncio_id) DO UPDATE
           SET modalidade = EXCLUDED.modalidade, destino_cidade = EXCLUDED.destino_cidade,
               destino_uf = EXCLUDED.destino_uf, valor_total_frete = EXCLUDED.valor_total_frete,
               memoria_calculo = EXCLUDED.memoria_calculo, atualizado_em = EXCLUDED.atualizado_em
           RETURNING atualizado_em""",
        (atual["conta_id"], anuncio_id, modalidade, cidade, uf, total, Jsonb(memoria) if memoria else None),
    ).fetchone()
    return _formatar(anuncio_id, modalidade, cidade, uf, total, memoria, linha["atualizado_em"])


def ultima(conn: Connection, atual: dict, anuncio_id) -> dict | None:
    """Ultima simulacao DESTE comprador para o anuncio; None se nunca simulou."""
    c = conn.execute(
        """SELECT modalidade, destino_cidade, destino_uf, valor_total_frete, memoria_calculo, atualizado_em
           FROM safradireta.cotacao_frete WHERE comprador_id = %s AND anuncio_id = %s""",
        (atual["conta_id"], anuncio_id),
    ).fetchone()
    if c is None:
        return None
    return _formatar(anuncio_id, c["modalidade"], c["destino_cidade"], c["destino_uf"],
                     c["valor_total_frete"], c["memoria_calculo"], c["atualizado_em"])

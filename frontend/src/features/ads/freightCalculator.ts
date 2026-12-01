import type { MarketplaceAd } from "./ads.types";
import { calcularDistanciaKm, obterCoordenadasMunicipio } from "./locationAgro";

export const FREIGHT_QUOTES_STORAGE_KEY = "safradireta_freight_quotes_v1";

export type FreightModality = "SAFRALOG" | "FOB";

export interface FreightQuote {
  modalidade: "SAFRALOG";
  transportadora: "SafraLog Transportes Agro";
  origemCidade: string;
  origemUf: string;
  destinoCidade: string;
  destinoUf: string;
  distanciaGeodesicaKm: number;
  distanciaRodoviariaKm: number;
  tipoVeiculo: "Caminhão Boiadeiro" | "Carreta Graneleira";
  numeroViagens: number;
  custoBaseViagens: number;
  margemOperacional: number;
  freteOperacional: number;
  seguroCarga: number;
  taxaPlataforma: number;
  valorTotalFrete: number;
  prazoEstimado: string;
  impactoUnitario: number;
  unidadeImpacto: "@" | "saca";
  pisoMinimoAplicado: boolean;
}

export interface SavedFreightQuote {
  anuncioId: string;
  modalidade: FreightModality;
  destinoCidade: string;
  destinoUf: string;
  valorTotalFrete: number;
  quote: FreightQuote | null;
  atualizadoEm: string;
}

const FATOR_RODOVIARIO = 1.2;
const DISTANCIA_MINIMA_KM = 25;

const ANIMAL_CAP_CABECAS = 28;
const ANIMAL_CAP_KG = 14000;
const ANIMAL_TAXA_EMBARQUE = 450;
const ANIMAL_TAXA_KM = 7.8;
const ANIMAL_PISO_VIAGEM = 1200;

const GRAOS_CAP_TON = 37;
const GRAOS_TAXA_OPERACIONAL = 350;
const GRAOS_TAXA_TON_KM = 0.24;
const GRAOS_PISO_VIAGEM = 950;

const MARGEM_SAFRALOG = 0.15;
const SEGURO_RCTR_C = 0.004;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function obterPrazoEstimadoSafraLog(distanciaRodoviariaKm: number): string {
  if (distanciaRodoviariaKm <= 250) return "1 a 2 dias úteis";
  if (distanciaRodoviariaKm <= 700) return "2 a 4 dias úteis";
  return "4 a 7 dias úteis";
}

/**
 * Motor puro de cotação da SafraLog Transportes Agro (US-041).
 * Retorna null se não for possível localizar as coordenadas de origem ou destino.
 */
export function calcularFreteSafraLog(
  anuncio: MarketplaceAd,
  destinoCidade: string,
  destinoUf: string,
): FreightQuote | null {
  const ufDestinoLimpa = destinoUf.trim().toUpperCase();
  const cidadeDestinoLimpa = destinoCidade.trim();
  if (!ufDestinoLimpa || !cidadeDestinoLimpa) return null;

  const coordOrigem = obterCoordenadasMunicipio(anuncio.cidade, anuncio.uf);
  const coordDestino = obterCoordenadasMunicipio(cidadeDestinoLimpa, ufDestinoLimpa);
  if (!coordOrigem || !coordDestino) return null;

  const distanciaGeodesicaKm = calcularDistanciaKm(coordOrigem, coordDestino);
  const distanciaRodoviariaKm = Math.max(
    DISTANCIA_MINIMA_KM,
    Math.round(distanciaGeodesicaKm * FATOR_RODOVIARIO),
  );

  let tipoVeiculo: "Caminhão Boiadeiro" | "Carreta Graneleira";
  let numeroViagens = 1;
  let custoBaseViagens = 0;
  let pisoMinimoAplicado = false;

  if (anuncio.categoria === "ANIMAL") {
    tipoVeiculo = "Caminhão Boiadeiro";
    const pesoTotalKg =
      anuncio.pesoTotalKg || anuncio.quantidadeCabecas * (anuncio.pesoMedioKg || 0);
    const viagensCabecas = Math.ceil((anuncio.quantidadeCabecas || 1) / ANIMAL_CAP_CABECAS);
    const viagensPeso = pesoTotalKg > 0 ? Math.ceil(pesoTotalKg / ANIMAL_CAP_KG) : 1;
    numeroViagens = Math.max(1, viagensCabecas, viagensPeso);

    const custoBrutoViagem = ANIMAL_TAXA_EMBARQUE + ANIMAL_TAXA_KM * distanciaRodoviariaKm;
    const custoViagemComPiso = Math.max(ANIMAL_PISO_VIAGEM, custoBrutoViagem);
    pisoMinimoAplicado = custoBrutoViagem < ANIMAL_PISO_VIAGEM;
    custoBaseViagens = round2(numeroViagens * custoViagemComPiso);
  } else {
    tipoVeiculo = "Carreta Graneleira";
    const pesoTotalToneladas =
      anuncio.pesoTotalToneladas ||
      (anuncio.pesoTotalKg ? anuncio.pesoTotalKg / 1000 : (anuncio.quantidadeSacas * 60) / 1000);
    const pesoEfetivoTon = Math.max(0.1, pesoTotalToneladas);
    numeroViagens = Math.max(1, Math.ceil(pesoEfetivoTon / GRAOS_CAP_TON));

    let restanteTon = pesoEfetivoTon;
    let somaBase = 0;
    for (let i = 0; i < numeroViagens; i += 1) {
      const cargaViagemTon = Math.min(GRAOS_CAP_TON, restanteTon);
      restanteTon = Math.max(0, restanteTon - cargaViagemTon);
      const custoBrutoViagem =
        GRAOS_TAXA_OPERACIONAL + GRAOS_TAXA_TON_KM * cargaViagemTon * distanciaRodoviariaKm;
      if (custoBrutoViagem < GRAOS_PISO_VIAGEM) {
        pisoMinimoAplicado = true;
      }
      somaBase += Math.max(GRAOS_PISO_VIAGEM, custoBrutoViagem);
    }
    custoBaseViagens = round2(somaBase);
  }

  const margemOperacional = round2(custoBaseViagens * MARGEM_SAFRALOG);
  const freteOperacional = round2(custoBaseViagens + margemOperacional);
  const seguroCarga = round2(Math.max(0, anuncio.precoTotal) * SEGURO_RCTR_C);
  const taxaPlataforma = 0;
  const valorTotalFrete = round2(freteOperacional + seguroCarga + taxaPlataforma);

  let impactoUnitario = 0;
  let unidadeImpacto: "@" | "saca" = anuncio.categoria === "ANIMAL" ? "@" : "saca";

  if (anuncio.categoria === "ANIMAL") {
    unidadeImpacto = "@";
    const totalArrobas =
      anuncio.pesoTotalArroba ||
      (anuncio.pesoTotalKg ? anuncio.pesoTotalKg / 15 : anuncio.quantidadeCabecas * 15);
    impactoUnitario = totalArrobas > 0 ? round2(valorTotalFrete / totalArrobas) : 0;
  } else {
    unidadeImpacto = "saca";
    impactoUnitario =
      anuncio.quantidadeSacas > 0 ? round2(valorTotalFrete / anuncio.quantidadeSacas) : 0;
  }

  return {
    modalidade: "SAFRALOG",
    transportadora: "SafraLog Transportes Agro",
    origemCidade: anuncio.cidade,
    origemUf: anuncio.uf,
    destinoCidade: cidadeDestinoLimpa,
    destinoUf: ufDestinoLimpa,
    distanciaGeodesicaKm,
    distanciaRodoviariaKm,
    tipoVeiculo,
    numeroViagens,
    custoBaseViagens,
    margemOperacional,
    freteOperacional,
    seguroCarga,
    taxaPlataforma,
    valorTotalFrete,
    prazoEstimado: obterPrazoEstimadoSafraLog(distanciaRodoviariaKm),
    impactoUnitario,
    unidadeImpacto,
    pisoMinimoAplicado,
  };
}

function lerMapaCotacoes(): Record<string, SavedFreightQuote> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(FREIGHT_QUOTES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, SavedFreightQuote>) : {};
  } catch {
    return {};
  }
}

export function obterCotacaoFreteSalva(anuncioId: string): SavedFreightQuote | null {
  if (!anuncioId) return null;
  const mapa = lerMapaCotacoes();
  return mapa[anuncioId] || null;
}

export function salvarCotacaoFrete(anuncioId: string, cotacao: SavedFreightQuote): void {
  if (typeof window === "undefined" || !anuncioId) return;
  try {
    const mapa = lerMapaCotacoes();
    mapa[anuncioId] = cotacao;
    localStorage.setItem(FREIGHT_QUOTES_STORAGE_KEY, JSON.stringify(mapa));
  } catch {
    /* ignore storage quota errors */
  }
}

export function removerCotacaoFreteSalva(anuncioId: string): void {
  if (typeof window === "undefined" || !anuncioId) return;
  try {
    const mapa = lerMapaCotacoes();
    if (anuncioId in mapa) {
      delete mapa[anuncioId];
      localStorage.setItem(FREIGHT_QUOTES_STORAGE_KEY, JSON.stringify(mapa));
    }
  } catch {
    /* ignore */
  }
}

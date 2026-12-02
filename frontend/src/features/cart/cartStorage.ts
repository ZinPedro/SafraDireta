import { obterFotoCapa } from "../ads/ads.types";
import type { MarketplaceAd } from "../ads/ads.types";
import {
  calcularFreteSafraLog,
  obterCotacaoFreteSalva,
  salvarCotacaoFrete,
} from "../ads/freightCalculator";
import type { FreightModality } from "../ads/freightCalculator";
import type { CartItem, CartItemFreight } from "./cart.types";

export const CART_STORAGE_KEY = "safradireta_cart_v1";

function readCartMap(): Record<string, CartItem[]> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, CartItem[]>)
      : {};
  } catch {
    return {};
  }
}

function writeCartMap(map: Record<string, CartItem[]>): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(map));
    window.dispatchEvent(new CustomEvent("safra:cart-updated"));
  } catch {
    /* ignore storage quota errors */
  }
}

function montarResumoQuantidade(anuncio: MarketplaceAd): string {
  if (anuncio.categoria === "ANIMAL") {
    return `${anuncio.quantidadeCabecas} cabeças · ${anuncio.pesoMedioKg} kg/cab`;
  }
  return `${anuncio.quantidadeSacas.toLocaleString("pt-BR")} sacas (${anuncio.pesoTotalToneladas} ton)`;
}

function herdarFreteInicial(anuncio: MarketplaceAd): CartItemFreight {
  const saved = obterCotacaoFreteSalva(anuncio.id);
  if (saved) {
    if (saved.modalidade === "FOB") {
      return {
        modalidade: "FOB",
        destinoCidade: saved.destinoCidade || "",
        destinoUf: saved.destinoUf || "",
        valorTotalFrete: 0,
        quote: null,
      };
    }
    if (saved.quote) {
      return {
        modalidade: "SAFRALOG",
        destinoCidade: saved.destinoCidade,
        destinoUf: saved.destinoUf,
        valorTotalFrete: saved.quote.valorTotalFrete,
        quote: saved.quote,
      };
    }
  }
  return {
    modalidade: "FOB",
    destinoCidade: "",
    destinoUf: "",
    valorTotalFrete: 0,
    quote: null,
  };
}

export function listarItensCarrinho(userId: string): CartItem[] {
  if (!userId) return [];
  const map = readCartMap();
  return Array.isArray(map[userId]) ? map[userId] : [];
}

export function obterQuantidadeCarrinho(userId: string): number {
  return listarItensCarrinho(userId).length;
}

export function estaNoCarrinho(userId: string, anuncioId: string): boolean {
  if (!userId || !anuncioId) return false;
  return listarItensCarrinho(userId).some((item) => item.anuncioId === anuncioId);
}

export interface AddToCartResult {
  adicionado: boolean;
  motivo?: "proprietario" | "indisponivel" | "duplicado";
  itens: CartItem[];
}

export function adicionarAoCarrinho(
  userId: string,
  anuncio: MarketplaceAd,
): AddToCartResult {
  const atual = listarItensCarrinho(userId);
  if (anuncio.vendedorId === userId) {
    return { adicionado: false, motivo: "proprietario", itens: atual };
  }
  if (anuncio.status !== "ATIVO") {
    return { adicionado: false, motivo: "indisponivel", itens: atual };
  }
  if (atual.some((item) => item.anuncioId === anuncio.id)) {
    return { adicionado: false, motivo: "duplicado", itens: atual };
  }

  const novoItem: CartItem = {
    anuncioId: anuncio.id,
    adicionadoEm: new Date().toISOString(),
    snapshot: {
      titulo: anuncio.titulo,
      categoria: anuncio.categoria,
      precoTotal: anuncio.precoTotal,
      cidade: anuncio.cidade,
      uf: anuncio.uf,
      farmName: anuncio.farmName,
      vendedorId: anuncio.vendedorId,
      vendedorNome: anuncio.vendedorNome,
      fotoCapa: obterFotoCapa(anuncio),
      resumoQuantidade: montarResumoQuantidade(anuncio),
    },
    frete: herdarFreteInicial(anuncio),
  };

  const proximos = [novoItem, ...atual];
  const map = readCartMap();
  map[userId] = proximos;
  writeCartMap(map);

  return { adicionado: true, itens: proximos };
}

export function removerDoCarrinho(userId: string, anuncioId: string): CartItem[] {
  if (!userId) return [];
  const map = readCartMap();
  const atual = Array.isArray(map[userId]) ? map[userId] : [];
  const filtrados = atual.filter((item) => item.anuncioId !== anuncioId);
  map[userId] = filtrados;
  writeCartMap(map);
  return filtrados;
}

export function atualizarFreteItemCarrinho(
  userId: string,
  anuncioId: string,
  anuncio: MarketplaceAd | null,
  modalidade: FreightModality,
  destinoCidade = "",
  destinoUf = "",
): CartItem[] {
  if (!userId) return [];
  const map = readCartMap();
  const atual = Array.isArray(map[userId]) ? map[userId] : [];
  const ufLimpa = destinoUf.trim().toUpperCase();
  const cidadeLimpa = destinoCidade.trim();

  const atualizados = atual.map((item) => {
    if (item.anuncioId !== anuncioId) return item;

    if (modalidade === "FOB") {
      salvarCotacaoFrete(anuncioId, {
        anuncioId,
        modalidade: "FOB",
        destinoCidade: cidadeLimpa,
        destinoUf: ufLimpa,
        valorTotalFrete: 0,
        quote: null,
        atualizadoEm: new Date().toISOString(),
      });
      return {
        ...item,
        frete: {
          modalidade: "FOB" as const,
          destinoCidade: cidadeLimpa,
          destinoUf: ufLimpa,
          valorTotalFrete: 0,
          quote: null,
        },
      };
    }

    const quote =
      anuncio && ufLimpa && cidadeLimpa
        ? calcularFreteSafraLog(anuncio, cidadeLimpa, ufLimpa)
        : null;

    if (quote) {
      salvarCotacaoFrete(anuncioId, {
        anuncioId,
        modalidade: "SAFRALOG",
        destinoCidade: quote.destinoCidade,
        destinoUf: quote.destinoUf,
        valorTotalFrete: quote.valorTotalFrete,
        quote,
        atualizadoEm: new Date().toISOString(),
      });
    }

    return {
      ...item,
      frete: {
        modalidade: "SAFRALOG" as const,
        destinoCidade: quote ? quote.destinoCidade : cidadeLimpa,
        destinoUf: quote ? quote.destinoUf : ufLimpa,
        valorTotalFrete: quote ? quote.valorTotalFrete : 0,
        quote,
      },
    };
  });

  map[userId] = atualizados;
  writeCartMap(map);
  return atualizados;
}

export function aplicarDestinoATodosItens(
  userId: string,
  destinoCidade: string,
  destinoUf: string,
  resolverAnuncio: (anuncioId: string) => MarketplaceAd | null,
): CartItem[] {
  if (!userId) return [];
  const ufLimpa = destinoUf.trim().toUpperCase();
  const cidadeLimpa = destinoCidade.trim();
  if (!ufLimpa || !cidadeLimpa) return listarItensCarrinho(userId);

  const map = readCartMap();
  const atual = Array.isArray(map[userId]) ? map[userId] : [];
  const atualizados = atual.map((item) => {
    const anuncio = resolverAnuncio(item.anuncioId);
    const quote = anuncio
      ? calcularFreteSafraLog(anuncio, cidadeLimpa, ufLimpa)
      : null;

    if (quote) {
      salvarCotacaoFrete(item.anuncioId, {
        anuncioId: item.anuncioId,
        modalidade: "SAFRALOG",
        destinoCidade: quote.destinoCidade,
        destinoUf: quote.destinoUf,
        valorTotalFrete: quote.valorTotalFrete,
        quote,
        atualizadoEm: new Date().toISOString(),
      });
    }

    return {
      ...item,
      frete: {
        modalidade: "SAFRALOG" as const,
        destinoCidade: quote ? quote.destinoCidade : cidadeLimpa,
        destinoUf: quote ? quote.destinoUf : ufLimpa,
        valorTotalFrete: quote ? quote.valorTotalFrete : 0,
        quote,
      },
    };
  });

  map[userId] = atualizados;
  writeCartMap(map);
  return atualizados;
}

export function limparCarrinho(userId: string): void {
  if (!userId) return;
  const map = readCartMap();
  if (userId in map) {
    delete map[userId];
    writeCartMap(map);
  }
}

import type { FreightModality, FreightQuote } from "../ads/freightCalculator";

export interface CartItemFreight {
  modalidade: FreightModality;
  destinoCidade: string;
  destinoUf: string;
  valorTotalFrete: number;
  quote: FreightQuote | null;
}

export interface CartItemSnapshot {
  titulo: string;
  categoria: "ANIMAL" | "GRAOS";
  precoTotal: number;
  cidade: string;
  uf: string;
  farmName: string;
  vendedorId: string;
  vendedorNome: string;
  fotoCapa?: string;
  resumoQuantidade: string;
}

export interface CartItem {
  anuncioId: string;
  adicionadoEm: string;
  snapshot: CartItemSnapshot;
  frete: CartItemFreight;
}

import { createContext, useContext } from "react";
import type { CartItem } from "./cart.types";
import type { FreightModality } from "../ads/freightCalculator";

export interface FreightSelection {
  modalidade: FreightModality;
  destinoCidade?: string;
  destinoUf?: string;
}

export interface CartState {
  itens: CartItem[];
  loading: boolean;
  busy: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  add: (id: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  quote: (ids: string[], selection: FreightSelection) => Promise<void>;
  checkout: () => Promise<number>;
}

export const CartContext = createContext<CartState | null>(null);

export function useCart() {
  const cart = useContext(CartContext);
  if (!cart) throw new Error("Carrinho indisponível fora do provedor.");
  return cart;
}

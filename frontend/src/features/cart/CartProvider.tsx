import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { getSession } from "../../context/session";
import { useAuth } from "../../context/authContext";
import { apiCotarFreteAnuncio } from "../ads/adsApi";
import { type ApiList, finalizarCompra, solicitarCompra } from "../orders/ordersApi";
import type { CartItem } from "./cart.types";
import { CartContext, type FreightSelection } from "./cartContext";

const EMPTY_CART: CartItem[] = [];

export function CartProvider({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const token = session?.conta.tipo === "ADMIN" ? undefined : session?.token;
  const activeRequest = useRef<AbortController | null>(null);
  const mutating = useRef(new Set<string>());
  const [cart, setCart] = useState<{ token: string; itens: CartItem[]; error: string | null }>();
  const [busyToken, setBusyToken] = useState<string>();
  const currentCart = cart?.token === token ? cart : undefined;

  const refresh = useCallback(async () => {
    if (!token || getSession()?.token !== token || mutating.current.has(token)) return;
    activeRequest.current?.abort();
    const request = new AbortController();
    activeRequest.current = request;
    try {
      const { itens } = await solicitarCompra<ApiList<CartItem>>(token, "carrinho", "GET", undefined, request.signal);
      if (!request.signal.aborted) setCart({ token, itens, error: null });
    } catch (error) {
      if (request.signal.aborted) return;
      const message = error instanceof Error ? error.message : "Não foi possível carregar o carrinho.";
      setCart((prev) => ({ token, itens: prev?.token === token ? prev.itens : EMPTY_CART, error: message }));
    }
  }, [token]);

  useEffect(() => {
    const initialLoad = window.setTimeout(refresh, 0);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearTimeout(initialLoad);
      activeRequest.current?.abort();
      window.removeEventListener("focus", refresh);
    };
  }, [refresh]);

  async function mutate<T>(operation: (activeToken: string) => Promise<T>): Promise<T> {
    if (!token) throw new Error("Entre com uma conta de comprador para usar o carrinho.");
    if (mutating.current.has(token)) throw new Error("Aguarde a atualização do carrinho.");
    activeRequest.current?.abort();
    mutating.current.add(token);
    setBusyToken(token);
    try {
      return await operation(token);
    } finally {
      mutating.current.delete(token);
      setBusyToken((current) => current === token ? undefined : current);
    }
  }

  async function updateItem(id: string, method: "POST" | "DELETE") {
    try {
      await mutate(async (activeToken) => {
        const { itens } = await solicitarCompra<ApiList<CartItem>>(activeToken, `carrinho/${id}`, method);
        if (getSession()?.token === activeToken) setCart({ token: activeToken, itens, error: null });
      });
    } catch (error) {
      await refresh();
      throw error;
    }
  }

  async function quote(ids: string[], selection: FreightSelection) {
    try {
      await mutate(async (activeToken) => {
        const results = await Promise.allSettled(
          ids.map((id) => apiCotarFreteAnuncio(id, selection, activeToken)),
        );
        const failure = results.find((result) => result.status === "rejected");
        if (failure) throw failure.reason;
      });
    } finally {
      await refresh();
    }
  }

  async function checkout() {
    try {
      return await mutate(async (activeToken) => {
        const { total } = await finalizarCompra(activeToken, currentCart?.itens ?? EMPTY_CART);
        if (getSession()?.token === activeToken) setCart({ token: activeToken, itens: EMPTY_CART, error: null });
        return total;
      });
    } catch (error) {
      await refresh();
      throw error;
    }
  }

  return (
    <CartContext.Provider value={{
      itens: currentCart?.itens ?? EMPTY_CART,
      loading: Boolean(token && !currentCart),
      busy: Boolean(token && busyToken === token),
      error: currentCart?.error ?? null,
      refresh,
      add: (id) => updateItem(id, "POST"),
      remove: (id) => updateItem(id, "DELETE"),
      quote,
      checkout,
    }}>
      {children}
    </CartContext.Provider>
  );
}

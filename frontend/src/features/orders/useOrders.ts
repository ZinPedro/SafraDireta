import { useEffect, useRef, useState } from "react";
import type { Review } from "../reviews/reviews.types";
import { listarPedidos, obterMinhaAvaliacao } from "./ordersApi";
import type { Order } from "./orders.types";

interface OrdersState {
  token: string;
  orders: Order[];
  reviews: Record<string, Review | null>;
  error: string | null;
}

const EMPTY_ORDERS: Order[] = [];
const EMPTY_REVIEWS: OrdersState["reviews"] = {};

export function useOrders(token: string | undefined, papel: "comprador" | "vendedor") {
  const [state, setState] = useState<OrdersState>();
  const revision = useRef(0);
  const current = state?.token === token ? state : undefined;

  useEffect(() => {
    if (!token) return;
    const request = new AbortController();
    let running = false;
    async function load(activeToken: string) {
      if (running) return;
      running = true;
      const startedAt = revision.current;
      try {
        const orders = await listarPedidos(activeToken, papel, request.signal);
        if (request.signal.aborted || startedAt !== revision.current) return;
        setState((prev) => ({
          token: activeToken,
          orders,
          reviews: prev?.token === activeToken ? prev.reviews : EMPTY_REVIEWS,
          error: null,
        }));
        const completed = orders.filter((order) => order.status === "CONCLUIDO");
        const reviews = await Promise.allSettled(completed.map(async (order) =>
          [order.id, await obterMinhaAvaliacao(activeToken, order.id, request.signal)] as const,
        ));
        if (request.signal.aborted || startedAt !== revision.current) return;
        const found = Object.fromEntries(reviews.flatMap((result) =>
          result.status === "fulfilled" ? [result.value] : [],
        ));
        setState((prev) => prev?.token === activeToken
          ? { ...prev, reviews: { ...prev.reviews, ...found } }
          : prev);
      } catch (error) {
        if (request.signal.aborted || startedAt !== revision.current) return;
        const message = error instanceof Error ? error.message : "Não foi possível carregar os pedidos.";
        setState((prev) => ({
          token: activeToken,
          orders: prev?.token === activeToken ? prev.orders : EMPTY_ORDERS,
          reviews: prev?.token === activeToken ? prev.reviews : EMPTY_REVIEWS,
          error: message,
        }));
      } finally {
        running = false;
      }
    }

    const refresh = () => void load(token);
    refresh();
    const interval = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    return () => {
      request.abort();
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
    };
  }, [token, papel]);

  function updateOrder(order: Order) {
    revision.current += 1;
    setState((prev) => prev && prev.token === token
      ? { ...prev, orders: prev.orders.map((item) => item.id === order.id ? order : item) }
      : prev);
  }

  function updateReview(review: Review) {
    revision.current += 1;
    setState((prev) => prev && prev.token === token
      ? { ...prev, reviews: { ...prev.reviews, [review.pedidoId]: review } }
      : prev);
  }

  return {
    orders: current?.orders ?? EMPTY_ORDERS,
    reviews: current?.reviews ?? EMPTY_REVIEWS,
    error: current?.error ?? null,
    loading: Boolean(token && !current),
    updateOrder,
    updateReview,
  };
}

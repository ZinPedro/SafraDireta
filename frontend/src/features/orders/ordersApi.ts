import type { CartItem } from "../cart/cart.types";
import type { Review } from "../reviews/reviews.types";
import type { CardBrand } from "./cardValidation";
import type { Order } from "./orders.types";

export interface ApiList<T> {
  itens: T[];
  total: number;
}

export async function solicitarCompra<T>(
  token: string,
  path: string,
  method = "GET",
  body?: object,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    method,
    signal,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.erro?.mensagem || `Falha na solicitação (HTTP ${response.status}).`);
  }
  return response.json();
}

export async function listarPedidos(
  token: string,
  papel: "comprador" | "vendedor",
  signal?: AbortSignal,
): Promise<Order[]> {
  const { itens } = await solicitarCompra<ApiList<Order>>(token, `pedidos?papel=${papel}`, "GET", undefined, signal);
  return itens;
}

export function finalizarCompra(token: string, itens: CartItem[]) {
  const precosEsperados = Object.fromEntries(itens.map((item) => [item.anuncioId, item.snapshot.precoTotal]));
  return solicitarCompra<ApiList<Order>>(token, "pedidos", "POST", { precosEsperados });
}

export function obterPedido(token: string, id: string, signal?: AbortSignal) {
  return solicitarCompra<Order>(token, `pedidos/${encodeURIComponent(id)}`, "GET", undefined, signal);
}

export function cancelarReserva(token: string, id: string) {
  return solicitarCompra<Order>(token, `pedidos/${id}/cancelar`, "POST");
}

export function registrarEnvio(token: string, id: string) {
  return solicitarCompra<Order>(token, `pedidos/${id}/envio`, "POST");
}

export function confirmarRecebimento(token: string, id: string, observacaoEntrega: string) {
  return solicitarCompra<Order>(token, `pedidos/${id}/recebimento`, "POST", {
    observacaoEntrega: observacaoEntrega.trim(),
  });
}

export function pagarPedido(token: string, id: string, dados: {
  bandeira: CardBrand;
  ultimosQuatro: string;
  parcelas: number;
  idTentativa: string;
}) {
  return solicitarCompra<Order>(token, `pedidos/${id}/pagamento`, "POST", dados);
}

export function obterMinhaAvaliacao(token: string, id: string, signal?: AbortSignal) {
  return solicitarCompra<Review | null>(token, `pedidos/${id}/avaliacoes/minha`, "GET", undefined, signal);
}

export function enviarAvaliacao(token: string, id: string, nota: number, comentario: string) {
  return solicitarCompra<Review>(token, `pedidos/${id}/avaliacoes`, "POST", { nota, comentario: comentario.trim() });
}

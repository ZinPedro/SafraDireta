import { criarNotificacao } from "../notifications/notificationsStorage";
import { obterPedidoPorId } from "../orders/ordersStorage";
import type { ReputationSummary, Review, ReviewRating } from "./reviews.types";

export const REVIEWS_STORAGE_KEY = "safradireta_reviews_v1";

function readReviewsRaw(): Review[] {
  if (typeof window === "undefined" && typeof localStorage === "undefined") {
    return [];
  }
  try {
    const raw = localStorage.getItem(REVIEWS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Review[]) : [];
  } catch {
    return [];
  }
}

function writeReviewsRaw(reviews: Review[]): void {
  if (typeof window === "undefined" && typeof localStorage === "undefined") {
    return;
  }
  try {
    localStorage.setItem(REVIEWS_STORAGE_KEY, JSON.stringify(reviews));
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("safra:reviews-updated"));
    }
  } catch {
    /* ignore storage quota errors */
  }
}

export function formatarNotaMedia(media: number): string {
  return media.toFixed(1).replace(".", ",");
}

export function obterAvaliacaoDoUsuarioNoPedido(
  pedidoId: string,
  autorId: string,
): Review | null {
  if (!pedidoId || !autorId) return null;
  return (
    readReviewsRaw().find(
      (r) => r.pedidoId === pedidoId && r.autorId === autorId,
    ) ?? null
  );
}

export function listarAvaliacoesRecebidas(usuarioId: string): Review[] {
  if (!usuarioId) return [];
  return readReviewsRaw()
    .filter((r) => r.avaliadoId === usuarioId)
    .sort(
      (a, b) =>
        new Date(b.criadoEm).getTime() - new Date(a.criadoEm).getTime(),
    );
}

export function obterResumoReputacao(usuarioId: string): ReputationSummary {
  const recebidas = listarAvaliacoesRecebidas(usuarioId);
  if (recebidas.length === 0) {
    return { media: 0, total: 0 };
  }
  const soma = recebidas.reduce((acc, r) => acc + r.nota, 0);
  const media = Math.round((soma / recebidas.length) * 10) / 10;
  return { media, total: recebidas.length };
}

export interface CriarAvaliacaoParams {
  pedidoId: string;
  autorId: string;
  autorNome: string;
  nota: number;
  comentario?: string;
}

export interface CriarAvaliacaoResult {
  ok: boolean;
  erro?: string;
  avaliacao?: Review;
}

/**
 * Cria uma avaliação bilateral para um pedido CONCLUIDO (US-034).
 * Garante no máximo 1 avaliação por parte por pedido e notifica o avaliado.
 */
export function criarAvaliacao({
  pedidoId,
  autorId,
  autorNome,
  nota,
  comentario,
}: CriarAvaliacaoParams): CriarAvaliacaoResult {
  if (!pedidoId || !autorId) {
    return { ok: false, erro: "Dados insuficientes para registrar avaliação." };
  }

  const notaInt = Math.round(nota);
  if (!Number.isInteger(notaInt) || notaInt < 1 || notaInt > 5) {
    return { ok: false, erro: "Selecione uma nota de 1 a 5 estrelas." };
  }

  const pedido = obterPedidoPorId(pedidoId);
  if (!pedido) {
    return { ok: false, erro: "Pedido não encontrado." };
  }

  if (pedido.status !== "CONCLUIDO") {
    return {
      ok: false,
      erro: "A avaliação só é liberada após a conclusão (recebimento) do pedido.",
    };
  }

  if (autorId !== pedido.compradorId && autorId !== pedido.vendedorId) {
    return {
      ok: false,
      erro: "Apenas os participantes deste pedido podem enviar avaliações.",
    };
  }

  const jaAvaliou = obterAvaliacaoDoUsuarioNoPedido(pedidoId, autorId);
  if (jaAvaliou) {
    return { ok: false, erro: "Você já enviou sua avaliação para este pedido." };
  }

  const papelAutor =
    autorId === pedido.compradorId ? "COMPRADOR" : "VENDEDOR";
  const avaliadoId =
    papelAutor === "COMPRADOR" ? pedido.vendedorId : pedido.compradorId;
  const avaliadoNome =
    papelAutor === "COMPRADOR"
      ? pedido.farmName || pedido.vendedorNome
      : pedido.compradorNome;

  const comentarioLimpo = comentario?.trim().slice(0, 500);
  const nova: Review = {
    id: `rev_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    pedidoId: pedido.id,
    anuncioId: pedido.anuncioId,
    anuncioTitulo: pedido.loteSnapshot.titulo,
    autorId,
    autorNome,
    avaliadoId,
    avaliadoNome,
    papelAutor,
    nota: notaInt as ReviewRating,
    comentario: comentarioLimpo || undefined,
    criadoEm: new Date().toISOString(),
  };

  const todas = readReviewsRaw();
  writeReviewsRaw([nova, ...todas]);

  criarNotificacao({
    usuarioId: avaliadoId,
    tipo: "REVIEW_RECEIVED",
    titulo: `Nova avaliação recebida (★ ${notaInt},0)`,
    mensagem: `${autorNome} avaliou você pela negociação de "${pedido.loteSnapshot.titulo}".`,
    linkDestino:
      papelAutor === "COMPRADOR" ? `/produtor/${avaliadoId}` : "/pedidos",
  });

  return { ok: true, avaliacao: nova };
}

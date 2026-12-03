import type { MarketplaceAd } from "../ads/ads.types";
import {
  atualizarStatusReservaAnuncioLocal,
  carregarDoStorage,
  marcarAnuncioComoVendidoLocal,
} from "../ads/adsStorage";
import type { CartItem } from "../cart/cart.types";
import { limparCarrinho } from "../cart/cartStorage";
import { encerrarChatsDeTerceiros } from "../chat/chatStorage";
import { criarNotificacao } from "../notifications/notificationsStorage";
import type { Order, OrderPaymentReceipt } from "./orders.types";

export const ORDERS_STORAGE_KEY = "safradireta_orders_v1";
export const ORDER_RESERVATION_TTL_MS = 30 * 60 * 1000; // 30 minutos
export const MAX_PENDING_ORDERS_PER_BUYER = 2;

function readOrdersRaw(): Order[] {
  if (typeof window === "undefined" && typeof localStorage === "undefined") {
    return [];
  }
  try {
    const raw = localStorage.getItem(ORDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Order[]) : [];
  } catch {
    return [];
  }
}

function writeOrdersRaw(orders: Order[]): void {
  if (typeof window === "undefined" && typeof localStorage === "undefined") {
    return;
  }
  try {
    localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(orders));
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("safra:orders-updated"));
    }
  } catch {
    /* ignore storage quota errors */
  }
}

function gerarCodigoPedido(existentes: Order[]): string {
  const ano = new Date().getFullYear();
  const codigosExistentes = new Set(existentes.map((o) => o.codigo));
  for (let i = 0; i < 20; i += 1) {
    const num = Math.floor(1000 + Math.random() * 9000);
    const candidato = `PED-${ano}-${num}`;
    if (!codigosExistentes.has(candidato)) return candidato;
  }
  return `PED-${ano}-${Date.now().toString().slice(-4)}`;
}

/**
 * Verifica todas as reservas AGUARDANDO_PAGAMENTO cujo TTL de 30 min expirou,
 * atualizando-as para EXPIRADO e devolvendo os anúncios para ATIVO.
 */
export function verificarExpiracaoReservas(): boolean {
  const orders = readOrdersRaw();
  if (orders.length === 0) return false;

  const agora = Date.now();
  const agoraIso = new Date(agora).toISOString();
  let mudou = false;

  const atualizados = orders.map((order) => {
    if (
      order.status === "AGUARDANDO_PAGAMENTO" &&
      agora > new Date(order.expiraEm).getTime()
    ) {
      mudou = true;
      atualizarStatusReservaAnuncioLocal(order.anuncioId, "ATIVO");
      return {
        ...order,
        status: "EXPIRADO" as const,
        atualizadoEm: agoraIso,
      };
    }
    return order;
  });

  if (mudou) {
    writeOrdersRaw(atualizados);
  }
  return mudou;
}

export interface FinalizarCompraParams {
  compradorId: string;
  compradorNome: string;
  itens: CartItem[];
  resolverAnuncio?: (anuncioId: string) => MarketplaceAd | null;
}

export interface FinalizarCompraResult {
  ok: boolean;
  erro?: string;
  pedidos?: Order[];
}

/**
 * Etapa de Finalização do Carrinho (US-040):
 * Gera 1 pedido independente por lote, pausa os anúncios (PAUSADO),
 * notifica os vendedores e limpa o carrinho do comprador.
 */
export function finalizarCompraCarrinho({
  compradorId,
  compradorNome,
  itens,
  resolverAnuncio,
}: FinalizarCompraParams): FinalizarCompraResult {
  if (!compradorId) {
    return { ok: false, erro: "Faça login para finalizar sua compra." };
  }
  if (!itens || itens.length === 0) {
    return { ok: false, erro: "Seu carrinho está vazio." };
  }

  verificarExpiracaoReservas();
  const orders = readOrdersRaw();

  // 1. Limite máximo de 2 pedidos AGUARDANDO_PAGAMENTO simultâneos por comprador
  const pendentesAtuais = orders.filter(
    (o) => o.compradorId === compradorId && o.status === "AGUARDANDO_PAGAMENTO",
  ).length;

  if (pendentesAtuais + itens.length > MAX_PENDING_ORDERS_PER_BUYER) {
    return {
      ok: false,
      erro: `Limite máximo de ${MAX_PENDING_ORDERS_PER_BUYER} pedidos aguardando pagamento simultâneos por comprador. Você possui ${pendentesAtuais} reserva(s) ativa(s) e tentou reservar mais ${itens.length} lote(s).`,
    };
  }

  // 2. Validação anti-reserva fantasma / concorrência local
  const adsLocais = carregarDoStorage();
  for (const item of itens) {
    if (item.snapshot.vendedorId === compradorId) {
      return {
        ok: false,
        erro: `Você não pode comprar o próprio anúncio ("${item.snapshot.titulo}").`,
      };
    }

    const adLive =
      resolverAnuncio?.(item.anuncioId) ??
      adsLocais.find((a) => a.id === item.anuncioId) ??
      null;

    if (!adLive || adLive.status !== "ATIVO") {
      return {
        ok: false,
        erro: `O lote "${item.snapshot.titulo}" não está mais disponível (status atual: ${adLive ? adLive.status : "indisponível"}).`,
      };
    }

    const jaReservado = orders.some(
      (o) =>
        o.anuncioId === item.anuncioId && o.status === "AGUARDANDO_PAGAMENTO",
    );
    if (jaReservado) {
      return {
        ok: false,
        erro: `O lote "${item.snapshot.titulo}" já possui uma reserva ativa em andamento.`,
      };
    }
  }

  // 3. Criar 1 pedido independente por lote
  const agora = Date.now();
  const criadoEm = new Date(agora).toISOString();
  const expiraEm = new Date(agora + ORDER_RESERVATION_TTL_MS).toISOString();
  const novosPedidos: Order[] = [];
  const acumulados = [...orders];

  for (const item of itens) {
    const codigo = gerarCodigoPedido(acumulados);
    const valorLote = item.snapshot.precoTotal;
    const valorFrete = item.frete.valorTotalFrete;
    const pedido: Order = {
      id: `ord_${agora}_${Math.random().toString(36).slice(2, 7)}`,
      codigo,
      anuncioId: item.anuncioId,
      compradorId,
      compradorNome,
      vendedorId: item.snapshot.vendedorId,
      vendedorNome: item.snapshot.vendedorNome,
      farmName: item.snapshot.farmName,
      loteSnapshot: {
        titulo: item.snapshot.titulo,
        categoria: item.snapshot.categoria,
        cidade: item.snapshot.cidade,
        uf: item.snapshot.uf,
        fotoCapa: item.snapshot.fotoCapa,
        resumoQuantidade: item.snapshot.resumoQuantidade,
      },
      valorLote,
      frete: item.frete,
      valorFrete,
      valorTotal: Math.round((valorLote + valorFrete) * 100) / 100,
      status: "AGUARDANDO_PAGAMENTO",
      criadoEm,
      expiraEm,
      atualizadoEm: criadoEm,
    };

    novosPedidos.push(pedido);
    acumulados.unshift(pedido);

    // Pausa o anúncio temporariamente durante a reserva
    atualizarStatusReservaAnuncioLocal(item.anuncioId, "PAUSADO");

    // Notifica o vendedor apontando para /meus-anuncios
    criarNotificacao({
      usuarioId: item.snapshot.vendedorId,
      tipo: "ORDER_CREATED",
      titulo: `Novo pedido recebido (${codigo})`,
      mensagem: `${compradorNome} reservou o lote "${item.snapshot.titulo}". O anúncio foi pausado por 30 minutos aguardando pagamento.`,
      linkDestino: "/meus-anuncios",
    });
  }

  writeOrdersRaw(acumulados);
  limparCarrinho(compradorId);

  return { ok: true, pedidos: novosPedidos };
}

/**
 * Permite ao comprador cancelar manualmente uma reserva AGUARDANDO_PAGAMENTO,
 * devolvendo o anúncio imediatamente para ATIVO.
 */
export function cancelarPedidoReserva(
  pedidoId: string,
  compradorId: string,
): { ok: boolean; erro?: string } {
  verificarExpiracaoReservas();
  const orders = readOrdersRaw();
  const idx = orders.findIndex(
    (o) => o.id === pedidoId && o.compradorId === compradorId,
  );
  if (idx === -1) {
    return { ok: false, erro: "Pedido não encontrado." };
  }
  const atual = orders[idx];
  if (atual.status !== "AGUARDANDO_PAGAMENTO") {
    return {
      ok: false,
      erro: "Apenas pedidos aguardando pagamento podem ser cancelados.",
    };
  }

  const agoraIso = new Date().toISOString();
  orders[idx] = {
    ...atual,
    status: "CANCELADO",
    atualizadoEm: agoraIso,
  };

  writeOrdersRaw(orders);
  atualizarStatusReservaAnuncioLocal(atual.anuncioId, "ATIVO");

  return { ok: true };
}

export function listarPedidosComprador(compradorId: string): Order[] {
  if (!compradorId) return [];
  verificarExpiracaoReservas();
  return readOrdersRaw()
    .filter((o) => o.compradorId === compradorId)
    .sort(
      (a, b) =>
        new Date(b.criadoEm).getTime() - new Date(a.criadoEm).getTime(),
    );
}

export function listarPedidosVendedor(vendedorId: string): Order[] {
  if (!vendedorId) return [];
  verificarExpiracaoReservas();
  return readOrdersRaw()
    .filter((o) => o.vendedorId === vendedorId)
    .sort(
      (a, b) =>
        new Date(b.criadoEm).getTime() - new Date(a.criadoEm).getTime(),
    );
}

/**
 * Retorna o pedido ativo (AGUARDANDO_PAGAMENTO ou PAGO) ou mais recente vinculado a um anúncio.
 */
export function obterPedidoPorAnuncioId(anuncioId: string): Order | null {
  if (!anuncioId) return null;
  verificarExpiracaoReservas();
  const relacionados = readOrdersRaw()
    .filter((o) => o.anuncioId === anuncioId)
    .sort(
      (a, b) =>
        new Date(b.criadoEm).getTime() - new Date(a.criadoEm).getTime(),
    );
  if (relacionados.length === 0) return null;
  const ativo = relacionados.find(
    (o) =>
      o.status === "AGUARDANDO_PAGAMENTO" ||
      o.status === "PAGO" ||
      o.status === "EM_TRANSPORTE" ||
      o.status === "CONCLUIDO",
  );
  return ativo ?? relacionados[0];
}

export function obterPedidoPorId(pedidoId: string): Order | null {
  if (!pedidoId) return null;
  verificarExpiracaoReservas();
  return readOrdersRaw().find((o) => o.id === pedidoId) ?? null;
}

export interface ProcessarPagamentoParams {
  pedidoId: string;
  compradorId: string;
  bandeira: string;
  ultimos4Digitos: string;
  parcelas: number;
  valorParcela: number;
}

export interface ProcessarPagamentoResult {
  ok: boolean;
  erro?: string;
  pedido?: Order;
}

/**
 * Processa o pagamento com cartão (US-043):
 * 1. Grava apenas metadados do comprovante (nunca número completo nem CVV).
 * 2. Atualiza pedido para PAGO.
 * 3. Encerra definitivamente o anúncio como VENDIDO.
 * 4. Encerra chats de terceiros (somente leitura) mantendo o chat do vencedor aberto.
 * 5. Notifica o vendedor apontando para /meus-anuncios.
 */
export function processarPagamentoPedido({
  pedidoId,
  compradorId,
  bandeira,
  ultimos4Digitos,
  parcelas,
  valorParcela,
}: ProcessarPagamentoParams): ProcessarPagamentoResult {
  verificarExpiracaoReservas();
  const orders = readOrdersRaw();
  const idx = orders.findIndex((o) => o.id === pedidoId);

  if (idx === -1) {
    return { ok: false, erro: "Pedido não encontrado." };
  }

  const atual = orders[idx];
  if (atual.compradorId !== compradorId) {
    return { ok: false, erro: "Você não tem permissão para pagar este pedido." };
  }

  if (atual.status === "PAGO") {
    return { ok: false, erro: "Este pedido já foi pago." };
  }
  if (atual.status === "EXPIRADO") {
    return {
      ok: false,
      erro: "O prazo de 30 minutos desta reserva expirou. Gere um novo pedido caso o lote ainda esteja disponível.",
    };
  }
  if (atual.status === "CANCELADO") {
    return { ok: false, erro: "Este pedido foi cancelado." };
  }

  const agoraIso = new Date().toISOString();
  const ano = new Date().getFullYear();
  const sufixoTx = Math.random().toString(36).slice(2, 8).toUpperCase();
  const comprovante: OrderPaymentReceipt = {
    codigoTransacao: `TX-${ano}-${sufixoTx}`,
    bandeira,
    ultimos4Digitos: ultimos4Digitos.replace(/\D/g, "").slice(-4),
    parcelas,
    valorParcela,
    pagoEm: agoraIso,
  };

  const pedidoPago: Order = {
    ...atual,
    status: "PAGO",
    comprovante,
    atualizadoEm: agoraIso,
  };

  orders[idx] = pedidoPago;
  writeOrdersRaw(orders);

  // 1. Anúncio sai de PAUSADO e vira VENDIDO definitivamente
  marcarAnuncioComoVendidoLocal(atual.anuncioId);

  // 2. Chats de terceiros sobre o mesmo anúncio viram somente leitura (ENCERRADO)
  encerrarChatsDeTerceiros(atual.anuncioId, atual.compradorId);

  // 3. Notificar vendedor apontando para /meus-anuncios
  criarNotificacao({
    usuarioId: atual.vendedorId,
    tipo: "ORDER_CREATED",
    titulo: `Pagamento confirmado! Lote vendido (${atual.codigo})`,
    mensagem: `O pagamento de ${atual.compradorNome} para "${atual.loteSnapshot.titulo}" foi aprovado (${comprovante.codigoTransacao}). O lote foi encerrado como VENDIDO.`,
    linkDestino: "/meus-anuncios",
  });

  return { ok: true, pedido: pedidoPago };
}

/**
 * Ação opcional do vendedor em Meus Anúncios (US-042):
 * Marca pedido PAGO como EM_TRANSPORTE e notifica o comprador.
 */
export function marcarPedidoEmTransporte(
  pedidoId: string,
  vendedorId: string,
): { ok: boolean; erro?: string; pedido?: Order } {
  verificarExpiracaoReservas();
  const orders = readOrdersRaw();
  const idx = orders.findIndex((o) => o.id === pedidoId);

  if (idx === -1) {
    return { ok: false, erro: "Pedido não encontrado." };
  }

  const atual = orders[idx];
  if (atual.vendedorId !== vendedorId) {
    return { ok: false, erro: "Apenas o vendedor do lote pode atualizar o transporte." };
  }
  if (atual.status !== "PAGO") {
    return { ok: false, erro: "Apenas pedidos pagos podem ser marcados como em transporte." };
  }

  const agoraIso = new Date().toISOString();
  const atualizado: Order = {
    ...atual,
    status: "EM_TRANSPORTE",
    enviadoEm: agoraIso,
    atualizadoEm: agoraIso,
  };

  orders[idx] = atualizado;
  writeOrdersRaw(orders);

  criarNotificacao({
    usuarioId: atual.compradorId,
    tipo: "ORDER_CREATED",
    titulo: `Lote em transporte (${atual.codigo})`,
    mensagem: `O vendedor ${atual.farmName} marcou o lote "${atual.loteSnapshot.titulo}" como em transporte. Assim que receber, confirme o recebimento em Meus Pedidos.`,
    linkDestino: "/pedidos",
  });

  return { ok: true, pedido: atualizado };
}

/**
 * Confirmação de recebimento pelo comprador em /pedidos (US-042):
 * Aceita pedidos PAGO ou EM_TRANSPORTE, muda para CONCLUIDO e notifica o vendedor.
 */
export function confirmarRecebimentoPedido(
  pedidoId: string,
  compradorId: string,
  observacaoEntrega?: string,
): { ok: boolean; erro?: string; pedido?: Order } {
  verificarExpiracaoReservas();
  const orders = readOrdersRaw();
  const idx = orders.findIndex((o) => o.id === pedidoId);

  if (idx === -1) {
    return { ok: false, erro: "Pedido não encontrado." };
  }

  const atual = orders[idx];
  if (atual.compradorId !== compradorId) {
    return { ok: false, erro: "Apenas o comprador dono do pedido pode confirmar o recebimento." };
  }
  if (atual.status !== "PAGO" && atual.status !== "EM_TRANSPORTE") {
    return {
      ok: false,
      erro: "Apenas pedidos pagos ou em transporte podem ter o recebimento confirmado.",
    };
  }

  const agoraIso = new Date().toISOString();
  const obsLimpa = observacaoEntrega?.trim();
  const atualizado: Order = {
    ...atual,
    status: "CONCLUIDO",
    recebidoEm: agoraIso,
    observacaoEntrega: obsLimpa ? obsLimpa : undefined,
    atualizadoEm: agoraIso,
  };

  orders[idx] = atualizado;
  writeOrdersRaw(orders);

  criarNotificacao({
    usuarioId: atual.vendedorId,
    tipo: "ORDER_CREATED",
    titulo: `Recebimento confirmado (${atual.codigo})`,
    mensagem: `${atual.compradorNome} confirmou o recebimento do lote "${atual.loteSnapshot.titulo}". Pedido concluído!`,
    linkDestino: "/meus-anuncios",
  });

  return { ok: true, pedido: atualizado };
}



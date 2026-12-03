import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Icon } from "../../components/Icon";
import { useAuth } from "../../context/authContext";
import { routes } from "../../data/site";
import type { OpenDevelopmentDialog } from "../../data/site";
import type { Order, OrderStatus } from "./orders.types";
import {
  ORDERS_STORAGE_KEY,
  cancelarPedidoReserva,
  confirmarRecebimentoPedido,
  listarPedidosComprador,
} from "./ordersStorage";
import { ReviewModal } from "../reviews/ReviewModal";
import {
  REVIEWS_STORAGE_KEY,
  criarAvaliacao,
  obterAvaliacaoDoUsuarioNoPedido,
} from "../reviews/reviewsStorage";
import "./orders.css";

interface OrdersPageProps {
  onOpenDialog?: OpenDevelopmentDialog;
}

type OrderFilterTab =
  | "TODOS"
  | "AGUARDANDO_PAGAMENTO"
  | "PAGO"
  | "CONCLUIDO"
  | "ENCERRADOS";

function formatBRL(value: number): string {
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function getStatusMeta(status: OrderStatus): { label: string; className: string } {
  switch (status) {
    case "AGUARDANDO_PAGAMENTO":
      return {
        label: "Aguardando Pagamento",
        className: "order-status-badge--pending",
      };
    case "PAGO":
      return {
        label: "Pago",
        className: "order-status-badge--paid",
      };
    case "EM_TRANSPORTE":
      return {
        label: "Em Transporte",
        className: "order-status-badge--transit",
      };
    case "CONCLUIDO":
      return {
        label: "Concluído",
        className: "order-status-badge--completed",
      };
    case "EXPIRADO":
      return {
        label: "Reserva Expirada",
        className: "order-status-badge--expired",
      };
    case "CANCELADO":
      return {
        label: "Cancelado",
        className: "order-status-badge--canceled",
      };
  }
}

export function OrdersPage({ onOpenDialog }: OrdersPageProps) {
  const { session } = useAuth();
  const location = useLocation();
  const initialToast =
    (location.state as { toastMessage?: string } | null)?.toastMessage ?? null;

  const userId = session?.conta?.id || "";
  const [prevUserId, setPrevUserId] = useState(userId);
  const [pedidos, setPedidos] = useState<Order[]>(() =>
    userId ? listarPedidosComprador(userId) : [],
  );
  const [activeTab, setActiveTab] = useState<OrderFilterTab>("TODOS");
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(initialToast);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);
  const [confirmDeliveryOrder, setConfirmDeliveryOrder] = useState<Order | null>(null);
  const [deliveryObs, setDeliveryObs] = useState("");
  const [reviewOrder, setReviewOrder] = useState<Order | null>(null);
  const [, setReviewsTick] = useState(0);

  if (userId !== prevUserId) {
    setPrevUserId(userId);
    setPedidos(userId ? listarPedidosComprador(userId) : []);
  }

  useEffect(() => {
    if (!userId) return;
    const sync = () => {
      setNowMs(Date.now());
      setPedidos(listarPedidosComprador(userId));
      setReviewsTick((t) => t + 1);
    };
    const onStorage = (e: StorageEvent) => {
      if (
        e.key === null ||
        e.key === ORDERS_STORAGE_KEY ||
        e.key === REVIEWS_STORAGE_KEY
      ) {
        sync();
      }
    };

    const intervalId = window.setInterval(sync, 30_000);
    window.addEventListener("safra:orders-updated", sync);
    window.addEventListener("safra:reviews-updated", sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("safra:orders-updated", sync);
      window.removeEventListener("safra:reviews-updated", sync);
      window.removeEventListener("storage", onStorage);
    };
  }, [userId]);

  if (!session) {
    return (
      <section className="orders-page">
        <div className="container">
          <div className="orders-empty-card">
            <Icon name="box" className="orders-empty-card__icon" />
            <h1>Meus Pedidos</h1>
            <p>
              Entre na sua conta SafraDireta para acompanhar suas reservas e
              compras de lotes.
            </p>
            <button
              type="button"
              className="button button--primary"
              onClick={() => onOpenDialog?.("login")}
            >
              Entrar na minha conta
            </button>
          </div>
        </div>
      </section>
    );
  }

  const pedidosFiltrados = pedidos.filter((p) => {
    if (activeTab === "TODOS") return true;
    if (activeTab === "AGUARDANDO_PAGAMENTO") {
      return p.status === "AGUARDANDO_PAGAMENTO";
    }
    if (activeTab === "PAGO") {
      return p.status === "PAGO" || p.status === "EM_TRANSPORTE";
    }
    if (activeTab === "CONCLUIDO") return p.status === "CONCLUIDO";
    return p.status === "EXPIRADO" || p.status === "CANCELADO";
  });

  const pendentesCount = pedidos.filter(
    (p) => p.status === "AGUARDANDO_PAGAMENTO",
  ).length;

  function handleCancelarReserva(pedido: Order) {
    setErrorMsg(null);
    const res = cancelarPedidoReserva(pedido.id, userId);
    if (!res.ok) {
      setErrorMsg(res.erro || "Não foi possível cancelar a reserva.");
      return;
    }
    setPedidos(listarPedidosComprador(userId));
    setFeedbackMsg(
      `Reserva ${pedido.codigo} cancelada. O lote "${pedido.loteSnapshot.titulo}" voltou a ficar ativo no mercado.`,
    );
  }

  return (
    <section className="orders-page" aria-labelledby="orders-page-title">
      <div className="container">
        <header className="orders-header">
          <div>
            <p className="eyebrow">Compras SafraDireta</p>
            <h1 id="orders-page-title">Meus Pedidos</h1>
            <p className="orders-header__subtitle">
              Acompanhe suas reservas de compra (validade de 30 minutos para
              pagamento) e histórico de aquisições.
            </p>
          </div>
          <Link to={routes.market} className="button button--outline">
            Explorar o Mercado
          </Link>
        </header>

        {feedbackMsg && (
          <div className="orders-alert orders-alert--success" role="status">
            <Icon name="check" />
            <span>{feedbackMsg}</span>
            <button
              type="button"
              className="orders-alert__close"
              aria-label="Fechar aviso"
              onClick={() => setFeedbackMsg(null)}
            >
              <Icon name="close" />
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="orders-alert orders-alert--error" role="alert">
            <Icon name="alert" />
            <span>{errorMsg}</span>
            <button
              type="button"
              className="orders-alert__close"
              aria-label="Fechar erro"
              onClick={() => setErrorMsg(null)}
            >
              <Icon name="close" />
            </button>
          </div>
        )}

        <div className="orders-tabs" role="tablist" aria-label="Filtrar pedidos">
          {(
            [
              { id: "TODOS", label: `Todos (${pedidos.length})` },
              {
                id: "AGUARDANDO_PAGAMENTO",
                label: `Aguardando Pagamento (${pendentesCount})`,
              },
              {
                id: "PAGO",
                label: `Pagos / Transporte (${
                  pedidos.filter(
                    (p) => p.status === "PAGO" || p.status === "EM_TRANSPORTE",
                  ).length
                })`,
              },
              {
                id: "CONCLUIDO",
                label: `Concluídos (${
                  pedidos.filter((p) => p.status === "CONCLUIDO").length
                })`,
              },
              {
                id: "ENCERRADOS",
                label: `Expirados / Cancelados (${
                  pedidos.filter(
                    (p) => p.status === "EXPIRADO" || p.status === "CANCELADO",
                  ).length
                })`,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={`orders-tab ${activeTab === tab.id ? "orders-tab--active" : ""}`}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {pedidosFiltrados.length === 0 ? (
          <div className="orders-empty-card">
            <Icon name="box" className="orders-empty-card__icon" />
            <h2>Nenhum pedido encontrado</h2>
            <p>
              {pedidos.length === 0
                ? "Você ainda não gerou pedidos. Adicione lotes ao carrinho para reservar e finalizar sua compra."
                : "Nenhum pedido corresponde ao filtro selecionado."}
            </p>
            <Link to={routes.market} className="button button--primary">
              Ver lotes disponíveis
            </Link>
          </div>
        ) : (
          <div className="orders-list">
            {pedidosFiltrados.map((pedido) => {
              const statusMeta = getStatusMeta(pedido.status);
              const expiraMs = new Date(pedido.expiraEm).getTime();
              const minutosRestantes = Math.max(
                0,
                Math.ceil((expiraMs - nowMs) / 60_000),
              );

              return (
                <article key={pedido.id} className="order-card">
                  <div className="order-card__header">
                    <div className="order-card__code-group">
                      <strong className="order-card__code">{pedido.codigo}</strong>
                      <span className="order-card__date">
                        Gerado em{" "}
                        {new Date(pedido.criadoEm).toLocaleString("pt-BR")}
                      </span>
                    </div>
                    <span className={`order-status-badge ${statusMeta.className}`}>
                      {statusMeta.label}
                    </span>
                  </div>

                  <div className="order-card__body">
                    <Link
                      to={routes.adDetail(pedido.anuncioId)}
                      className="order-card__thumb"
                    >
                      {pedido.loteSnapshot.fotoCapa ? (
                        <img
                          src={pedido.loteSnapshot.fotoCapa}
                          alt={pedido.loteSnapshot.titulo}
                        />
                      ) : (
                        <div className="order-card__thumb-placeholder">
                          {pedido.loteSnapshot.categoria === "ANIMAL" ? "🐂" : "🌾"}
                        </div>
                      )}
                    </Link>

                    <div className="order-card__info">
                      <Link
                        to={routes.adDetail(pedido.anuncioId)}
                        className="order-card__title"
                      >
                        {pedido.loteSnapshot.titulo}
                      </Link>
                      <p className="order-card__meta">
                        {pedido.farmName} ({pedido.vendedorNome}) ·{" "}
                        {pedido.loteSnapshot.cidade}, {pedido.loteSnapshot.uf}
                      </p>
                      <p className="order-card__qty">
                        {pedido.loteSnapshot.resumoQuantidade}
                      </p>
                      <p className="order-card__freight">
                        <strong>Frete:</strong>{" "}
                        {pedido.frete.modalidade === "SAFRALOG"
                          ? `SafraLog para ${pedido.frete.destinoCidade} - ${pedido.frete.destinoUf} (${formatBRL(pedido.valorFrete)})`
                          : "Retirada na Origem / Frota Própria (FOB — R$ 0,00)"}
                      </p>
                    </div>

                    <div className="order-card__totals">
                      <div>
                        <span>Lote</span>
                        <strong>{formatBRL(pedido.valorLote)}</strong>
                      </div>
                      <div>
                        <span>Frete</span>
                        <strong>{formatBRL(pedido.valorFrete)}</strong>
                      </div>
                      <div className="order-card__grand-total">
                        <span>Total</span>
                        <strong>{formatBRL(pedido.valorTotal)}</strong>
                      </div>
                    </div>
                  </div>

                  <div className="order-card__footer">
                    {pedido.status === "AGUARDANDO_PAGAMENTO" ? (
                      <div className="order-card__deadline">
                        <Icon name="clock" />
                        <span>
                          Reserva válida até{" "}
                          <strong>
                            {new Date(pedido.expiraEm).toLocaleTimeString("pt-BR", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </strong>{" "}
                          ({minutosRestantes} min restantes)
                        </span>
                      </div>
                    ) : pedido.status === "CONCLUIDO" && pedido.recebidoEm ? (
                      <div className="order-card__completed-note">
                        <Icon name="check" />
                        <span>
                          Recebido em{" "}
                          <strong>
                            {new Date(pedido.recebidoEm).toLocaleString("pt-BR")}
                          </strong>
                          {pedido.observacaoEntrega
                            ? ` — "${pedido.observacaoEntrega}"`
                            : ""}
                        </span>
                      </div>
                    ) : (
                      <span className="order-card__footer-note">
                        Atualizado em{" "}
                        {new Date(pedido.atualizadoEm).toLocaleString("pt-BR")}
                      </span>
                    )}

                    <div className="order-card__actions">
                      <Link
                        to={routes.chatAd(pedido.anuncioId)}
                        className="button button--outline button--small"
                      >
                        <Icon name="chat" /> Chat do Lote
                      </Link>
                      {pedido.status === "AGUARDANDO_PAGAMENTO" && (
                        <>
                          <button
                            type="button"
                            className="button button--ghost button--small order-cancel-btn"
                            onClick={() => handleCancelarReserva(pedido)}
                          >
                            Cancelar Reserva
                          </button>
                          <Link
                            to={routes.orderPay(pedido.id)}
                            className="button button--primary button--small"
                          >
                            Pagar com Cartão
                          </Link>
                        </>
                      )}
                      {(pedido.status === "PAGO" ||
                        pedido.status === "EM_TRANSPORTE" ||
                        pedido.status === "CONCLUIDO") &&
                        pedido.comprovante && (
                          <button
                            type="button"
                            className="button button--outline button--small"
                            onClick={() => setReceiptOrder(pedido)}
                          >
                            <Icon name="file" /> Ver Comprovante
                          </button>
                        )}
                      {(pedido.status === "PAGO" ||
                        pedido.status === "EM_TRANSPORTE") && (
                        <button
                          type="button"
                          className="button button--primary button--small"
                          onClick={() => {
                            setDeliveryObs("");
                            setConfirmDeliveryOrder(pedido);
                          }}
                        >
                          <Icon name="check" /> Confirmar Recebimento
                        </button>
                      )}
                      {pedido.status === "CONCLUIDO" &&
                        (() => {
                          const minhaAvaliacao =
                            obterAvaliacaoDoUsuarioNoPedido(pedido.id, userId);
                          if (minhaAvaliacao) {
                            return (
                              <span className="my-review-badge">
                                Sua avaliação: ★ {minhaAvaliacao.nota},0
                              </span>
                            );
                          }
                          return (
                            <button
                              type="button"
                              className="button button--primary button--small"
                              onClick={() => setReviewOrder(pedido)}
                            >
                              ★ Avaliar Vendedor
                            </button>
                          );
                        })()}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {receiptOrder && receiptOrder.comprovante && (
        <div
          className="payment-receipt-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="receipt-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setReceiptOrder(null);
          }}
        >
          <div className="payment-receipt-modal">
            <div className="payment-receipt-modal__header">
              <h2 id="receipt-modal-title">
                Comprovante · {receiptOrder.codigo}
              </h2>
              <button
                type="button"
                className="icon-button"
                aria-label="Fechar comprovante"
                onClick={() => setReceiptOrder(null)}
              >
                <Icon name="close" />
              </button>
            </div>

            <dl className="payment-receipt-details">
              <div>
                <dt>Código da Transação</dt>
                <dd>
                  <code>{receiptOrder.comprovante.codigoTransacao}</code>
                </dd>
              </div>
              <div>
                <dt>Cartão Utilizado</dt>
                <dd>
                  {receiptOrder.comprovante.bandeira} ••••{" "}
                  {receiptOrder.comprovante.ultimos4Digitos}
                </dd>
              </div>
              <div>
                <dt>Parcelamento</dt>
                <dd>
                  {receiptOrder.comprovante.parcelas}x de{" "}
                  {formatBRL(receiptOrder.comprovante.valorParcela)}
                </dd>
              </div>
              <div>
                <dt>Total Pago</dt>
                <dd>{formatBRL(receiptOrder.valorTotal)}</dd>
              </div>
              <div>
                <dt>Data e Hora</dt>
                <dd>
                  {new Date(receiptOrder.comprovante.pagoEm).toLocaleString(
                    "pt-BR",
                  )}
                </dd>
              </div>
            </dl>

            <button
              type="button"
              className="button button--primary button--full"
              onClick={() => setReceiptOrder(null)}
            >
              Fechar
            </button>
          </div>
        </div>
      )}

      {confirmDeliveryOrder && (
        <div
          className="payment-receipt-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delivery-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmDeliveryOrder(null);
          }}
        >
          <div className="payment-receipt-modal">
            <div className="payment-receipt-modal__header">
              <h2 id="confirm-delivery-title">
                Confirmar Recebimento · {confirmDeliveryOrder.codigo}
              </h2>
              <button
                type="button"
                className="icon-button"
                aria-label="Fechar confirmação"
                onClick={() => setConfirmDeliveryOrder(null)}
              >
                <Icon name="close" />
              </button>
            </div>

            <p className="order-delivery-modal__question">
              Você confirma que o lote{" "}
              <strong>{confirmDeliveryOrder.loteSnapshot.titulo}</strong> foi
              recebido conforme combinado com{" "}
              <strong>{confirmDeliveryOrder.farmName}</strong>?
            </p>

            <div className="payment-field">
              <label htmlFor="delivery-obs-input">
                Observação de entrega (opcional)
              </label>
              <textarea
                id="delivery-obs-input"
                className="order-delivery-modal__textarea"
                rows={3}
                maxLength={300}
                placeholder="Ex.: Pesagem conferida na balança, documentação em ordem."
                value={deliveryObs}
                onChange={(e) => setDeliveryObs(e.target.value)}
              />
            </div>

            <p className="order-delivery-modal__chat-hint">
              Houve alguma divergência na entrega?{" "}
              <Link
                to={routes.chatAd(confirmDeliveryOrder.anuncioId)}
                onClick={() => setConfirmDeliveryOrder(null)}
              >
                Conversar com o vendedor no chat
              </Link>{" "}
              antes de confirmar.
            </p>

            <div className="order-delivery-modal__actions">
              <button
                type="button"
                className="button button--outline"
                onClick={() => setConfirmDeliveryOrder(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="button button--primary"
                onClick={() => {
                  const res = confirmarRecebimentoPedido(
                    confirmDeliveryOrder.id,
                    userId,
                    deliveryObs,
                  );
                  if (!res.ok) {
                    setErrorMsg(
                      res.erro || "Não foi possível confirmar o recebimento.",
                    );
                    setConfirmDeliveryOrder(null);
                    return;
                  }
                  setPedidos(listarPedidosComprador(userId));
                  setFeedbackMsg(
                    `Recebimento do pedido ${confirmDeliveryOrder.codigo} confirmado! Pedido concluído.`,
                  );
                  setConfirmDeliveryOrder(null);
                  setDeliveryObs("");
                }}
              >
                <Icon name="check" /> Confirmar Recebimento
              </button>
            </div>
          </div>
        </div>
      )}

      {reviewOrder && (
        <ReviewModal
          titulo={`Avaliar Vendedor · ${reviewOrder.codigo}`}
          subtitulo={`Lote: ${reviewOrder.loteSnapshot.titulo}`}
          nomeAvaliado={reviewOrder.farmName || reviewOrder.vendedorNome}
          onClose={() => setReviewOrder(null)}
          onSubmit={(nota, comentario) => {
            const res = criarAvaliacao({
              pedidoId: reviewOrder.id,
              autorId: userId,
              autorNome: session.conta.nome,
              nota,
              comentario,
            });
            if (!res.ok) {
              setErrorMsg(res.erro || "Não foi possível enviar sua avaliação.");
              setReviewOrder(null);
              return;
            }
            setReviewOrder(null);
            setReviewsTick((t) => t + 1);
            setFeedbackMsg(
              `Avaliação (★ ${nota},0) enviada para ${reviewOrder.farmName || reviewOrder.vendedorNome}!`,
            );
          }}
        />
      )}
    </section>
  );
}

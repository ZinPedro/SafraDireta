import { type FormEvent, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Icon } from "../../components/Icon";
import { useAuth } from "../../context/authContext";
import { routes } from "../../data/site";
import type { OpenDevelopmentDialog } from "../../data/site";
import {
  calcularParcelas,
  detectarBandeiraCartao,
  formatarCpfCnpj,
  formatarNumeroCartao,
  formatarValidadeCartao,
  somenteDigitos,
  validarCpfCnpjBasico,
  validarCvv,
  validarLuhn,
  validarValidadeCartao,
} from "./cardValidation";
import type { Order } from "./orders.types";
import { obterPedido, pagarPedido } from "./ordersApi";
import { OrderChatButton } from "./OrderChatButton";
import "./orders.css";

interface PaymentPageProps {
  onOpenDialog?: OpenDevelopmentDialog;
}

function formatBRL(value: number): string {
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

export function PaymentPage({ onOpenDialog }: PaymentPageProps) {
  const { pedidoId } = useParams<{ pedidoId: string }>();
  const { session } = useAuth();
  const userId = session?.conta?.id || "";

  const token = session?.token;
  const requestKey = token && pedidoId ? `${token}:${pedidoId}` : null;
  const [orderState, setOrderState] = useState<{ key: string; pedido: Order | null; error?: string }>();
  const currentOrder = orderState?.key === requestKey ? orderState : undefined;
  const pedido = currentOrder?.pedido ?? null;
  const paidOrder = pedido?.compradorId === userId && pedido.comprovante ? pedido : null;
  const [submitting, setSubmitting] = useState(false);
  const attempt = useRef<{ key: string; id: string } | null>(null);
  const revision = useRef(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Campos do formulário (nunca persistidos no localStorage)
  const [cardNumber, setCardNumber] = useState("");
  const [cardHolder, setCardHolder] = useState("");
  const [cardExpiry, setCardExpiry] = useState("");
  const [cardCvv, setCardCvv] = useState("");
  const [holderDoc, setHolderDoc] = useState("");
  const [parcelas, setParcelas] = useState(1);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!token || !pedidoId || !requestKey) return;
    const request = new AbortController();
    const load = () => {
      const startedAt = revision.current;
      setNowMs(Date.now());
      void obterPedido(token, pedidoId, request.signal)
        .then((pedido) => {
          if (!request.signal.aborted && startedAt === revision.current) {
            setOrderState({ key: requestKey, pedido });
          }
        })
        .catch((error: Error) => {
          if (!request.signal.aborted && startedAt === revision.current) {
            setOrderState((current) => current?.key === requestKey && current.pedido
              ? current
              : { key: requestKey, pedido: null, error: error.message });
          }
        });
    };
    load();
    const intervalId = window.setInterval(load, 30_000);
    return () => {
      request.abort();
      window.clearInterval(intervalId);
    };
  }, [token, pedidoId, requestKey]);

  if (!session) {
    return (
      <section className="orders-page">
        <div className="container">
          <div className="orders-empty-card">
            <Icon name="lock" className="orders-empty-card__icon" />
            <h1>Pagamento Seguro</h1>
            <p>
              Entre na sua conta SafraDireta para acessar o pagamento do seu
              pedido.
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

  if (paidOrder && paidOrder.comprovante) {
    const comp = paidOrder.comprovante;
    return (
      <section className="orders-page" aria-labelledby="payment-receipt-title">
        <div className="container">
          <div className="payment-receipt-card" role="status">
            <div className="payment-receipt-card__icon">
              <Icon name="check" />
            </div>
            <p className="eyebrow">Pagamento Aprovado</p>
            <h1 id="payment-receipt-title">Compra confirmada com sucesso!</h1>
            <p className="payment-receipt-card__subtitle">
              O pedido <strong>{paidOrder.codigo}</strong> foi pago e o lote{" "}
              <strong>{paidOrder.loteSnapshot.titulo}</strong> agora é seu.
            </p>

            <dl className="payment-receipt-details">
              <div>
                <dt>Código da Transação</dt>
                <dd>
                  <code>{comp.codigoTransacao}</code>
                </dd>
              </div>
              <div>
                <dt>Cartão Utilizado</dt>
                <dd>
                  {comp.bandeira} •••• {comp.ultimos4Digitos}
                </dd>
              </div>
              <div>
                <dt>Parcelamento</dt>
                <dd>
                  {comp.parcelas}x de {formatBRL(comp.valorParcela)}
                </dd>
              </div>
              <div>
                <dt>Total Pago</dt>
                <dd>{formatBRL(paidOrder.valorTotal)}</dd>
              </div>
              <div>
                <dt>Data e Hora</dt>
                <dd>{new Date(comp.pagoEm).toLocaleString("pt-BR")}</dd>
              </div>
            </dl>

            <div className="payment-receipt-actions">
              {token && (
                <OrderChatButton anuncioId={paidOrder.anuncioId} token={token} className="button button--primary">
                  <Icon name="chat" /> Combinar logística no chat
                </OrderChatButton>
              )}
              <Link to={routes.orders} className="button button--outline">
                Ir para Meus Pedidos
              </Link>
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (requestKey && !currentOrder) {
    return <p className="container" role="status">Carregando pedido...</p>;
  }

  if (!pedido || pedido.compradorId !== userId) {
    return (
      <section className="orders-page">
        <div className="container">
          <div className="orders-empty-card">
            <Icon name="alert" className="orders-empty-card__icon" />
            <h1>{currentOrder?.error || "Pedido não encontrado"}</h1>
            <p>
              Este pedido não existe ou não pertence à sua conta autenticada.
            </p>
            <Link to={routes.orders} className="button button--primary">
              Voltar para Meus Pedidos
            </Link>
          </div>
        </div>
      </section>
    );
  }

  if (pedido.status !== "AGUARDANDO_PAGAMENTO") {
    const msg =
      pedido.status === "PAGO"
        ? "Este pedido já foi pago anteriormente."
        : pedido.status === "EXPIRADO"
        ? "O prazo de 30 minutos da reserva deste pedido expirou."
        : "Este pedido foi cancelado e não pode ser pago.";

    return (
      <section className="orders-page">
        <div className="container">
          <div className="orders-empty-card">
            <Icon name="alert" className="orders-empty-card__icon" />
            <h1>Pagamento indisponível</h1>
            <p>{msg}</p>
            <Link to={routes.orders} className="button button--primary">
              Voltar para Meus Pedidos
            </Link>
          </div>
        </div>
      </section>
    );
  }

  const brand = detectarBandeiraCartao(cardNumber);
  const installmentOptions = calcularParcelas(pedido.valorTotal, 12);
  const selectedInstallment =
    installmentOptions.find((o) => o.parcelas === parcelas) ??
    installmentOptions[0];

  const minutosRestantes = Math.max(
    0,
    Math.ceil((new Date(pedido.expiraEm).getTime() - nowMs) / 60_000),
  );

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!pedido || !token || !requestKey || submitting) return;

    const errs: Record<string, string> = {};
    if (!validarLuhn(cardNumber)) {
      errs.cardNumber = "Número do cartão inválido (verifique os dígitos).";
    }
    if (cardHolder.trim().length < 3) {
      errs.cardHolder = "Informe o nome impresso no cartão.";
    }
    const validadeRes = validarValidadeCartao(cardExpiry);
    if (!validadeRes.valido) {
      errs.cardExpiry = validadeRes.erro || "Validade inválida.";
    }
    if (!validarCvv(cardCvv, brand)) {
      errs.cardCvv =
        brand === "Amex"
          ? "Para Amex, informe os 4 dígitos do CVV."
          : "Informe os 3 ou 4 dígitos do CVV.";
    }
    if (!validarCpfCnpjBasico(holderDoc)) {
      errs.holderDoc = "Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido.";
    }

    setFormErrors(errs);
    if (Object.keys(errs).length > 0) return;

    const ultimosQuatro = somenteDigitos(cardNumber).slice(-4);
    const parcelas = selectedInstallment.parcelas;
    const attemptKey = `${requestKey}:${brand}:${ultimosQuatro}:${parcelas}`;
    if (attempt.current?.key !== attemptKey) {
      attempt.current = { key: attemptKey, id: crypto.randomUUID() };
    }
    setSubmitting(true);
    setSubmitError(null);
    revision.current += 1;
    try {
      const pago = await pagarPedido(token, pedido.id, {
        bandeira: brand,
        ultimosQuatro,
        parcelas,
        idTentativa: attempt.current.id,
      });
      revision.current += 1;
      setOrderState({ key: requestKey, pedido: pago });
      setCardNumber("");
      setCardHolder("");
      setCardExpiry("");
      setCardCvv("");
      setHolderDoc("");
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Não foi possível processar o pagamento.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="orders-page" aria-labelledby="payment-page-title">
      <div className="container">
        <header className="orders-header">
          <div>
            <p className="eyebrow">Checkout Seguro · Pedido {pedido.codigo}</p>
            <h1 id="payment-page-title">Pagar Compra com Cartão</h1>
          </div>
          <Link to={routes.orders} className="button button--outline">
            Voltar para Meus Pedidos
          </Link>
        </header>

        {submitError && (
          <div className="orders-alert orders-alert--error" role="alert">
            <Icon name="alert" />
            <span>{submitError}</span>
          </div>
        )}

        <div className="payment-layout">
          {/* Coluna Esquerda: Formulário de Cartão */}
          <form
            className="payment-form-card"
            onSubmit={handleSubmit}
            noValidate
          >
            <div className="payment-form-card__header">
              <h2>Dados do Cartão de Crédito</h2>
              <span className="payment-security-badge">
                <Icon name="lock" /> Ambiente seguro (dados não armazenados)
              </span>
            </div>

            <div className="payment-field">
              <label htmlFor="pay-card-number">
                Número do cartão <span>*</span>
              </label>
              <div className="payment-card-input-wrap">
                <input
                  id="pay-card-number"
                  type="text"
                  inputMode="numeric"
                  autoComplete="cc-number"
                  placeholder="0000 0000 0000 0000"
                  value={cardNumber}
                  aria-invalid={Boolean(formErrors.cardNumber)}
                  onChange={(e) => {
                    setCardNumber(formatarNumeroCartao(e.target.value));
                    if (formErrors.cardNumber) {
                      setFormErrors((prev) => ({ ...prev, cardNumber: "" }));
                    }
                  }}
                />
                <span className="payment-brand-pill">{brand}</span>
              </div>
              {formErrors.cardNumber && (
                <p className="payment-field-error" role="alert">
                  {formErrors.cardNumber}
                </p>
              )}
            </div>

            <div className="payment-field">
              <label htmlFor="pay-card-holder">
                Nome impresso no cartão <span>*</span>
              </label>
              <input
                id="pay-card-holder"
                type="text"
                autoComplete="cc-name"
                placeholder="Como está gravado no cartão"
                value={cardHolder}
                aria-invalid={Boolean(formErrors.cardHolder)}
                onChange={(e) => {
                  setCardHolder(e.target.value.toUpperCase());
                  if (formErrors.cardHolder) {
                    setFormErrors((prev) => ({ ...prev, cardHolder: "" }));
                  }
                }}
              />
              {formErrors.cardHolder && (
                <p className="payment-field-error" role="alert">
                  {formErrors.cardHolder}
                </p>
              )}
            </div>

            <div className="payment-field-row">
              <div className="payment-field">
                <label htmlFor="pay-card-expiry">
                  Validade (MM/AA) <span>*</span>
                </label>
                <input
                  id="pay-card-expiry"
                  type="text"
                  inputMode="numeric"
                  autoComplete="cc-exp"
                  placeholder="MM/AA"
                  maxLength={5}
                  value={cardExpiry}
                  aria-invalid={Boolean(formErrors.cardExpiry)}
                  onChange={(e) => {
                    setCardExpiry(formatarValidadeCartao(e.target.value));
                    if (formErrors.cardExpiry) {
                      setFormErrors((prev) => ({ ...prev, cardExpiry: "" }));
                    }
                  }}
                />
                {formErrors.cardExpiry && (
                  <p className="payment-field-error" role="alert">
                    {formErrors.cardExpiry}
                  </p>
                )}
              </div>

              <div className="payment-field">
                <label htmlFor="pay-card-cvv">
                  CVV <span>*</span>
                </label>
                <input
                  id="pay-card-cvv"
                  type="password"
                  inputMode="numeric"
                  autoComplete="cc-csc"
                  placeholder={brand === "Amex" ? "4 dígitos" : "3 dígitos"}
                  maxLength={4}
                  value={cardCvv}
                  aria-invalid={Boolean(formErrors.cardCvv)}
                  onChange={(e) => {
                    setCardCvv(somenteDigitos(e.target.value).slice(0, 4));
                    if (formErrors.cardCvv) {
                      setFormErrors((prev) => ({ ...prev, cardCvv: "" }));
                    }
                  }}
                />
                {formErrors.cardCvv && (
                  <p className="payment-field-error" role="alert">
                    {formErrors.cardCvv}
                  </p>
                )}
              </div>
            </div>

            <div className="payment-field">
              <label htmlFor="pay-holder-doc">
                CPF ou CNPJ do titular <span>*</span>
              </label>
              <input
                id="pay-holder-doc"
                type="text"
                inputMode="numeric"
                placeholder="000.000.000-00"
                value={holderDoc}
                aria-invalid={Boolean(formErrors.holderDoc)}
                onChange={(e) => {
                  setHolderDoc(formatarCpfCnpj(e.target.value));
                  if (formErrors.holderDoc) {
                    setFormErrors((prev) => ({ ...prev, holderDoc: "" }));
                  }
                }}
              />
              {formErrors.holderDoc && (
                <p className="payment-field-error" role="alert">
                  {formErrors.holderDoc}
                </p>
              )}
            </div>

            <div className="payment-field">
              <label htmlFor="pay-installments">
                Parcelamento <span>*</span>
              </label>
              <select
                id="pay-installments"
                value={parcelas}
                onChange={(e) => setParcelas(Number(e.target.value))}
              >
                {installmentOptions.map((opt) => (
                  <option key={opt.parcelas} value={opt.parcelas}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              className="button button--primary button--large button--full"
            >
              Confirmar Pagamento ({formatBRL(pedido.valorTotal)})
            </button>
          </form>

          {/* Coluna Direita: Resumo do Pedido */}
          <aside className="payment-summary-card" aria-label="Resumo do pedido">
            <h2>Resumo do Pedido</h2>
            <div className="payment-summary-lot">
              {pedido.loteSnapshot.fotoCapa ? (
                <img
                  src={pedido.loteSnapshot.fotoCapa}
                  alt={pedido.loteSnapshot.titulo}
                />
              ) : (
                <div className="payment-summary-lot__placeholder">
                  {pedido.loteSnapshot.categoria === "ANIMAL" ? "🐂" : "🌾"}
                </div>
              )}
              <div>
                <strong>{pedido.loteSnapshot.titulo}</strong>
                <span>
                  {pedido.farmName} ({pedido.vendedorNome})
                </span>
                <span>
                  {pedido.loteSnapshot.cidade}, {pedido.loteSnapshot.uf}
                </span>
              </div>
            </div>

            <div className="payment-summary-deadline">
              <Icon name="clock" />
              <span>
                Reserva expira em{" "}
                <strong>{minutosRestantes} min</strong> (
                {new Date(pedido.expiraEm).toLocaleTimeString("pt-BR", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
                )
              </span>
            </div>

            <dl className="cart-summary__rows">
              <div>
                <dt>Valor do Lote</dt>
                <dd>{formatBRL(pedido.valorLote)}</dd>
              </div>
              <div>
                <dt>
                  Frete (
                  {pedido.frete.modalidade === "SAFRALOG"
                    ? `SafraLog · ${pedido.frete.destinoCidade}/${pedido.frete.destinoUf}`
                    : "FOB"}
                  )
                </dt>
                <dd>{formatBRL(pedido.valorFrete)}</dd>
              </div>
              <div className="cart-summary__total">
                <dt>Total a Pagar</dt>
                <dd>{formatBRL(pedido.valorTotal)}</dd>
              </div>
            </dl>
          </aside>
        </div>
      </div>
    </section>
  );
}

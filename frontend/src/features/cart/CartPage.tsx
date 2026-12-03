import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Icon } from "../../components/Icon";
import { useAuth } from "../../context/authContext";
import { routes } from "../../data/site";
import type { OpenDevelopmentDialog } from "../../data/site";
import { UFS_BRASIL, obterTodosMunicipiosPorUf } from "../ads/locationAgro";
import { loadUserProfile } from "../profile/profile";
import { useCart, type FreightSelection } from "./cartContext";
import "./cart.css";

interface CartPageProps {
  onOpenDialog?: OpenDevelopmentDialog;
}

function formatBRL(value: number): string {
  return value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

export function CartPage({ onOpenDialog }: CartPageProps) {
  const { session } = useAuth();
  const navigate = useNavigate();
  const token = session?.token;
  const [profileLocation, setProfileLocation] = useState<{ token: string; cidade: string; uf: string }>();
  const location = profileLocation?.token === token ? profileLocation : undefined;
  const { itens, loading, busy, error, refresh, remove, quote, checkout } = useCart();
  const [bulkUf, setBulkUf] = useState("");
  const [bulkCidade, setBulkCidade] = useState("");
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [draftState, setDraftState] = useState<{ token: string | undefined; values: Record<string, FreightSelection> }>();
  const drafts = draftState?.token === token ? draftState?.values ?? {} : {};

  function setDrafts(update: (current: Record<string, FreightSelection>) => Record<string, FreightSelection>) {
    setDraftState((current) => ({
      token,
      values: update(current?.token === token ? current?.values ?? {} : {}),
    }));
  }

  useEffect(() => {
    if (!token) return;
    let active = true;
    void loadUserProfile().then((result) => {
      if (!active || !result.ok) return;
      const { address, seller } = result.profile;
      if (address.cidade && address.uf) {
        setProfileLocation({ token, cidade: address.cidade, uf: address.uf });
      } else if (seller?.city && seller.state) {
        setProfileLocation({ token, cidade: seller.city, uf: seller.state });
      }
    }).catch(() => {});
    return () => { active = false; };
  }, [token]);

  async function run(action: () => Promise<void>) {
    setActionError(null);
    setFeedbackMsg(null);
    try {
      await action();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "Não foi possível atualizar o carrinho.");
    }
  }

  function clearDrafts(ids: string[]) {
    setDrafts((current) => Object.fromEntries(
      Object.entries(current).filter(([id]) => !ids.includes(id)),
    ));
  }

  function saveQuote(ids: string[], selection: FreightSelection) {
    return run(async () => {
      await quote(ids, selection);
      clearDrafts(ids);
      setFeedbackMsg("Frete atualizado.");
    });
  }

  if (!session) {
    return (
      <section className="cart-page">
        <div className="container">
          <div className="cart-empty-card">
            <Icon name="cart" className="cart-empty-card__icon" />
            <h1>Seu Carrinho de Lotes</h1>
            <p>
              Entre na sua conta SafraDireta para visualizar os lotes salvos,
              calcular fretes e avançar para o fechamento da compra.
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

  const hasUnavailableItems = itens.some((item) => !item.disponivel);
  const hasPendingQuote = itens.some((item) => drafts[item.anuncioId]);

  const subtotalLotes = itens.reduce(
    (acc, item) => acc + item.snapshot.precoTotal,
    0,
  );
  const totalFretes = itens.reduce(
    (acc, item) => acc + item.frete.valorTotalFrete,
    0,
  );
  const totalGeral = subtotalLotes + totalFretes;

  return (
    <section className="cart-page" aria-labelledby="cart-page-title">
      <div className="container">
        <header className="cart-header">
          <div>
            <p className="eyebrow">Compras SafraDireta</p>
            <h1 id="cart-page-title">Carrinho de Lotes</h1>
            <p className="cart-header__subtitle">
              Cada anúncio representa um lote fechado único. Configure o frete
              individualmente ou aplique um destino único.
            </p>
          </div>
          <Link to={routes.market} className="button button--outline">
            Continuar explorando o Mercado
          </Link>
        </header>

        {actionError && <p className="cart-summary__warning" role="alert">{actionError}</p>}
        {error && (
          <div role="alert">
            <p>{error}</p>
            <button type="button" className="button button--outline" onClick={refresh}>
              Recarregar carrinho
            </button>
          </div>
        )}
        {loading ? (
          <p role="status">Carregando seu carrinho...</p>
        ) : itens.length === 0 && !error ? (
          <div className="cart-empty-card">
            <Icon name="cart" className="cart-empty-card__icon" />
            <h2>Seu carrinho está vazio</h2>
            <p>
              Explore os lotes disponíveis de pecuária e grãos no Mercado e
              adicione aqueles de seu interesse.
            </p>
            <Link to={routes.market} className="button button--primary">
              Explorar o Mercado
            </Link>
          </div>
        ) : itens.length > 0 && (
          <div className="cart-layout">
            <div className="cart-main">
              {/* Atalho de Destino Único */}
              <div className="cart-bulk-destination">
                <div className="cart-bulk-destination__header">
                  <strong>Atalho de Destino Único (SafraLog)</strong>
                  <span>
                    Aplique a mesma cidade de entrega para recalcular o frete de
                    todos os lotes do carrinho.
                  </span>
                </div>

                {location && (
                  <div className="cart-bulk-destination__shortcut">
                    <button
                      type="button"
                      className="market-location-shortcut__btn"
                      onClick={() => {
                        setBulkUf(location.uf);
                        setBulkCidade(location.cidade);
                      }}
                    >
                      <Icon name="location" />
                      Usar cidade do meu perfil ({location.cidade} - {location.uf})
                    </button>
                  </div>
                )}

                <div className="cart-bulk-destination__controls">
                  <select
                    aria-label="UF de destino para todos os lotes"
                    className="market-location-select"
                    value={bulkUf}
                    onChange={(e) => {
                      setBulkUf(e.target.value);
                      setBulkCidade("");
                    }}
                  >
                    <option value="">Selecione a UF...</option>
                    {UFS_BRASIL.map((estado) => (
                      <option key={estado.sigla} value={estado.sigla}>
                        {estado.sigla} — {estado.nome}
                      </option>
                    ))}
                  </select>

                  <input
                    type="text"
                    list="cart-bulk-cities"
                    className="market-number-input market-location-input"
                    placeholder={
                      bulkUf
                        ? "Digite ou selecione o município..."
                        : "Selecione a UF primeiro"
                    }
                    value={bulkCidade}
                    disabled={!bulkUf}
                    onChange={(e) => setBulkCidade(e.target.value)}
                    aria-label="Município de destino para todos os lotes"
                  />
                  <datalist id="cart-bulk-cities">
                    {obterTodosMunicipiosPorUf(bulkUf).map((cidade) => (
                      <option key={cidade} value={cidade} />
                    ))}
                  </datalist>

                  <button
                    type="button"
                    className="button button--primary"
                    disabled={busy || !bulkUf || !bulkCidade.trim() || hasUnavailableItems}
                    onClick={() => saveQuote(itens.map((item) => item.anuncioId), {
                      modalidade: "SAFRALOG", destinoCidade: bulkCidade, destinoUf: bulkUf,
                    })}
                  >
                    Aplicar destino a todos os lotes
                  </button>
                </div>

                {feedbackMsg && (
                  <p className="cart-bulk-destination__feedback" role="status">
                    <Icon name="check" /> {feedbackMsg}
                  </p>
                )}
              </div>

              {/* Lista de Lotes */}
              <div className="cart-items-list">
                {itens.map((item) => {
                  const isUnavailable = !item.disponivel;
                  const draft = drafts[item.anuncioId];
                  const selection = draft ?? item.frete;
                  function selectFreight(value: FreightSelection) {
                    setDrafts((current) => ({ ...current, [item.anuncioId]: value }));
                  }
                  const datalistId = `cart-item-cities-${item.anuncioId}`;

                  return (
                    <article
                      key={item.anuncioId}
                      className={`cart-item-card ${
                        isUnavailable ? "cart-item-card--unavailable" : ""
                      }`}
                    >
                      {isUnavailable && (
                        <div className="cart-item-unavailable-alert" role="alert">
                          <Icon name="alert" />
                          <div>
                            <strong>Lote indisponível no momento</strong>
                            <p>
                              Remova este lote para prosseguir com a compra.
                            </p>
                          </div>
                        </div>
                      )}

                      <div className="cart-item-card__top">
                        <Link
                          to={routes.adDetail(item.anuncioId)}
                          className="cart-item-card__thumb"
                        >
                          {!isUnavailable && item.snapshot.fotoCapa ? (
                            <img
                              src={item.snapshot.fotoCapa}
                              alt={item.snapshot.titulo}
                            />
                          ) : (
                            <div className="cart-item-card__thumb-placeholder">
                              {item.snapshot.categoria === "ANIMAL" ? "🐂" : "🌾"}
                            </div>
                          )}
                        </Link>

                        <div className="cart-item-card__info">
                          <span className="cart-item-card__category">
                            {item.snapshot.categoria === "ANIMAL"
                              ? "Pecuária"
                              : "Grãos e Café"}
                          </span>
                          <Link
                            to={routes.adDetail(item.anuncioId)}
                            className="cart-item-card__title"
                          >
                            {item.snapshot.titulo}
                          </Link>
                          <p className="cart-item-card__meta">
                            {item.snapshot.farmName} · Origem:{" "}
                            {item.snapshot.cidade}, {item.snapshot.uf}
                          </p>
                          <p className="cart-item-card__qty">
                            {item.snapshot.resumoQuantidade}
                          </p>
                        </div>

                        <div className="cart-item-card__price-col">
                          <span className="cart-item-card__price-label">
                            Valor do Lote
                          </span>
                          <strong className="cart-item-card__price">
                            {formatBRL(item.snapshot.precoTotal)}
                          </strong>
                          <button
                            type="button"
                            className="cart-item-remove-btn"
                            disabled={busy}
                            onClick={() => run(async () => {
                              await remove(item.anuncioId);
                              clearDrafts([item.anuncioId]);
                            })}
                          >
                            <Icon name="trash" /> Remover
                          </button>
                        </div>
                      </div>

                      {/* Frete Independente do Lote */}
                      <div className="cart-item-freight">
                        <div className="cart-item-freight__header">
                          <span>Logística deste lote:</span>
                          <div className="cart-item-freight__tabs">
                            <button
                              type="button"
                              className={`cart-freight-tab ${
                                selection.modalidade === "SAFRALOG"
                                  ? "cart-freight-tab--active"
                                  : ""
                              }`}
                              disabled={busy || isUnavailable}
                              onClick={() => {
                                if (selection.modalidade === "SAFRALOG") return;
                                selectFreight({
                                  modalidade: "SAFRALOG",
                                  destinoCidade: selection.destinoCidade || location?.cidade,
                                  destinoUf: selection.destinoUf || location?.uf,
                                });
                              }}
                            >
                              🚚 SafraLog
                            </button>
                            <button
                              type="button"
                              className={`cart-freight-tab ${
                                selection.modalidade === "FOB"
                                  ? "cart-freight-tab--active"
                                  : ""
                              }`}
                              disabled={busy || isUnavailable}
                              onClick={() => saveQuote([item.anuncioId], { modalidade: "FOB" })}
                            >
                              🏭 Retirada Própria (FOB — R$ 0,00)
                            </button>
                          </div>
                        </div>

                        {selection.modalidade === "SAFRALOG" ? (
                          <div className="cart-item-freight__safra">
                            <div className="cart-item-freight__inputs">
                              <select
                                aria-label={`UF de destino para ${item.snapshot.titulo}`}
                                className="market-location-select"
                                value={selection.destinoUf ?? ""}
                                disabled={busy || isUnavailable}
                                onChange={(e) => selectFreight({ modalidade: "SAFRALOG", destinoUf: e.target.value, destinoCidade: "" })}
                              >
                                <option value="">UF...</option>
                                {UFS_BRASIL.map((estado) => (
                                  <option key={estado.sigla} value={estado.sigla}>
                                    {estado.sigla}
                                  </option>
                                ))}
                              </select>

                              <input
                                type="text"
                                list={datalistId}
                                className="market-number-input market-location-input"
                                placeholder="Município de destino..."
                                value={selection.destinoCidade ?? ""}
                                disabled={busy || isUnavailable || !selection.destinoUf}
                                onChange={(e) => selectFreight({ ...selection, destinoCidade: e.target.value })}
                              />
                              <datalist id={datalistId}>
                                {obterTodosMunicipiosPorUf(
                                  selection.destinoUf ?? "",
                                ).map((cidade) => (
                                  <option key={cidade} value={cidade} />
                                ))}
                              </datalist>
                            </div>

                            {draft && (
                              <button
                                type="button"
                                className="button button--outline button--small"
                                disabled={busy || isUnavailable || !draft.destinoUf || !draft.destinoCidade?.trim()}
                                onClick={() => saveQuote([item.anuncioId], draft)}
                              >
                                Calcular frete
                              </button>
                            )}
                            {!draft && item.frete.quote ? (
                              <div className="cart-item-freight__quote">
                                <span>
                                  {item.frete.quote.numeroViagens}x{" "}
                                  {item.frete.quote.tipoVeiculo} · ~
                                  {item.frete.quote.distanciaRodoviariaKm.toLocaleString(
                                    "pt-BR",
                                  )}{" "}
                                  km · {item.frete.quote.prazoEstimado}
                                </span>
                                <strong>
                                  {formatBRL(item.frete.valorTotalFrete)}
                                </strong>
                              </div>
                            ) : (
                              <p className="cart-item-freight__pending">
                                Selecione UF e município válidos para calcular o
                                frete SafraLog.
                              </p>
                            )}
                          </div>
                        ) : (
                          <div className="cart-item-freight__fob">
                            <span>
                              Retirada direta em {item.snapshot.cidade} -{" "}
                              {item.snapshot.uf}
                            </span>
                            <strong>R$ 0,00</strong>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>

            {/* Resumo Lateral */}
            <aside className="cart-summary" aria-label="Resumo do pedido">
              <h2>Resumo da Compra</h2>
              <dl className="cart-summary__rows">
                <div>
                  <dt>
                    Subtotal ({itens.length}{" "}
                    {itens.length === 1 ? "lote" : "lotes"})
                  </dt>
                  <dd>{formatBRL(subtotalLotes)}</dd>
                </div>
                <div>
                  <dt>Total de Fretes</dt>
                  <dd>{formatBRL(totalFretes)}</dd>
                </div>
                <div className="cart-summary__total">
                  <dt>Total Geral Estimado</dt>
                  <dd>{formatBRL(totalGeral)}</dd>
                </div>
              </dl>

              {hasUnavailableItems && (
                <p className="cart-summary__warning" role="alert">
                  Remova os lotes indisponíveis para prosseguir com a compra.
                </p>
              )}

              {!hasUnavailableItems && hasPendingQuote && (
                <p className="cart-summary__hint">
                  Confirme o cálculo do frete ou selecione retirada na origem antes de finalizar.
                </p>
              )}

              {!isConfirmOpen ? (
                <button
                  type="button"
                  className="button button--primary button--large button--full"
                  disabled={busy || Boolean(error) || hasUnavailableItems || hasPendingQuote}
                  onClick={() => {
                    setActionError(null);
                    setIsConfirmOpen(true);
                  }}
                >
                  Finalizar Compra
                </button>
              ) : (
                <div className="cart-confirm-box" role="region" aria-label="Confirmação da reserva">
                  <p className="cart-confirm-box__title">
                    Confirmar geração de {itens.length}{" "}
                    {itens.length === 1 ? "pedido" : "pedidos"}?
                  </p>
                  <p className="cart-confirm-box__desc">
                    Os lotes serão reservados e pausados por{" "}
                    <strong>30 minutos</strong> aguardando pagamento.
                  </p>
                  <div className="cart-confirm-box__actions">
                    <button
                      type="button"
                      className="button button--primary button--full"
                      disabled={busy || Boolean(error) || hasUnavailableItems || hasPendingQuote}
                      onClick={() => run(async () => {
                        setIsConfirmOpen(false);
                        const qtd = await checkout();
                        navigate(routes.orders, {
                          state: {
                            toastMessage: `${qtd} ${qtd === 1 ? "pedido gerado" : "pedidos gerados"} com sucesso. Reserva válida por 30 minutos.`,
                          },
                        });
                      })}
                    >
                      Confirmar e Gerar Pedidos
                    </button>
                    <button
                      type="button"
                      className="button button--outline button--full"
                      onClick={() => setIsConfirmOpen(false)}
                    >
                      Voltar
                    </button>
                  </div>
                </div>
              )}
            </aside>
          </div>
        )}
      </div>
    </section>
  );
}

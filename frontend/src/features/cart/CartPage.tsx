import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Icon } from "../../components/Icon";
import { useAuth } from "../../context/authContext";
import { routes } from "../../data/site";
import type { OpenDevelopmentDialog } from "../../data/site";
import type { MarketplaceAd } from "../ads/ads.types";
import { obterAnuncioPorId } from "../ads/adsStorage";
import { UFS_BRASIL, obterTodosMunicipiosPorUf } from "../ads/locationAgro";
import { finalizarCompraCarrinho } from "../orders/ordersStorage";
import type { CartItem } from "./cart.types";
import {
  CART_STORAGE_KEY,
  aplicarDestinoATodosItens,
  atualizarFreteItemCarrinho,
  listarItensCarrinho,
  removerDoCarrinho,
} from "./cartStorage";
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
  const userId = session?.conta?.id || "";

  const [prevUserId, setPrevUserId] = useState(userId);
  const [itens, setItens] = useState<CartItem[]>(() =>
    userId ? listarItensCarrinho(userId) : [],
  );
  const [liveAds, setLiveAds] = useState<Record<string, MarketplaceAd | null>>({});
  const [bulkUf, setBulkUf] = useState("");
  const [bulkCidade, setBulkCidade] = useState("");
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);

  if (userId !== prevUserId) {
    setPrevUserId(userId);
    setItens(userId ? listarItensCarrinho(userId) : []);
    setLiveAds({});
  }

  // Perfil do usuário logado (atalho)
  const { cidade: perfilCidade, uf: perfilUf } = (() => {
    if (!userId) return { cidade: "", uf: "" };
    try {
      const raw = localStorage.getItem(`safradireta_mock_profile:${userId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        const cidade = (
          parsed?.seller?.city ||
          parsed?.address?.cidade ||
          parsed?.city ||
          ""
        ) as string;
        const uf = (
          parsed?.seller?.state ||
          parsed?.address?.uf ||
          parsed?.state ||
          ""
        ) as string;
        return { cidade: cidade.trim(), uf: uf.trim().toUpperCase() };
      }
    } catch {
      /* ignore */
    }
    return { cidade: "", uf: "" };
  })();

  // Sincronização em tempo real com localStorage / eventos
  useEffect(() => {
    if (!userId) return;
    const sync = () => setItens(listarItensCarrinho(userId));
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === CART_STORAGE_KEY) sync();
    };
    window.addEventListener("safra:cart-updated", sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("safra:cart-updated", sync);
      window.removeEventListener("storage", onStorage);
    };
  }, [userId]);

  // Verificar disponibilidade atualizada de cada lote
  useEffect(() => {
    if (!userId || itens.length === 0) return;
    let active = true;

    Promise.all(
      itens.map(async (item) => {
        const ad = await obterAnuncioPorId(item.anuncioId);
        return [item.anuncioId, ad] as const;
      }),
    ).then((entries) => {
      if (!active) return;
      const next: Record<string, MarketplaceAd | null> = {};
      for (const [adId, ad] of entries) {
        next[adId] = ad;
      }
      setLiveAds(next);
    });

    return () => {
      active = false;
    };
  }, [userId, itens]);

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

  const unavailableIds = new Set(
    itens
      .filter((item) => {
        if (!(item.anuncioId in liveAds)) return false;
        const ad = liveAds[item.anuncioId];
        return ad === null || ad.status !== "ATIVO";
      })
      .map((item) => item.anuncioId),
  );

  const hasUnavailableItems = unavailableIds.size > 0;
  const hasPendingSafraLogDestination = itens.some(
    (item) =>
      item.frete.modalidade === "SAFRALOG" && !item.frete.quote,
  );

  const subtotalLotes = itens.reduce(
    (acc, item) => acc + item.snapshot.precoTotal,
    0,
  );
  const totalFretes = itens.reduce(
    (acc, item) => acc + item.frete.valorTotalFrete,
    0,
  );
  const totalGeral = subtotalLotes + totalFretes;

  function handleAplicarDestinoGlobal() {
    if (!bulkUf || !bulkCidade.trim()) return;
    const atualizados = aplicarDestinoATodosItens(
      userId,
      bulkCidade,
      bulkUf,
      (adId) => liveAds[adId] ?? null,
    );
    setItens(atualizados);
    setFeedbackMsg(
      `Destino ${bulkCidade.trim()} - ${bulkUf} aplicado e fretes SafraLog recalculados.`,
    );
  }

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

        {itens.length === 0 ? (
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
        ) : (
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

                {perfilCidade && perfilUf && (
                  <div className="cart-bulk-destination__shortcut">
                    <button
                      type="button"
                      className="market-location-shortcut__btn"
                      onClick={() => {
                        setBulkUf(perfilUf);
                        setBulkCidade(perfilCidade);
                      }}
                    >
                      <Icon name="location" />
                      <span>
                        Usar cidade do meu perfil ({perfilCidade} - {perfilUf})
                      </span>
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
                    disabled={!bulkUf || !bulkCidade.trim()}
                    onClick={handleAplicarDestinoGlobal}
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
                  const isUnavailable = unavailableIds.has(item.anuncioId);
                  const liveAd = liveAds[item.anuncioId] ?? null;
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
                              Este anúncio não está mais ativo (
                              {liveAd ? liveAd.status : "removido"}). Remova-o
                              para prosseguir com a compra.
                            </p>
                          </div>
                        </div>
                      )}

                      <div className="cart-item-card__top">
                        <Link
                          to={routes.adDetail(item.anuncioId)}
                          className="cart-item-card__thumb"
                        >
                          {item.snapshot.fotoCapa ? (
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
                            onClick={() => {
                              const next = removerDoCarrinho(
                                userId,
                                item.anuncioId,
                              );
                              setItens(next);
                            }}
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
                                item.frete.modalidade === "SAFRALOG"
                                  ? "cart-freight-tab--active"
                                  : ""
                              }`}
                              onClick={() => {
                                const next = atualizarFreteItemCarrinho(
                                  userId,
                                  item.anuncioId,
                                  liveAd,
                                  "SAFRALOG",
                                  item.frete.destinoCidade || perfilCidade,
                                  item.frete.destinoUf || perfilUf,
                                );
                                setItens(next);
                              }}
                            >
                              🚚 SafraLog
                            </button>
                            <button
                              type="button"
                              className={`cart-freight-tab ${
                                item.frete.modalidade === "FOB"
                                  ? "cart-freight-tab--active"
                                  : ""
                              }`}
                              onClick={() => {
                                const next = atualizarFreteItemCarrinho(
                                  userId,
                                  item.anuncioId,
                                  liveAd,
                                  "FOB",
                                  item.frete.destinoCidade,
                                  item.frete.destinoUf,
                                );
                                setItens(next);
                              }}
                            >
                              🏭 Retirada Própria (FOB — R$ 0,00)
                            </button>
                          </div>
                        </div>

                        {item.frete.modalidade === "SAFRALOG" ? (
                          <div className="cart-item-freight__safra">
                            <div className="cart-item-freight__inputs">
                              <select
                                aria-label={`UF de destino para ${item.snapshot.titulo}`}
                                className="market-location-select"
                                value={item.frete.destinoUf}
                                onChange={(e) => {
                                  const next = atualizarFreteItemCarrinho(
                                    userId,
                                    item.anuncioId,
                                    liveAd,
                                    "SAFRALOG",
                                    "",
                                    e.target.value,
                                  );
                                  setItens(next);
                                }}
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
                                value={item.frete.destinoCidade}
                                disabled={!item.frete.destinoUf}
                                onChange={(e) => {
                                  const next = atualizarFreteItemCarrinho(
                                    userId,
                                    item.anuncioId,
                                    liveAd,
                                    "SAFRALOG",
                                    e.target.value,
                                    item.frete.destinoUf,
                                  );
                                  setItens(next);
                                }}
                              />
                              <datalist id={datalistId}>
                                {obterTodosMunicipiosPorUf(
                                  item.frete.destinoUf,
                                ).map((cidade) => (
                                  <option key={cidade} value={cidade} />
                                ))}
                              </datalist>
                            </div>

                            {item.frete.quote ? (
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

              {!hasUnavailableItems && hasPendingSafraLogDestination && (
                <p className="cart-summary__hint">
                  Defina o município de destino nos lotes com SafraLog (ou alterne
                  para FOB) antes de finalizar.
                </p>
              )}

              {checkoutError && (
                <p className="cart-summary__warning" role="alert">
                  {checkoutError}
                </p>
              )}

              {!isConfirmOpen ? (
                <button
                  type="button"
                  className="button button--primary button--large button--full"
                  disabled={hasUnavailableItems || hasPendingSafraLogDestination}
                  onClick={() => {
                    setCheckoutError(null);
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
                      onClick={() => {
                        const res = finalizarCompraCarrinho({
                          compradorId: userId,
                          compradorNome: session.conta.nome,
                          itens,
                          resolverAnuncio: (id) => liveAds[id] ?? null,
                        });
                        if (!res.ok) {
                          setCheckoutError(
                            res.erro || "Não foi possível gerar os pedidos.",
                          );
                          setIsConfirmOpen(false);
                          return;
                        }
                        const qtd = res.pedidos?.length ?? itens.length;
                        navigate(routes.orders, {
                          state: {
                            toastMessage: `${qtd} ${
                              qtd === 1 ? "pedido gerado" : "pedidos gerados"
                            } com sucesso! Reserva garantida por 30 minutos.`,
                          },
                        });
                      }}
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

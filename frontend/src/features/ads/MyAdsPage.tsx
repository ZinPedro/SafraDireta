import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/authContext";
import { routes } from "../../data/site";
import type { OpenDevelopmentDialog } from "../../data/site";
import { AccessRestricted } from "../../components/AccessRestricted";
import { Icon } from "../../components/Icon";
import { SellerBlockedView } from "../admin/SellerBlockedView";
import { obterStatusGovernancaProdutor } from "../admin/adminStorage";
import {
  alternarStatusAnuncio,
  contarSolicitacoesPendentesAnuncio,
  encerrarAnuncio,
  listarMeusAnuncios,
} from "./adsStorage";
import {
  GRAIN_PACKAGING_LABELS,
  obterFotoCapa,
  obterTagsAnuncio,
} from "./ads.types";
import type { EncerramentoAnuncioPayload, MarketplaceAd } from "./ads.types";
import { CloseAdModal } from "./CloseAdModal";
import type { Order } from "../orders/orders.types";
import {
  marcarPedidoEmTransporte,
  obterPedidoPorAnuncioId,
} from "../orders/ordersStorage";
import { garantirChatParaPedido } from "../chat/chatStorage";
import { apiListarConversas } from "../chat/chatApi";
import { ReviewModal } from "../reviews/ReviewModal";
import {
  criarAvaliacao,
  obterAvaliacaoDoUsuarioNoPedido,
} from "../reviews/reviewsStorage";
import "./ads.css";

interface MyAdsPageProps {
  onOpenDialog?: OpenDevelopmentDialog;
}

export function MyAdsPage({ onOpenDialog }: MyAdsPageProps) {
  const { session } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [anuncios, setAnuncios] = useState<MarketplaceAd[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [filtroStatus, setFiltroStatus] = useState<"TODOS" | "ATIVO" | "PAUSADO" | "ENCERRADO">("TODOS");
  const [adToPause, setAdToPause] = useState<MarketplaceAd | null>(null);
  const [adToClose, setAdToClose] = useState<MarketplaceAd | null>(null);
  const [isTogglingStatus, setIsTogglingStatus] = useState(false);
  const [, setOrdersTick] = useState(0);
  const [reviewOrder, setReviewOrder] = useState<Order | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(() => {
    const state = location.state as { toastMessage?: string } | null;
    return state?.toastMessage || null;
  });

  useEffect(() => {
    const onOrdersOrReviewsUpdated = () => setOrdersTick((t) => t + 1);
    window.addEventListener("safra:orders-updated", onOrdersOrReviewsUpdated);
    window.addEventListener("safra:reviews-updated", onOrdersOrReviewsUpdated);
    return () => {
      window.removeEventListener("safra:orders-updated", onOrdersOrReviewsUpdated);
      window.removeEventListener("safra:reviews-updated", onOrdersOrReviewsUpdated);
    };
  }, []);

  const govStatus = session ? obterStatusGovernancaProdutor(session.conta.id) : null;
  const isBlockedSeller =
    session?.vendedorEstado === "SUSPENSO" ||
    session?.vendedorEstado === "BANIDO" ||
    govStatus?.estado === "SUSPENSO" ||
    govStatus?.estado === "BANIDO";

  useEffect(() => {
    if (!session || session.vendedorEstado !== "HABILITADO" || isBlockedSeller) return;

    let isMounted = true;
    listarMeusAnuncios(session.conta.id)
      .then((resultado) => {
        if (isMounted) setAnuncios(resultado);
      })
      .finally(() => {
        if (isMounted) setIsLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [session, isBlockedSeller]);

  // Efeito para fechar o modal com tecla ESC
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && adToPause) {
        setAdToPause(null);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [adToPause]);

  // Auto-dismiss do toast após 5 segundos
  useEffect(() => {
    if (!toastMessage) return;
    const timer = setTimeout(() => {
      setToastMessage(null);
    }, 5000);
    return () => clearTimeout(timer);
  }, [toastMessage]);

  async function handleConfirmarPausa() {
    if (!adToPause || !session) return;
    try {
      setIsTogglingStatus(true);
      const atualizado = await alternarStatusAnuncio(adToPause.id, "PAUSADO", session);
      setAnuncios((prev) => prev.map((a) => (a.id === atualizado.id ? atualizado : a)));
      setAdToPause(null);
      setToastMessage("Anúncio pausado com sucesso! O lote não está mais visível no Mercado.");
    } catch (err) {
      console.error("Erro ao pausar anúncio:", err);
      alert("Não foi possível pausar o anúncio. Tente novamente.");
    } finally {
      setIsTogglingStatus(false);
    }
  }

  async function handleReativarAnuncio(id: string) {
    if (!session) return;
    try {
      setIsTogglingStatus(true);
      const atualizado = await alternarStatusAnuncio(id, "ATIVO", session);
      setAnuncios((prev) => prev.map((a) => (a.id === atualizado.id ? atualizado : a)));
      setToastMessage("Anúncio reativado com sucesso! O lote já está visível novamente no Mercado.");
    } catch (err) {
      console.error("Erro ao reativar anúncio:", err);
      alert("Não foi possível reativar o anúncio. Tente novamente.");
    } finally {
      setIsTogglingStatus(false);
    }
  }

  async function handleConfirmarEncerramento(payload: EncerramentoAnuncioPayload) {
    if (!adToClose || !session) return;
    try {
      setIsTogglingStatus(true);
      const atualizado = await encerrarAnuncio(adToClose.id, payload, session);
      setAnuncios((prev) => prev.map((a) => (a.id === atualizado.id ? atualizado : a)));
      setAdToClose(null);
      setToastMessage(
        payload.tipo === "VENDIDO"
          ? "Lote encerrado com sucesso! Marcado como Comercializado / Vendido."
          : "Lote encerrado com sucesso! Marcado como Cancelado / Retirado."
      );
    } catch (err) {
      console.error("Erro ao encerrar anúncio:", err);
      alert(
        err instanceof Error
          ? err.message
          : "Não foi possível encerrar o anúncio. Tente novamente."
      );
    } finally {
      setIsTogglingStatus(false);
    }
  }

  if (session && isBlockedSeller) {
    const estadoBloqueio =
      session.vendedorEstado === "BANIDO" || govStatus?.estado === "BANIDO"
        ? "BANIDO"
        : "SUSPENSO";
    return (
      <SellerBlockedView
        produtorId={session.conta.id}
        estadoSessao={estadoBloqueio}
        nomeProdutor={session.conta.nome}
      />
    );
  }

  if (!session || session.vendedorEstado !== "HABILITADO") {
    return (
      <AccessRestricted
        title="Área restrita para produtores habilitados"
        description="Acesse o painel dos seus lotes de animais, grãos ou café completando o cadastro de vendedor na sua conta."
        onOpenLogin={() => onOpenDialog?.("login")}
        onOpenRegister={() => onOpenDialog?.("registration")}
      />
    );
  }

  const total = anuncios.length;
  const totalAtivos = anuncios.filter((a) => a.status === "ATIVO").length;
  const totalPausados = anuncios.filter(
    (a) =>
      a.status === "PAUSADO" ||
      a.status === "PAUSADO_MODERACAO" ||
      a.status === "EM_REVISAO" ||
      a.status === "BLOQUEADO_MODERACAO"
  ).length;
  const totalEncerrados = anuncios.filter(
    (a) => a.status === "VENDIDO" || a.status === "CANCELADO"
  ).length;

  const anunciosFiltrados = anuncios.filter((anuncio) => {
    if (filtroStatus === "ATIVO") return anuncio.status === "ATIVO";
    if (filtroStatus === "PAUSADO") {
      return (
        anuncio.status === "PAUSADO" ||
        anuncio.status === "PAUSADO_MODERACAO" ||
        anuncio.status === "EM_REVISAO" ||
        anuncio.status === "BLOQUEADO_MODERACAO"
      );
    }
    if (filtroStatus === "ENCERRADO") {
      return anuncio.status === "VENDIDO" || anuncio.status === "CANCELADO";
    }
    return true;
  });

  return (
    <div className="my-ads-page">
      <div className="container">
        {/* Cabeçalho do Painel */}
        <div className="my-ads-header">
          <div>
            <p className="eyebrow">Área do Produtor</p>
            <h1 className="my-ads-title">Meus Anúncios</h1>
            <p className="my-ads-subtitle">
              Acompanhe seus lotes de gado, grãos e café anunciados no mercado.
            </p>
          </div>
          <div className="my-ads-header__actions">
            <Link to={routes.createAd} className="button button--primary">
              + Novo Anúncio
            </Link>
          </div>
        </div>

        {/* Feedback Toast */}
        {toastMessage && (
          <div className="ad-alert ad-alert--success ad-alert--toast" role="status">
            <Icon name="leaf" />
            <span>{toastMessage}</span>
            <button
              type="button"
              className="ad-alert__close"
              onClick={() => setToastMessage(null)}
              aria-label="Fechar notificação"
            >
              <Icon name="close" />
            </button>
          </div>
        )}

        {/* Barra de Abas de Status (US-015) */}
        {!isLoading && total > 0 && (
          <div className="my-ads-tabs" role="tablist" aria-label="Filtrar por status do lote">
            <button
              type="button"
              role="tab"
              aria-selected={filtroStatus === "TODOS"}
              className={`my-ad-tab ${filtroStatus === "TODOS" ? "my-ad-tab--active" : ""}`}
              onClick={() => setFiltroStatus("TODOS")}
            >
              Todos <span className="my-ad-tab__badge">{total}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filtroStatus === "ATIVO"}
              className={`my-ad-tab ${filtroStatus === "ATIVO" ? "my-ad-tab--active" : ""}`}
              onClick={() => setFiltroStatus("ATIVO")}
            >
              Ativos <span className="my-ad-tab__badge">{totalAtivos}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filtroStatus === "PAUSADO"}
              className={`my-ad-tab ${filtroStatus === "PAUSADO" ? "my-ad-tab--active" : ""}`}
              onClick={() => setFiltroStatus("PAUSADO")}
            >
              Pausados <span className="my-ad-tab__badge">{totalPausados}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filtroStatus === "ENCERRADO"}
              className={`my-ad-tab ${filtroStatus === "ENCERRADO" ? "my-ad-tab--active" : ""}`}
              onClick={() => setFiltroStatus("ENCERRADO")}
            >
              Encerrados <span className="my-ad-tab__badge">{totalEncerrados}</span>
            </button>
          </div>
        )}

        {/* Listagem ou Empty State */}
        {isLoading ? (
          <div className="ad-loading-box" aria-live="polite">
            <Icon name="clock" className="ad-loading-spinner" />
            <p>Carregando seus anúncios...</p>
          </div>
        ) : total === 0 ? (
          <div className="my-ads-empty">
            <div className="my-ads-empty__icon-wrapper" aria-hidden="true">
              <Icon name="box" className="my-ads-empty__icon" />
            </div>
            <h2>Você ainda não possui anúncios publicados</h2>
            <p>
              Publique seu primeiro lote de boi gordo, grãos ou café e conecte sua produção a compradores, cooperativas e indústrias em todo o Brasil.
            </p>
            <Link to={routes.createAd} className="button button--primary button--large">
              + Criar Primeiro Anúncio
            </Link>
          </div>
        ) : filtroStatus === "ENCERRADO" && totalEncerrados === 0 ? (
          <div className="my-ads-empty my-ads-empty--tab">
            <div className="my-ads-empty__icon-wrapper my-ads-empty__icon-wrapper--archive" aria-hidden="true">
              <Icon name="box" className="my-ads-empty__icon" />
            </div>
            <h2>Nenhum anúncio encerrado</h2>
            <p>
              Seus lotes vendidos ou cancelados ficarão arquivados aqui para consulta histórica e reutilização de dados.
            </p>
          </div>
        ) : filtroStatus === "PAUSADO" && totalPausados === 0 ? (
          <div className="my-ads-empty my-ads-empty--tab">
            <div className="my-ads-empty__icon-wrapper my-ads-empty__icon-wrapper--leaf" aria-hidden="true">
              <Icon name="leaf" className="my-ads-empty__icon" />
            </div>
            <h2>Nenhum anúncio pausado</h2>
            <p>
              Todos os seus lotes cadastrados estão ativos e visíveis para compradores no Mercado.
            </p>
          </div>
        ) : filtroStatus === "ATIVO" && totalAtivos === 0 ? (
          <div className="my-ads-empty my-ads-empty--tab">
            <div className="my-ads-empty__icon-wrapper my-ads-empty__icon-wrapper--pause" aria-hidden="true">
              <Icon name="pause" className="my-ads-empty__icon" />
            </div>
            <h2>Nenhum anúncio ativo</h2>
            <p>
              Todos os seus lotes cadastrados estão pausados no momento. Você pode reativá-los na aba Pausados.
            </p>
          </div>
        ) : (
          <div className="my-ads-grid">
            {anunciosFiltrados.map((anuncio) => {
              const [tag1, tag2] = obterTagsAnuncio(anuncio);
              const isSold = anuncio.status === "VENDIDO";
              const isCanceled = anuncio.status === "CANCELADO";
              const isClosed = isSold || isCanceled;
              const isPausedVoluntary = anuncio.status === "PAUSADO";
              const isPausedModeration = anuncio.status === "PAUSADO_MODERACAO";
              const isInReview = anuncio.status === "EM_REVISAO";
              const isBlockedModeration = anuncio.status === "BLOQUEADO_MODERACAO";
              const isInactive = anuncio.status !== "ATIVO";
              const pedidosPendentes = isClosed ? 0 : contarSolicitacoesPendentesAnuncio(anuncio.id);

              return (
                <article
                  key={anuncio.id}
                  className={`my-ad-card ${isClosed ? "my-ad-card--closed" : isInactive ? "my-ad-card--paused" : ""}`}
                  onClick={() => navigate(`/anuncios/${anuncio.id}`)}
                  tabIndex={0}
                  role="button"
                  aria-label={`Ver detalhes do anúncio ${anuncio.titulo}`}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      navigate(`/anuncios/${anuncio.id}`);
                    }
                  }}
                >
                  <div className="my-ad-card__thumb">
                    <img src={obterFotoCapa(anuncio)} alt={anuncio.titulo} loading="lazy" />

                    <div className="market-card__tags">
                      <span className="market-card__tag market-card__tag--primary" title={tag1}>
                        {tag1}
                      </span>
                      <span className="market-card__tag market-card__tag--secondary" title={tag2}>
                        {tag2}
                      </span>
                    </div>

                    {/* Selo de Vídeo (Topo Direito) */}
                    {anuncio.video?.url && (
                      <span className="market-card__video-badge" title="Contém vídeo demonstrativo">
                        <Icon name="play" /> Vídeo
                      </span>
                    )}

                    {/* Status do Anúncio (Canto Inferior Direito) */}
                    {isSold ? (
                      <span className="my-ad-card__status-badge my-ad-card__status-badge--sold">
                        <Icon name="check" /> Vendido
                      </span>
                    ) : isCanceled ? (
                      <span className="my-ad-card__status-badge my-ad-card__status-badge--canceled">
                        <Icon name="close" /> Cancelado
                      </span>
                    ) : isPausedModeration ? (
                      <span className="my-ad-card__status-badge my-ad-card__status-badge--moderation">
                        <Icon name="pause" /> Pausado pela Moderação
                      </span>
                    ) : isInReview ? (
                      <span className="my-ad-card__status-badge my-ad-card__status-badge--review">
                        <Icon name="clock" /> Em Revisão
                      </span>
                    ) : isBlockedModeration ? (
                      <span className="my-ad-card__status-badge my-ad-card__status-badge--blocked">
                        <Icon name="ban" /> Bloqueado
                      </span>
                    ) : isPausedVoluntary ? (
                      <span className="my-ad-card__status-badge my-ad-card__status-badge--paused">
                        <Icon name="pause" /> Pausado
                      </span>
                    ) : (
                      <span className="my-ad-card__status-badge my-ad-card__status-badge--active">
                        <span className="status-dot"></span> Ativo
                      </span>
                    )}
                  </div>
                  <div className="my-ad-card__content">
                    {pedidosPendentes > 0 && (
                      <div
                        className="my-ad-card__doc-request-badge"
                        title="Solicitações de documentos aguardando sua autorização"
                      >
                        <Icon name="file" /> {pedidosPendentes}{" "}
                        {pedidosPendentes === 1
                          ? "pedido de documento"
                          : "pedidos de documentos"}
                      </div>
                    )}
                    <h3 className="my-ad-card__title">{anuncio.titulo}</h3>

                    {/* Banner de Encerramento (US-016) */}
                    {isClosed && (
                      <div className="my-ad-card__closed-meta" onClick={(e) => e.stopPropagation()}>
                        <div className="my-ad-card__closed-meta-row">
                          <Icon name="box" />
                          <span>
                            <strong>{isSold ? "Comercializado / Vendido" : "Cancelado / Retirado"}</strong>
                            {anuncio.encerradoEm ? ` em ${new Date(anuncio.encerradoEm).toLocaleDateString("pt-BR")}` : ""}
                            {anuncio.motivoEncerramento ? ` · ${anuncio.motivoEncerramento}` : ""}
                          </span>
                        </div>
                        {anuncio.observacoesEncerramento && (
                          <p className="my-ad-card__closed-notes">
                            &ldquo;{anuncio.observacoesEncerramento}&rdquo;
                          </p>
                        )}
                      </div>
                    )}

                    {/* Banner Contextual de Moderação / Revisão */}
                    {isPausedModeration && (
                      <div
                        className="admin-ad-row__reason"
                        style={{ marginBottom: "0.75rem" }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <strong>⏸ Pausado pela Moderação:</strong>{" "}
                        {anuncio.motivoModeracao ||
                          "Ajuste as informações técnicas do lote para solicitar nova liberação."}
                      </div>
                    )}

                    {isInReview && (
                      <div
                        className="admin-ad-row__reason"
                        style={{
                          marginBottom: "0.75rem",
                          background: "#eff6ff",
                          borderLeftColor: "#2563eb",
                          color: "#1e40af",
                        }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <strong>⏳ Em Revisão pela Governança:</strong> Suas correções foram salvas e
                        aguardam liberação administrativa para retornar ao Mercado.
                      </div>
                    )}

                    {isBlockedModeration && (
                      <div
                        className="admin-ad-row__reason"
                        style={{
                          marginBottom: "0.75rem",
                          background: "#fef2f2",
                          borderLeftColor: "#dc2626",
                          color: "#991b1b",
                        }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <strong>🚫 Lote Bloqueado pela Moderação:</strong>{" "}
                        {anuncio.motivoModeracao || "Anúncio retido por violação das diretrizes."}
                      </div>
                    )}

                    {/* Resumo do Pedido Vinculado (US-040 / US-042) */}
                    {(() => {
                      const pedido = obterPedidoPorAnuncioId(anuncio.id);
                      if (
                        !pedido ||
                        (pedido.status !== "AGUARDANDO_PAGAMENTO" &&
                          pedido.status !== "PAGO" &&
                          pedido.status !== "EM_TRANSPORTE" &&
                          pedido.status !== "CONCLUIDO")
                      ) {
                        return null;
                      }
                      const statusLabel =
                        pedido.status === "CONCLUIDO"
                          ? "Concluído (Recebido)"
                          : pedido.status === "EM_TRANSPORTE"
                          ? "Em Transporte"
                          : pedido.status === "PAGO"
                          ? "Pago"
                          : "Aguardando Pagamento (30 min)";

                      return (
                        <div
                          className="my-ad-card__order-box"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="my-ad-card__order-header">
                            <strong>Pedido {pedido.codigo}</strong>
                            <span
                              className={`my-ad-card__order-status ${
                                pedido.status === "PAGO" ||
                                pedido.status === "EM_TRANSPORTE" ||
                                pedido.status === "CONCLUIDO"
                                  ? "my-ad-card__order-status--paid"
                                  : ""
                              }`}
                            >
                              {statusLabel}
                            </span>
                          </div>
                          <p className="my-ad-card__order-meta">
                            Comprador: <strong>{pedido.compradorNome}</strong> ·
                            Frete:{" "}
                            {pedido.frete.modalidade === "SAFRALOG"
                              ? `SafraLog (${pedido.frete.destinoCidade}/${pedido.frete.destinoUf})`
                              : "FOB (Retirada)"}{" "}
                            · Total:{" "}
                            <strong>
                              {pedido.valorTotal.toLocaleString("pt-BR", {
                                style: "currency",
                                currency: "BRL",
                              })}
                            </strong>
                          </p>
                          <div className="my-ad-card__order-actions">
                            <button
                              type="button"
                              className="my-ad-card__order-chat-link"
                              onClick={async () => {
                                const token = session?.token;
                                if (token && !token.startsWith("admin-")) {
                                  try {
                                    const resp = await apiListarConversas(token, 1, 50);
                                    const existente = resp.itens.find(
                                      (c) =>
                                        c.anuncio.id === anuncio.id &&
                                        (c.comprador.id === pedido.compradorId ||
                                          c.comprador.nome.trim().toLowerCase() ===
                                            pedido.compradorNome.trim().toLowerCase())
                                    );
                                    if (existente) {
                                      navigate(`/negociacoes/${existente.id}`);
                                      return;
                                    }
                                  } catch {
                                    /* fallback para busca/criação local abaixo */
                                  }
                                }
                                const chat = garantirChatParaPedido({
                                  anuncio,
                                  compradorId: pedido.compradorId,
                                  compradorNome: pedido.compradorNome,
                                });
                                navigate(`/negociacoes/${chat.id}`);
                              }}
                            >
                              <Icon name="chat" /> Abrir chat com o comprador
                            </button>
                            {pedido.status === "PAGO" && session?.conta?.id && (
                              <button
                                type="button"
                                className="button button--outline button--small"
                                onClick={() => {
                                  const res = marcarPedidoEmTransporte(
                                    pedido.id,
                                    session.conta.id,
                                  );
                                  if (res.ok) {
                                    setToastMessage(
                                      `Pedido ${pedido.codigo} marcado como Em Transporte! O comprador foi notificado.`,
                                    );
                                  }
                                }}
                              >
                                Marcar como Em Transporte
                              </button>
                            )}
                            {pedido.status === "CONCLUIDO" &&
                              session?.conta?.id &&
                              (() => {
                                const minhaAvaliacao =
                                  obterAvaliacaoDoUsuarioNoPedido(
                                    pedido.id,
                                    session.conta.id,
                                  );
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
                                    ★ Avaliar Comprador
                                  </button>
                                );
                              })()}
                          </div>
                        </div>
                      );
                    })()}

                    {anuncio.categoria === "GRAOS" ? (
                      <div className="my-ad-card__metrics">
                        <div>
                          <span className="my-ad-card__metric-label">Volume</span>
                          <strong>
                            {anuncio.quantidadeSacas.toLocaleString("pt-BR")} sc ({anuncio.pesoTotalToneladas} ton)
                          </strong>
                        </div>
                        <div>
                          <span className="my-ad-card__metric-label">Safra / Embalagem</span>
                          <strong>
                            {anuncio.safra} · {GRAIN_PACKAGING_LABELS[anuncio.embalagem]}
                          </strong>
                        </div>
                      </div>
                    ) : (
                      <div className="my-ad-card__metrics">
                        <div>
                          <span className="my-ad-card__metric-label">Quantidade</span>
                          <strong>{anuncio.quantidadeCabecas} cabeças</strong>
                        </div>
                        <div>
                          <span className="my-ad-card__metric-label">Média / Cabeça</span>
                          <strong>
                            {anuncio.pesoMedioArroba} @ ({anuncio.pesoMedioKg} kg)
                          </strong>
                        </div>
                      </div>
                    )}

                    <div
                      className="my-ad-card__location"
                      title={`${anuncio.cidade} - ${anuncio.uf}${anuncio.regiaoAproximada ? ` (${anuncio.regiaoAproximada})` : ""}`}
                    >
                      <Icon name="location" />
                      <span>
                        {anuncio.cidade}, {anuncio.uf}
                      </span>
                    </div>

                    <div className="my-ad-card__price">
                      <span className="my-ad-card__price-label">Preço Total do Lote</span>
                      <strong>
                        {anuncio.precoTotal.toLocaleString("pt-BR", {
                          style: "currency",
                          currency: "BRL",
                        })}
                      </strong>
                      <span className="my-ad-card__price-sub">
                        {anuncio.categoria === "GRAOS"
                          ? `(${anuncio.precoPorSaca.toLocaleString("pt-BR", {
                              style: "currency",
                              currency: "BRL",
                            })} / saca)`
                          : `(${anuncio.precoPorCabeca.toLocaleString("pt-BR", {
                              style: "currency",
                              currency: "BRL",
                            })} / cab.)`}
                      </span>
                    </div>

                    <div className="my-ad-card__footer">
                      <button
                        type="button"
                        className="button button--outline button--small my-ad-card__btn-edit"
                        disabled={isBlockedModeration || isClosed}
                        title={
                          isClosed
                            ? "Lotes encerrados não aceitam edição de valores"
                            : isBlockedModeration
                            ? "Anúncio bloqueado pela moderação"
                            : "Editar informações deste anúncio"
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!isClosed && !isBlockedModeration) {
                            navigate(`/anuncios/${anuncio.id}/editar`);
                          }
                        }}
                      >
                        <Icon name="edit" /> Editar
                      </button>

                      {/* Ação de Duplicar como Modelo (US-017) */}
                      <button
                        type="button"
                        className="button button--ghost button--small my-ad-card__btn-clone"
                        disabled={isBlockedModeration}
                        title={
                          isBlockedModeration
                            ? "Anúncios bloqueados pela moderação não podem ser utilizados como modelo"
                            : isClosed
                            ? "Usar este lote encerrado como modelo para novo lote"
                            : "Duplicar dados deste anúncio como modelo para novo lote"
                        }
                        onClick={(e) => {
                          e.stopPropagation();
                          navigate(`/anunciar?copiarDe=${anuncio.id}`);
                        }}
                      >
                        <Icon name="copy" /> Duplicar
                      </button>

                      {/* Ação de Encerrar Lote (US-016) - visível em Ativo ou Pausado */}
                      {!isClosed && !isBlockedModeration && (
                        <button
                          type="button"
                          className="button button--outline button--small my-ad-card__btn-close-ad"
                          title="Encerrar disponibilidade deste lote (comercializado ou cancelado)"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAdToClose(anuncio);
                          }}
                        >
                          <Icon name="box" /> Encerrar
                        </button>
                      )}

                      {/* Ação de Pausar / Reativar (US-015 + Governança) */}
                      {!isClosed && (
                        isPausedModeration || isInReview || isBlockedModeration ? (
                          <button
                            type="button"
                            className="button button--primary button--small my-ad-card__btn-resume"
                            onClick={(e) => e.stopPropagation()}
                            disabled
                            title="Anúncios sob moderação não podem ser reativados diretamente pelo vendedor. Edite o lote para enviar para revisão."
                          >
                            <Icon name="play" /> Reativar
                          </button>
                        ) : isPausedVoluntary ? (
                          <button
                            type="button"
                            className="button button--primary button--small my-ad-card__btn-resume"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleReativarAnuncio(anuncio.id);
                            }}
                            disabled={isTogglingStatus}
                            title="Reativar exibição do lote no Mercado"
                          >
                            <Icon name="play" /> Reativar
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="button button--outline button--small my-ad-card__btn-pause"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAdToPause(anuncio);
                            }}
                            disabled={isTogglingStatus}
                            title="Pausar exibição do lote no Mercado"
                          >
                            <Icon name="pause" /> Pausar
                          </button>
                        )
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Modal de Encerramento de Lote (US-016) */}
      {adToClose && (
        <CloseAdModal
          isOpen={Boolean(adToClose)}
          onClose={() => setAdToClose(null)}
          anuncio={adToClose}
          onConfirm={handleConfirmarEncerramento}
        />
      )}

      {/* Modal de Confirmação de Pausa (US-015) */}
      {adToPause && (
        <div
          className="ad-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pause-modal-title"
          onClick={() => !isTogglingStatus && setAdToPause(null)}
        >
          <div
            className="ad-modal-card ad-modal-card--pause"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="ad-modal-icon-wrapper ad-modal-icon-wrapper--amber" aria-hidden="true">
              <Icon name="pause" />
            </div>
            <p className="eyebrow">Gestão de Disponibilidade</p>
            <h2 id="pause-modal-title" className="ad-modal-title">
              Pausar Anúncio do Lote?
            </h2>
            <p className="ad-modal-description">
              Ao pausar este anúncio, o lote deixará de ser exibido imediatamente no Mercado e na vitrine da sua fazenda. Você poderá reativá-lo a qualquer momento sem perder os dados cadastrados.
            </p>

            <div className="ad-modal-target-box">
              <span className="ad-modal-target-label">Lote selecionado:</span>
              <strong className="ad-modal-target-name">{adToPause.titulo}</strong>
            </div>

            <div className="ad-modal-actions">
              <button
                type="button"
                className="button button--outline"
                onClick={() => setAdToPause(null)}
                disabled={isTogglingStatus}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="button button--warning"
                onClick={handleConfirmarPausa}
                disabled={isTogglingStatus}
              >
                {isTogglingStatus ? "Pausando..." : "Confirmar Pausa"}
              </button>
            </div>
          </div>
        </div>
      )}

      {reviewOrder && session?.conta?.id && (
        <ReviewModal
          titulo={`Avaliar Comprador · ${reviewOrder.codigo}`}
          subtitulo={`Lote: ${reviewOrder.loteSnapshot.titulo}`}
          nomeAvaliado={reviewOrder.compradorNome}
          onClose={() => setReviewOrder(null)}
          onSubmit={(nota, comentario) => {
            const res = criarAvaliacao({
              pedidoId: reviewOrder.id,
              autorId: session.conta.id,
              autorNome: session.conta.nome,
              nota,
              comentario,
            });
            if (!res.ok) {
              setToastMessage(res.erro || "Não foi possível enviar sua avaliação.");
              setReviewOrder(null);
              return;
            }
            setReviewOrder(null);
            setOrdersTick((t) => t + 1);
            setToastMessage(
              `Avaliação (★ ${nota},0) enviada para ${reviewOrder.compradorNome}!`,
            );
          }}
        />
      )}
    </div>
  );
}

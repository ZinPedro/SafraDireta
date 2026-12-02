import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { navigationCategories, routes } from "../data/site";
import type { OpenDevelopmentDialog } from "../data/site";
import { useAuth } from "../context/authContext";
import { Icon } from "./Icon";
import { UserMenu } from "./UserMenu";
import { CHATS_STORAGE_KEY, obterTotalNaoLidas } from "../features/chat/chatStorage";
import { apiObterTotalNaoLidasChat } from "../features/chat/chatApi";
import { NotificationsPopover } from "../features/notifications/NotificationsPopover";
import {
  CART_STORAGE_KEY,
  obterQuantidadeCarrinho,
} from "../features/cart/cartStorage";

function getCategoryPath(category: string): string {
  switch (category) {
    case "Boi gordo":
      return `${routes.market}?categoria=ANIMAL`;
    case "Café":
      return `${routes.market}?categoria=GRAOS&cultura=CAFE`;
    case "Soja":
      return `${routes.market}?categoria=GRAOS&cultura=SOJA`;
    case "Milho":
      return `${routes.market}?categoria=GRAOS&cultura=MILHO`;
    default:
      return routes.market;
  }
}

export function Header({
  onOpenDialog,
}: {
  onOpenDialog: OpenDevelopmentDialog;
}) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const categoryButtonRef = useRef<HTMLButtonElement>(null);
  const mobileButtonRef = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  const { session } = useAuth();

  const [unreadChatCount, setUnreadChatCount] = useState(() =>
    session?.conta?.id ? obterTotalNaoLidas(session.conta.id) : 0
  );
  const [cartCount, setCartCount] = useState(() =>
    session?.conta?.id ? obterQuantidadeCarrinho(session.conta.id) : 0
  );
  const [prevUserId, setPrevUserId] = useState(session?.conta?.id);
  if (session?.conta?.id !== prevUserId) {
    setPrevUserId(session?.conta?.id);
    setUnreadChatCount(session?.conta?.id ? obterTotalNaoLidas(session.conta.id) : 0);
    setCartCount(session?.conta?.id ? obterQuantidadeCarrinho(session.conta.id) : 0);
  }

  function closeMenus() {
    setMobileOpen(false);
    setCategoriesOpen(false);
  }

  useEffect(() => {
    function handlePointer(event: PointerEvent) {
      if (!headerRef.current?.contains(event.target as Node)) {
        setMobileOpen(false);
        setCategoriesOpen(false);
      }
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (categoriesOpen) {
        setCategoriesOpen(false);
        categoryButtonRef.current?.focus();
      } else if (mobileOpen) {
        setMobileOpen(false);
        mobileButtonRef.current?.focus();
      }
    }
    document.addEventListener("pointerdown", handlePointer);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handlePointer);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [categoriesOpen, mobileOpen]);

  useEffect(() => {
    let mounted = true;
    const token = session?.token;
    const userId = session?.conta?.id;
    const isRealUser = Boolean(token && !token.startsWith("admin-"));

    const syncCount = () => {
      if (!userId) {
        setUnreadChatCount(0);
        return;
      }
      const localCount = obterTotalNaoLidas(userId);
      if (isRealUser && token) {
        apiObterTotalNaoLidasChat(token)
          .then((apiCount) => {
            if (mounted) setUnreadChatCount(apiCount + localCount);
          })
          .catch(() => {
            if (mounted) setUnreadChatCount(localCount);
          });
      } else {
        setUnreadChatCount(localCount);
      }
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === CHATS_STORAGE_KEY) {
        syncCount();
      }
    };

    syncCount();
    const intervalId =
      userId && isRealUser ? window.setInterval(syncCount, 20_000) : undefined;

    window.addEventListener("safra:chat-updated", syncCount);
    window.addEventListener("storage", handleStorage);
    return () => {
      mounted = false;
      if (intervalId !== undefined) window.clearInterval(intervalId);
      window.removeEventListener("safra:chat-updated", syncCount);
      window.removeEventListener("storage", handleStorage);
    };
  }, [session?.conta?.id, session?.token]);

  useEffect(() => {
    const userId = session?.conta?.id;
    const syncCartCount = () => {
      setCartCount(userId ? obterQuantidadeCarrinho(userId) : 0);
    };
    const handleCartStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === CART_STORAGE_KEY) {
        syncCartCount();
      }
    };

    syncCartCount();
    window.addEventListener("safra:cart-updated", syncCartCount);
    window.addEventListener("storage", handleCartStorage);
    return () => {
      window.removeEventListener("safra:cart-updated", syncCartCount);
      window.removeEventListener("storage", handleCartStorage);
    };
  }, [session?.conta?.id]);

  function openDialog(feature: Parameters<OpenDevelopmentDialog>[0]) {
    // Preserve the trigger until the native dialog takes focus.
    onOpenDialog(feature);
  }

  return (
    <header className="site-header" ref={headerRef}>
      <div className="container site-header__inner">
        <Link
          to={routes.home}
          className="brand"
          aria-label="SafraDireta — início"
          onClick={closeMenus}
        >
          <Icon name="leaf" className="brand__icon" />
          SafraDireta
          <span className="brand__label">Mercado</span>
        </Link>
        <button
          type="button"
          className="icon-button site-header__toggle"
          ref={mobileButtonRef}
          aria-label={mobileOpen ? "Fechar navegação" : "Abrir navegação"}
          aria-expanded={mobileOpen}
          aria-controls="primary-navigation"
          onClick={() => {
            setMobileOpen(!mobileOpen);
            setCategoriesOpen(false);
          }}
        >
          <Icon name={mobileOpen ? "close" : "menu"} />
        </button>
        <nav
          id="primary-navigation"
          className={`site-nav ${mobileOpen ? "site-nav--open" : ""}`}
          aria-label="Navegação principal"
        >
          <NavLink to={routes.market} onClick={closeMenus}>
            Mercado
          </NavLink>
          <div className="category-menu">
            <button
              type="button"
              ref={categoryButtonRef}
              className="category-menu__trigger"
              aria-expanded={categoriesOpen}
              aria-controls="category-links"
              onClick={() => setCategoriesOpen(!categoriesOpen)}
            >
              <Icon name="menu" /> Categorias <Icon name="chevron" />
            </button>
            {categoriesOpen && (
              <ul id="category-links" className="category-menu__list">
                {navigationCategories.map((category) => (
                  <li key={category}>
                    <Link to={getCategoryPath(category)} onClick={closeMenus}>
                      {category}
                      <Icon name="arrow" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <NavLink to={routes.producers} onClick={closeMenus}>
            Produtores
          </NavLink>
          <NavLink to={routes.guide} onClick={closeMenus}>
            Como funciona
          </NavLink>
          <div className="site-nav__account">
            {session ? (<UserMenu onNavigate={closeMenus} />) : (<>
            <button
              type="button"
              className="button button--outline-light button--small"
              onClick={() => openDialog("login")}
            >
              Entrar
            </button>
            <button
              type="button"
              className="button button--primary button--small"
              onClick={() => openDialog("registration")}
            >
              Cadastre-se
            </button>
          </>)}
          </div>
          {/* Ícone de Carrinho de Lotes (US-039) */}
          <Link
            to={routes.cart}
            className={`site-header__chat-btn ${location.pathname.startsWith(routes.cart) ? "site-header__chat-btn--active" : ""}`}
            aria-label={
              cartCount > 0
                ? `Carrinho de Lotes (${cartCount} ${cartCount === 1 ? "lote" : "lotes"})`
                : "Carrinho de Lotes"
            }
            title={
              cartCount > 0
                ? `Carrinho de Lotes (${cartCount} ${cartCount === 1 ? "lote" : "lotes"})`
                : "Carrinho de Lotes"
            }
            onClick={closeMenus}
          >
            <Icon name="cart" />
            {cartCount > 0 && (
              <span className="site-header__chat-badge" aria-hidden="true">
                {cartCount > 99 ? "99+" : cartCount}
              </span>
            )}
          </Link>
          {/* Ícone de Negociações e Mensagens (US-028) */}
          <Link
            to={routes.chat}
            className={`site-header__chat-btn ${location.pathname.startsWith(routes.chat) ? "site-header__chat-btn--active" : ""}`}
            aria-label={
              unreadChatCount > 0
                ? `Minhas Negociações e Mensagens (${unreadChatCount} não lidas)`
                : "Minhas Negociações e Mensagens"
            }
            title={
              unreadChatCount > 0
                ? `Minhas Negociações e Mensagens (${unreadChatCount} não lidas)`
                : "Minhas Negociações e Mensagens"
            }
            onClick={closeMenus}
          >
            <Icon name="chat" />
            {unreadChatCount > 0 && (
              <span className="site-header__chat-badge" aria-hidden="true">
                {unreadChatCount > 99 ? "99+" : unreadChatCount}
              </span>
            )}
          </Link>
          {/* Ícone de Notificações e Pendências (US-031) */}
          <NotificationsPopover onOpenDialog={openDialog} onNavigate={closeMenus} />
        </nav>
      </div>
      <span className="sr-only">
        Página atual:{" "}
        {location.pathname === "/" ? "Início" : location.pathname.slice(1)}
      </span>
    </header>
  );
}

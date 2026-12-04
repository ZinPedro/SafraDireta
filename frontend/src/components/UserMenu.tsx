import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { routes } from "../data/site";
import { useAuth } from "../context/authContext";
import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { listarAnunciosFavoritados, obterFavoritosIds } from "../features/ads/favoritesStorage";
import { CHATS_STORAGE_KEY, obterTotalNaoLidas } from "../features/chat/chatStorage";
import { apiObterTotalNaoLidasChat } from "../features/chat/chatApi";
import "./UserMenu.css";

export function UserMenu({ onNavigate }: { onNavigate?: () => void }) {
  const { session, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const [favCount, setFavCount] = useState(() =>
    session?.conta?.id ? obterFavoritosIds(session.conta.id).length : 0
  );
  const [chatCount, setChatCount] = useState(() =>
    session?.conta?.id ? obterTotalNaoLidas(session.conta.id) : 0
  );
  const [prevUserId, setPrevUserId] = useState(session?.conta?.id);
  if (session?.conta?.id !== prevUserId) {
    setPrevUserId(session?.conta?.id);
    setFavCount(session?.conta?.id ? obterFavoritosIds(session.conta.id).length : 0);
    setChatCount(session?.conta?.id ? obterTotalNaoLidas(session.conta.id) : 0);
  }

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return;
    function handlePointer(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", handlePointer);
    return () => document.removeEventListener("pointerdown", handlePointer);
  }, [open]);

  useEffect(() => {
    let mounted = true;
    if (session?.conta?.id && session.token) {
      listarAnunciosFavoritados(session.conta.id, session.token)
        .then((ads) => { if (mounted) setFavCount(ads.length); })
        .catch(() => { if (mounted) setFavCount(0); });
    }
    const handleUpdate = () => {
      if (session?.conta?.id) {
        setFavCount(obterFavoritosIds(session.conta.id).length);
      }
    };
    const handleChatUpdate = () => {
      const userId = session?.conta?.id;
      const token = session?.token;
      if (!userId) return;
      const localCount = obterTotalNaoLidas(userId);
      if (token && !token.startsWith("admin-")) {
        apiObterTotalNaoLidasChat(token)
          .then((apiCount) => {
            if (mounted) setChatCount(apiCount + localCount);
          })
          .catch(() => {
            if (mounted) setChatCount(localCount);
          });
      } else {
        setChatCount(localCount);
      }
    };
    const handleStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === CHATS_STORAGE_KEY) {
        handleChatUpdate();
      }
    };
    handleChatUpdate();
    window.addEventListener("safra:favorites-updated", handleUpdate);
    window.addEventListener("safra:chat-updated", handleChatUpdate);
    window.addEventListener("storage", handleStorage);
    return () => {
      mounted = false;
      window.removeEventListener("safra:favorites-updated", handleUpdate);
      window.removeEventListener("safra:chat-updated", handleChatUpdate);
      window.removeEventListener("storage", handleStorage);
    };
  }, [session]);

  if (!session) return null;
  const { conta, vendedorEstado, avatarUrl } = session;
  const firstName = conta.nome.trim().split(/\s+/)[0] || "Minha conta";
  const isSeller = vendedorEstado === "HABILITADO";

  function close(restoreFocus = false) {
    setOpen(false);
    onNavigate?.();
    if (restoreFocus) triggerRef.current?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" && open) {
      event.stopPropagation();
      close(true);
      return;
    }
    if (!open || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    const items = Array.from(rootRef.current?.querySelectorAll<HTMLElement>("[role='menuitem']") ?? []);
    const index = items.indexOf(document.activeElement as HTMLElement);
    event.preventDefault();
    const next = event.key === "ArrowDown" ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
    items[next]?.focus();
  }

  async function handleSignOut() {
    close();
    await signOut();
    navigate(routes.home);
  }

  return (
    <div className="user-menu" ref={rootRef} onKeyDown={handleKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        className="user-menu__trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen(!open)}
      >
        <Avatar url={avatarUrl} name={conta.nome} size={32} />
        <span className="user-menu__name">{firstName}</span>
        <Icon name="chevron" />
      </button>
      {open && (
        <div id={menuId} className="user-menu__panel" role="menu" aria-label="Menu da conta">
          <div className="user-menu__identity">
            <Avatar url={avatarUrl} name={conta.nome} size={44} />
            <div>
              <strong>{conta.nome}</strong>
              <span>{conta.email}</span>
            </div>
          </div>
          <Link role="menuitem" to={routes.profile} onClick={() => close()}><Icon name="user" /> Meu perfil</Link>
          <Link role="menuitem" to={routes.favorites} onClick={() => close()}>
            <Icon name="star" /> Meus favoritos
            {favCount > 0 && <span className="user-menu__badge">{favCount}</span>}
          </Link>
          <Link role="menuitem" to={routes.chat} onClick={() => close()}>
            <Icon name="chat" /> Minhas negociações
            {chatCount > 0 && <span className="user-menu__badge">{chatCount}</span>}
          </Link>
          <Link role="menuitem" to={routes.orders} onClick={() => close()}>
            <Icon name="box" /> Meus pedidos
          </Link>
          {isSeller && (
            <>
              <Link role="menuitem" to={routes.myAds} onClick={() => close()}><Icon name="box" /> Meus anúncios</Link>
              <Link role="menuitem" to={routes.createAd} onClick={() => close()}><Icon name="leaf" /> + Anunciar lote</Link>
            </>
          )}
          {isSeller ? (
            <Link role="menuitem" to={`${routes.profile}?aba=produtor`} onClick={() => close()}><Icon name="leaf" /> Vitrine do produtor</Link>
          ) : conta.tipo !== "PJ" ? (
            vendedorEstado === "PENDENTE"
              ? <Link role="menuitem" to={`${routes.profile}`} onClick={() => close()}><Icon name="clock" /> Habilitação em análise</Link>
              : <Link role="menuitem" to={routes.sellerUpgrade} onClick={() => close()}><Icon name="leaf" /> Área do produtor</Link>
          ) : vendedorEstado === "PENDENTE" ? (
            <Link role="menuitem" to={`${routes.profile}`} onClick={() => close()}><Icon name="clock" /> Em análise documental</Link>
          ) : null}
          <button type="button" role="menuitem" onClick={handleSignOut}><Icon name="back" /> Sair da conta</button>
        </div>
      )}
    </div>
  );
}

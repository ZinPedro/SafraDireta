import { type ReactNode, useState } from "react";
import { useNavigate } from "react-router-dom";
import { routes } from "../../data/site";
import { apiObterMinhaConversaNoAnuncio } from "../chat/chatApi";

export function OrderChatButton({ anuncioId, token, className, children }: {
  anuncioId: string;
  token: string;
  className: string;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function openChat() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const conversa = await apiObterMinhaConversaNoAnuncio(token, anuncioId);
      if (conversa) navigate(routes.chatRoom(conversa.id));
      else setError("Este pedido ainda não tem uma conversa com o vendedor.");
    } catch (error) {
      setError(error instanceof Error ? error.message : "Não foi possível abrir o chat.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className={className} disabled={busy} onClick={openChat}>
        {children}
      </button>
      {error && <span role="alert">{error}</span>}
    </>
  );
}

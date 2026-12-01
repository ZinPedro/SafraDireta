import type {
  NotificationFilterTab,
  NotificationType,
} from "./notification.types";

export interface NotificacaoApiItem {
  id: string;
  tipo: NotificationType;
  titulo: string;
  mensagem: string;
  linkDestino: string;
  lida: boolean;
  lidaEm?: string | null;
  criadoEm: string;
}

export interface ListaNotificacoesApiResponse {
  itens: NotificacaoApiItem[];
  pagina: number;
  tamanho: number;
  total: number;
  naoLidas: number;
}

export async function apiListarNotificacoes(
  token: string,
  filtro: NotificationFilterTab = "TODAS",
  pagina = 1,
  tamanho = 30
): Promise<ListaNotificacoesApiResponse> {
  const qs = new URLSearchParams({
    filtro,
    pagina: String(pagina),
    tamanho: String(tamanho),
  });
  const resp = await fetch(`/api/notificacoes?${qs.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    throw new Error(`Falha ao carregar notificações (HTTP ${resp.status})`);
  }
  return resp.json();
}

export async function apiObterNaoLidasNotificacoes(
  token: string
): Promise<{ naoLidas: number }> {
  const resp = await fetch("/api/notificacoes/nao-lidas", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    throw new Error(`Falha ao consultar não lidas (HTTP ${resp.status})`);
  }
  return resp.json();
}

export async function apiMarcarNotificacaoLida(
  token: string,
  notificacaoId: string
): Promise<{ naoLidas?: number }> {
  const resp = await fetch(`/api/notificacoes/${notificacaoId}/lida`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    throw new Error(`Falha ao marcar notificação como lida (HTTP ${resp.status})`);
  }
  return resp.json();
}

export async function apiMarcarTodasNotificacoesLidas(
  token: string
): Promise<{ marcadas: number; naoLidas: number }> {
  const resp = await fetch("/api/notificacoes/lidas", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    throw new Error(`Falha ao marcar notificações como lidas (HTTP ${resp.status})`);
  }
  return resp.json();
}

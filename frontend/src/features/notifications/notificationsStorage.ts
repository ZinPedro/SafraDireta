import type { AppNotification, NotificationFilterTab } from "./notification.types";
import { MOCK_API } from "../../dev/mockApi";
import {
  apiListarNotificacoes,
  apiMarcarNotificacaoLida,
  apiMarcarTodasNotificacoesLidas,
  apiObterNaoLidasNotificacoes,
} from "./notificationsApi";

const NOTIFICATIONS_STORAGE_KEY = "safradireta_notifications";
let notificacoesEmMemoria: AppNotification[] = [];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function carregarNotificacoesRaw(): AppNotification[] {
  if (!MOCK_API) return notificacoesEmMemoria;
  if (typeof window === "undefined" && typeof localStorage === "undefined") {
    return [];
  }
  try {
    const raw = localStorage.getItem(NOTIFICATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.error("Erro ao carregar notificações do localStorage:", err);
    return [];
  }
}

function salvarNotificacoesRaw(notificacoes: AppNotification[]): void {
  if (!MOCK_API) {
    notificacoesEmMemoria = notificacoes;
    window.dispatchEvent(new CustomEvent("safra:notification-updated"));
    return;
  }
  if (typeof window === "undefined" && typeof localStorage === "undefined") {
    return;
  }
  try {
    localStorage.setItem(NOTIFICATIONS_STORAGE_KEY, JSON.stringify(notificacoes));
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("safra:notification-updated"));
    }
  } catch (err) {
    console.error("Erro ao salvar notificações no localStorage:", err);
  }
}

export function listarNotificacoes(usuarioId: string): AppNotification[] {
  if (!usuarioId) return [];
  return carregarNotificacoesRaw()
    .filter((n) => n.usuarioId === usuarioId)
    .sort((a, b) => new Date(b.criadoEm).getTime() - new Date(a.criadoEm).getTime());
}

export function obterTotalNaoLidas(usuarioId: string): number {
  if (!usuarioId) return 0;
  return carregarNotificacoesRaw().filter(
    (n) => n.usuarioId === usuarioId && !n.lida
  ).length;
}

export function marcarComoLida(notificationId: string, usuarioId?: string): void {
  if (!notificationId) return;
  const todas = carregarNotificacoesRaw();
  let houveAlteracao = false;

  const atualizadas = todas.map((n) => {
    if (
      n.id === notificationId &&
      !n.lida &&
      (!usuarioId || n.usuarioId === usuarioId)
    ) {
      houveAlteracao = true;
      return { ...n, lida: true };
    }
    return n;
  });

  if (houveAlteracao) {
    salvarNotificacoesRaw(atualizadas);
  }
}

export function marcarTodasComoLidas(usuarioId: string): void {
  if (!usuarioId) return;
  const todas = carregarNotificacoesRaw();
  let houveAlteracao = false;

  const atualizadas = todas.map((n) => {
    if (n.usuarioId === usuarioId && !n.lida) {
      houveAlteracao = true;
      return { ...n, lida: true };
    }
    return n;
  });

  if (houveAlteracao) {
    salvarNotificacoesRaw(atualizadas);
  }
}

export function criarNotificacao(
  params: Omit<AppNotification, "id" | "lida" | "criadoEm">
): AppNotification {
  const todas = carregarNotificacoesRaw();
  const nova: AppNotification = {
    id: `notif_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    usuarioId: params.usuarioId,
    tipo: params.tipo,
    titulo: params.titulo,
    mensagem: params.mensagem,
    linkDestino: params.linkDestino,
    lida: false,
    criadoEm: new Date().toISOString(),
  };

  if (!MOCK_API) return nova;

  // Mantém até 100 notificações mais recentes no storage para evitar crescimento infinito
  const atualizadas = [nova, ...todas].slice(0, 100);
  salvarNotificacoesRaw(atualizadas);
  return nova;
}

export function formatarTempoRelativo(isoDate: string): string {
  const timestamp = new Date(isoDate).getTime();
  if (Number.isNaN(timestamp)) return "";

  const diffMs = Date.now() - timestamp;
  const diffMin = Math.floor(diffMs / 60_000);

  if (diffMin < 1) return "agora";
  if (diffMin < 60) return `há ${diffMin} min`;

  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `há ${diffHours} h`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return "ontem";
  if (diffDays < 7) return `há ${diffDays} dias`;

  return new Date(isoDate).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "short",
  });
}

export function getNotificationIcon(tipo: AppNotification["tipo"]) {
  switch (tipo) {
    case "CHAT_MESSAGE":
      return "chat" as const;
    case "DOCUMENT_REQUEST":
      return "file" as const;
    case "DOCUMENT_APPROVED":
      return "check" as const;
    case "DOCUMENT_REJECTED":
      return "alert" as const;
    case "FAVORITE_CLOSED":
      return "box" as const;
    case "FAVORITE_PAUSED":
      return "pause" as const;
    case "VERIFIED_BADGE_GRANTED":
      return "shield" as const;
    case "AD_MODERATED":
      return "alert" as const;
    case "REPORT_RESOLVED":
      return "check" as const;
    case "ORDER_CREATED":
      return "box" as const;
    case "REVIEW_RECEIVED":
      return "star" as const;
    default:
      return "bell" as const;
  }
}

export function getNotificationToneClass(tipo: AppNotification["tipo"]): string {
  switch (tipo) {
    case "CHAT_MESSAGE":
    case "VERIFIED_BADGE_GRANTED":
    case "REPORT_RESOLVED":
    case "REVIEW_RECEIVED":
      return "notif-item__icon--chat";
    case "DOCUMENT_REQUEST":
    case "DOCUMENT_APPROVED":
    case "ORDER_CREATED":
      return "notif-item__icon--doc";
    case "DOCUMENT_REJECTED":
    case "AD_MODERATED":
      return "notif-item__icon--warn";
    case "FAVORITE_CLOSED":
    case "FAVORITE_PAUSED":
      return "notif-item__icon--fav";
    default:
      return "notif-item__icon--chat";
  }
}

export async function sincronizarNotificacoesComBackend(
  usuarioId: string,
  token?: string,
  filtro: NotificationFilterTab = "TODAS"
): Promise<{ itens: AppNotification[]; naoLidas: number } | null> {
  if (!usuarioId || !token || token.startsWith("admin-")) return null;
  try {
    const resp = await apiListarNotificacoes(token, filtro, 1, 50);
    const remotas: AppNotification[] = (resp.itens || []).map((n) => ({
      id: n.id,
      usuarioId,
      tipo: n.tipo,
      titulo: n.titulo,
      mensagem: n.mensagem,
      linkDestino: n.linkDestino,
      lida: Boolean(n.lida),
      criadoEm: n.criadoEm,
    }));

    if (filtro === "TODAS") {
      const todasLocais = carregarNotificacoesRaw();
      const outrosUsuarios = todasLocais.filter((n) => n.usuarioId !== usuarioId);
      // Preserva notificações locais exclusivas de mock (prefixo notif_) que não têm equivalente no banco ainda
      const locaisExclusivas = MOCK_API ? todasLocais.filter(
        (n) => n.usuarioId === usuarioId && !UUID_RE.test(n.id)
      ) : [];
      const combinadasUsuario = [...remotas, ...locaisExclusivas].sort(
        (a, b) => new Date(b.criadoEm).getTime() - new Date(a.criadoEm).getTime()
      );
      salvarNotificacoesRaw([...combinadasUsuario, ...outrosUsuarios].slice(0, 150));
      const naoLidasLocaisExclusivas = locaisExclusivas.filter((n) => !n.lida).length;
      return {
        itens: combinadasUsuario,
        naoLidas: (resp.naoLidas ?? 0) + naoLidasLocaisExclusivas,
      };
    }

    return { itens: remotas, naoLidas: resp.naoLidas ?? 0 };
  } catch {
    if (!MOCK_API) salvarNotificacoesRaw([]);
    return null;
  }
}

export async function obterNaoLidasBackend(
  usuarioId: string,
  token?: string
): Promise<number | null> {
  if (!usuarioId || !token || token.startsWith("admin-")) return null;
  try {
    const res = await apiObterNaoLidasNotificacoes(token);
    const locaisExclusivasNaoLidas = MOCK_API ? carregarNotificacoesRaw().filter(
      (n) => n.usuarioId === usuarioId && !UUID_RE.test(n.id) && !n.lida
    ).length : 0;
    return (res.naoLidas ?? 0) + locaisExclusivasNaoLidas;
  } catch {
    return null;
  }
}

export async function marcarComoLidaAsync(
  notificationId: string,
  usuarioId?: string,
  token?: string
): Promise<void> {
  if (!MOCK_API) {
    if (!token || !UUID_RE.test(notificationId)) throw new Error("Notificação inválida ou sessão expirada.");
    await apiMarcarNotificacaoLida(token, notificationId);
    marcarComoLida(notificationId, usuarioId);
    return;
  }
  marcarComoLida(notificationId, usuarioId);
  if (token && !token.startsWith("admin-") && UUID_RE.test(notificationId)) {
    try {
      await apiMarcarNotificacaoLida(token, notificationId);
    } catch {
      /* mantém estado local otimista */
    }
  }
}

export async function marcarTodasComoLidasAsync(
  usuarioId: string,
  token?: string
): Promise<void> {
  if (!MOCK_API) {
    if (!token) throw new Error("Entre novamente para marcar as notificações.");
    await apiMarcarTodasNotificacoesLidas(token);
    marcarTodasComoLidas(usuarioId);
    return;
  }
  marcarTodasComoLidas(usuarioId);
  if (token && !token.startsWith("admin-")) {
    try {
      await apiMarcarTodasNotificacoesLidas(token);
    } catch {
      /* mantém estado local otimista */
    }
  }
}

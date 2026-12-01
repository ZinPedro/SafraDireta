import type { ChatAttachment, ChatMessage, ChatRoom } from "./chat.types";

export const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ConversaApi {
  id: string;
  meuPapel: "COMPRADOR" | "VENDEDOR";
  anuncio: {
    id: string;
    titulo: string;
    precoTotal: number | null;
    categoria: "ANIMAL" | "GRAOS";
    cidade: string | null;
    uf: string | null;
    estadoComercial: string;
    imagemUrl: string | null;
  };
  comprador: {
    id: string;
    nome: string;
    avatarUrl: string | null;
  };
  vendedor: {
    id: string;
    nome: string;
    avatarUrl: string | null;
    nomePropriedade?: string | null;
  };
  criadoEm: string;
  atualizadoEm: string;
  ultimaMensagem: {
    id: string;
    texto: string;
    remetenteId: string;
    temAnexo: boolean;
    criadoEm: string;
  } | null;
  naoLidas: number;
  mensagem?: MensagemApi;
}

export interface MensagemAnexoApi {
  id: string;
  nomeOriginal: string;
  mimeType: string;
  tamanhoBytes: number;
  tipo: "IMAGEM" | "DOCUMENTO" | "DOCUMENTO_PDF";
}

export interface MensagemApi {
  id: string;
  conversaId: string;
  remetenteId: string;
  remetenteNome: string;
  remetenteAvatarUrl?: string | null;
  texto: string;
  anexos: MensagemAnexoApi[];
  criadoEm: string;
  lida: boolean;
  lidaEm?: string | null;
}

async function extrairErroApi(resp: Response, fallback: string): Promise<string> {
  const body = await resp.json().catch(() => null);
  return (
    body?.erro?.mensagem ||
    body?.detail?.[0]?.msg ||
    (typeof body?.detail === "string" ? body.detail : null) ||
    `${fallback} (HTTP ${resp.status})`
  );
}

export function adaptarMensagemApi(msg: MensagemApi): ChatMessage {
  const anexos: ChatAttachment[] = Array.isArray(msg.anexos)
    ? msg.anexos.map((a) => ({
        id: a.id,
        nome: a.nomeOriginal,
        tipoMime: a.mimeType,
        tamanhoBytes: a.tamanhoBytes,
        url: "",
        tipo: a.tipo === "IMAGEM" ? "IMAGEM" : "DOCUMENTO_PDF",
      }))
    : [];

  return {
    id: msg.id,
    chatId: msg.conversaId,
    remetenteId: msg.remetenteId,
    remetenteNome: msg.remetenteNome,
    remetenteAvatar: msg.remetenteAvatarUrl || undefined,
    texto: msg.texto || "",
    anexos: anexos.length > 0 ? anexos : undefined,
    criadoEm: msg.criadoEm,
    lida: Boolean(msg.lida),
  };
}

export function adaptarConversaApi(
  conv: ConversaApi,
  mensagensAtuais: ChatMessage[] = []
): ChatRoom {
  let ultimaMensagemTexto = conv.ultimaMensagem?.texto || "";
  if (!ultimaMensagemTexto && conv.ultimaMensagem?.temAnexo) {
    ultimaMensagemTexto = "📎 Anexo enviado";
  }

  return {
    id: conv.id,
    anuncioId: conv.anuncio.id,
    anuncioTitulo: conv.anuncio.titulo,
    anuncioImagem: conv.anuncio.imagemUrl || undefined,
    anuncioPrecoTotal: Number(conv.anuncio.precoTotal ?? 0),
    anuncioCidade: conv.anuncio.cidade || "",
    anuncioUf: conv.anuncio.uf || "",
    anuncioCategoria: conv.anuncio.categoria === "GRAOS" ? "GRAOS" : "ANIMAL",
    anuncioEstadoComercial: conv.anuncio.estadoComercial,
    vendedorId: conv.vendedor.id,
    vendedorNome: conv.vendedor.nome,
    vendedorFarmName: conv.vendedor.nomePropriedade || undefined,
    vendedorAvatar: conv.vendedor.avatarUrl || undefined,
    compradorId: conv.comprador.id,
    compradorNome: conv.comprador.nome,
    compradorAvatar: conv.comprador.avatarUrl || undefined,
    criadoEm: conv.criadoEm,
    atualizadoEm: conv.atualizadoEm,
    ultimaMensagem: ultimaMensagemTexto || undefined,
    ultimaMensagemEm: conv.ultimaMensagem?.criadoEm || conv.atualizadoEm,
    naoLidas: conv.naoLidas ?? 0,
    mensagens: conv.mensagem
      ? [adaptarMensagemApi(conv.mensagem)]
      : mensagensAtuais,
  };
}

export async function apiListarConversas(
  token: string,
  pagina = 1,
  tamanho = 30
): Promise<{ itens: ConversaApi[]; pagina: number; tamanho: number; total: number }> {
  const resp = await fetch(`/api/conversas?pagina=${pagina}&tamanho=${tamanho}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    throw new Error(await extrairErroApi(resp, "Falha ao listar negociações"));
  }
  return resp.json();
}

export async function apiObterConversa(
  token: string,
  conversaId: string
): Promise<ConversaApi> {
  const resp = await fetch(`/api/conversas/${conversaId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    throw new Error(await extrairErroApi(resp, "Conversa não encontrada"));
  }
  return resp.json();
}

export async function apiObterMinhaConversaNoAnuncio(
  token: string,
  anuncioId: string
): Promise<ConversaApi | null> {
  const resp = await fetch(`/api/anuncios/${anuncioId}/conversa`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    throw new Error(await extrairErroApi(resp, "Erro ao verificar conversa do anúncio"));
  }
  return resp.json();
}

export async function apiIniciarConversa(
  token: string,
  anuncioId: string,
  corpo?: { id?: string; texto?: string }
): Promise<ConversaApi> {
  const hasBody = Boolean(corpo && (corpo.texto?.trim() || corpo.id));
  const resp = await fetch(`/api/anuncios/${anuncioId}/conversas`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      ...(hasBody ? { "Content-Type": "application/json" } : {}),
    },
    ...(hasBody ? { body: JSON.stringify(corpo) } : {}),
  });
  if (!resp.ok) {
    throw new Error(await extrairErroApi(resp, "Não foi possível iniciar a conversa"));
  }
  return resp.json();
}

export async function apiListarMensagens(
  token: string,
  conversaId: string,
  opts?: { limite?: number; antes?: string; depois?: string }
): Promise<{ itens: MensagemApi[]; temMaisAntigas: boolean; temMaisRecentes: boolean }> {
  const qs = new URLSearchParams();
  qs.set("limite", String(opts?.limite ?? 50));
  if (opts?.antes) qs.set("antes", opts.antes);
  if (opts?.depois) qs.set("depois", opts.depois);

  const resp = await fetch(`/api/conversas/${conversaId}/mensagens?${qs.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    throw new Error(await extrairErroApi(resp, "Falha ao carregar mensagens"));
  }
  return resp.json();
}

export async function apiEnviarMensagemTexto(
  token: string,
  conversaId: string,
  texto: string,
  id?: string
): Promise<MensagemApi> {
  const resp = await fetch(`/api/conversas/${conversaId}/mensagens`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ ...(id ? { id } : {}), texto }),
  });
  if (!resp.ok) {
    throw new Error(await extrairErroApi(resp, "Falha ao enviar mensagem"));
  }
  return resp.json();
}

export async function apiEnviarMensagemComAnexos(
  token: string,
  conversaId: string,
  arquivos: File[],
  texto?: string,
  id?: string
): Promise<MensagemApi> {
  const formData = new FormData();
  for (const file of arquivos) {
    formData.append("arquivos", file);
  }
  if (texto && texto.trim()) {
    formData.append("texto", texto.trim());
  }
  if (id) {
    formData.append("id", id);
  }

  const resp = await fetch(`/api/conversas/${conversaId}/mensagens/anexos`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
    },
    body: formData,
  });
  if (!resp.ok) {
    throw new Error(await extrairErroApi(resp, "Falha ao enviar anexos"));
  }
  return resp.json();
}

export async function apiMarcarMensagensLidas(
  token: string,
  conversaId: string
): Promise<{ marcadas: number }> {
  const resp = await fetch(`/api/conversas/${conversaId}/lidas`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    throw new Error(await extrairErroApi(resp, "Falha ao marcar mensagens como lidas"));
  }
  return resp.json();
}

export async function apiObterLinkAnexo(
  token: string,
  conversaId: string,
  arquivoId: string
): Promise<{ url: string; expiraEm: string; validadeSegundos: number }> {
  const resp = await fetch(
    `/api/conversas/${conversaId}/anexos/${arquivoId}/link`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!resp.ok) {
    throw new Error(await extrairErroApi(resp, "Não foi possível gerar link do anexo"));
  }
  return resp.json();
}

export async function apiObterTotalNaoLidasChat(token: string): Promise<number> {
  const resp = await apiListarConversas(token, 1, 50);
  return (resp.itens || []).reduce((acc, c) => acc + (c.naoLidas ?? 0), 0);
}

import type { PublicReview, ReputationSummary } from "../reviews/reviews.types";
import { getSession } from "../../context/session";
import type { Session } from "../../context/session";
import { criarNotificacao } from "../notifications/notificationsStorage";
import { MOCK_API } from "../../dev/mockApi";

function notificarFavoritadoresPorMudancaStatus(
  anuncioId: string,
  tituloAnuncio: string,
  vendedorId: string,
  novoStatus: "PAUSADO" | "VENDIDO" | "CANCELADO"
): void {
  if (typeof localStorage === "undefined" || !anuncioId) return;
  const prefixo = "safra_favoritos_";
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(prefixo)) continue;
      const usuarioId = key.slice(prefixo.length);
      if (!usuarioId || usuarioId === vendedorId) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const ids = JSON.parse(raw);
      if (!Array.isArray(ids) || !ids.includes(anuncioId)) continue;

      if (novoStatus === "PAUSADO") {
        criarNotificacao({
          usuarioId,
          tipo: "FAVORITE_PAUSED",
          titulo: "Lote favoritado foi pausado",
          mensagem: `O lote "${tituloAnuncio}" que você favoritou foi pausado pelo vendedor.`,
          linkDestino: "/favoritos",
        });
      } else {
        const acao = novoStatus === "VENDIDO" ? "vendido" : "cancelado";
        criarNotificacao({
          usuarioId,
          tipo: "FAVORITE_CLOSED",
          titulo: `Lote favoritado foi ${acao}`,
          mensagem: `O lote "${tituloAnuncio}" que você favoritou foi ${acao} pelo vendedor.`,
          linkDestino: "/favoritos",
        });
      }
    }
  } catch {
    /* ignore */
  }
}
import {
  GRAIN_CROP_LABELS,
  GRAIN_PACKAGING_LABELS,
  GRAIN_SUBTYPES,
  SPECIES_LABELS,
  obterTagsAnuncio,
} from "./ads.types";
import type {
  AdModelTemplate,
  AnimalLotAd,
  CreateAnimalAdInput,
  CreateGrainAdInput,
  EncerramentoAnuncioPayload,
  GrainLotAd,
  GrainPricingMode,
  MarketplaceAd,
  PricingMode,
  UpdateAdInput,
} from "./ads.types";
import defaultFarmImage from "../../assets/images/farm-landscape.jpeg";
import harvestSunsetImage from "../../assets/images/harvest-sunset.jpeg";
import {
  obterMidiasDoIndexedDB,
  salvarMidiasNoIndexedDB,
} from "./adsMediaStorage";
import {
  removerDocumentosDoAnuncioNoIndexedDB,
  revogarAcessosAoEncerrarAnuncio,
} from "./adsDocumentStorage";
import {
  adaptarAnuncioDaApiParaFrontend,
  apiCriarAnuncioBackend,
  apiEditarAnuncioBackend,
  apiEncerrarAnuncioBackend,
  apiListarAnunciosDono,
  apiListarCatalogoPublico,
  apiObterAnuncioDono,
  apiObterAnuncioPublico,
  apiObterPerfilPublico,
  apiPausarAnuncioBackend,
  apiReativarAnuncioBackend,
  apiUploadMidiaBackend,
  converterDataUrlParaBlob,
  payloadAnimalParaBackend,
  payloadGraosParaBackend,
  KNOWN_AD_METADATA,
} from "./adsApi";
import {
  BUYER_ONLY_ACCOUNT_IDS,
  listarProdutoresAdmin,
  obterSeloVerificadoProdutorExplicito,
  resolverDadosConta,
} from "../admin/adminStorage";

const STORAGE_KEY = "safradireta_anuncios";

export interface PublicProducerProfile {
  id: string;
  nome: string;
  avatarUrl?: string;
  farmName: string;
  bio: string;
  city: string;
  state: string;
  publicPhone: string;
  categories: string[];
  hasOwnTransport: boolean;
  transport?: "own" | "buyer";
  hasVerifiedBadge: boolean;
  seloVerificado: boolean;
  bannerUrl?: string;
  reputacao?: ReputationSummary;
  avaliacoes?: PublicReview[];
}

function isDataOrLargeUrl(url?: string): boolean {
  if (!url) return false;
  return url.startsWith("data:") || url.length > 500;
}

function sanitizarAnunciosParaStorage(anuncios: MarketplaceAd[]): MarketplaceAd[] {
  return anuncios.map((anuncio) => {
    // 1. Vendedor avatar: nunca salvar data URL pesado no localStorage
    let vendedorAvatar = anuncio.vendedorAvatar;
    if (isDataOrLargeUrl(vendedorAvatar)) {
      vendedorAvatar = undefined;
    }

    // 2. Fotos: no localStorage não guardamos arrays pesados de base64.
    // Todas as fotos completas ficam salvas e indexadas no IndexedDB (safradireta_media_db).
    // No localStorage mantemos apenas URLs externas ou assets estáticos leves.
    let fotosLimpas: string[] | undefined = undefined;
    if (anuncio.fotos && anuncio.fotos.length > 0) {
      fotosLimpas = anuncio.fotos.filter((f) => !isDataOrLargeUrl(f));
    }

    // 3. ImagemUrl: se for data URL longa (> 500 chars), substituímos pelo asset padrão no localStorage.
    // A foto real será re-hidratada pelo IndexedDB na leitura.
    let imagemUrlLimpa = anuncio.imagemUrl;
    if (isDataOrLargeUrl(imagemUrlLimpa)) {
      imagemUrlLimpa = anuncio.categoria === "GRAOS" ? harvestSunsetImage : defaultFarmImage;
    }

    // 4. Video: se for upload local, remove a URL blob transitória do localStorage
    let videoLimpo = anuncio.video;
    if (videoLimpo?.tipo === "UPLOAD" && videoLimpo.url?.startsWith("blob:")) {
      videoLimpo = { ...videoLimpo, url: "" };
    }

    // 5. Documentos: no localStorage mantemos metadados estruturados e limpamos URLs base64/blob
    let documentosLimpos = anuncio.documentos;
    if (documentosLimpos && documentosLimpos.length > 0) {
      documentosLimpos = documentosLimpos.map((d) => ({
        ...d,
        url: isDataOrLargeUrl(d.url) ? undefined : d.url,
      }));
    }

    return {
      ...anuncio,
      vendedorAvatar,
      fotos: fotosLimpas && fotosLimpas.length > 0 ? fotosLimpas : undefined,
      imagemUrl: imagemUrlLimpa,
      video: videoLimpo,
      documentos: documentosLimpos && documentosLimpos.length > 0 ? documentosLimpos : undefined,
    };
  });
}

export function carregarDoStorage(): MarketplaceAd[] {
  if (!MOCK_API) return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    let precisaLimpeza = false;
    const filtrados = (parsed as MarketplaceAd[]).filter((a) => {
      if (a.id === "lote-nelore-80" || a.id === "lote-angus-45") {
        precisaLimpeza = true;
        return false;
      }
      return true;
    });

    const limpos = filtrados.map((a) => {
      let item = a;
      if (!(item as { categoria?: string }).categoria) {
        item = { ...(item as object), categoria: "ANIMAL" } as AnimalLotAd;
      }
      if (isDataOrLargeUrl(item.vendedorAvatar)) {
        precisaLimpeza = true;
        const { vendedorAvatar: _avatar, ...resto } = item;
        item = resto as MarketplaceAd;
      }
      // Se houver fotos pesadas em base64 salvas no localStorage de versões anteriores, migra para o IndexedDB
      if (item.fotos && item.fotos.some((f) => isDataOrLargeUrl(f))) {
        precisaLimpeza = true;
        void salvarMidiasNoIndexedDB(item.id, item.fotos, item.video);
      }
      if (isDataOrLargeUrl(item.imagemUrl)) {
        precisaLimpeza = true;
      }
      return item;
    });

    if (precisaLimpeza) {
      salvarNoStorage(limpos);
    }
    return limpos;
  } catch {
    return [];
  }
}

function salvarNoStorage(anuncios: MarketplaceAd[]): boolean {
  if (!MOCK_API) return false;
  try {
    const limpos = sanitizarAnunciosParaStorage(anuncios);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(limpos));
    return true;
  } catch (err) {
    console.warn("Aviso ao salvar anúncios no localStorage, acionando fallback de quota:", err);
    try {
      // Fallback 1: remove fotos e descrições longas no localStorage para economizar quota
      const enxutos = sanitizarAnunciosParaStorage(anuncios).map((a) => ({
        ...a,
        fotos: undefined,
        descricao: a.descricao ? a.descricao.slice(0, 100) : undefined,
      }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(enxutos));
      return true;
    } catch (e1) {
      console.warn("Tentativa de fallback 1 falhou, acionando fallback 2:", e1);
      try {
        // Fallback 2: salva os 15 anúncios mais recentes
        const maisRecentes = sanitizarAnunciosParaStorage(anuncios.slice(0, 15)).map((a) => ({
          ...a,
          fotos: undefined,
        }));
        localStorage.setItem(STORAGE_KEY, JSON.stringify(maisRecentes));
        return true;
      } catch (e2) {
        console.error("Falha crítica ao persistir anúncios no localStorage:", e2);
        return false;
      }
    }
  }
}

export function hidratarAnuncioComPerfil<T extends MarketplaceAd>(anuncio: T): T {
  if (!MOCK_API) return anuncio;
  try {
    const session = getSession();
    const isCurrentUser = Boolean(session && session.conta.id === anuncio.vendedorId);
    const raw = localStorage.getItem(`safradireta_mock_profile:${anuncio.vendedorId}`);
    const parsed = raw ? JSON.parse(raw) : null;

    let farmName =
      parsed?.seller?.farmName?.trim() ||
      anuncio.farmName;

    // Se ainda for fallback genérico "Fazenda", busca nos metadados ou na conta conhecida
    if (!farmName || farmName === "Fazenda") {
      const adMeta = KNOWN_AD_METADATA[anuncio.id];
      if (adMeta?.farmName) {
        farmName = adMeta.farmName;
      } else {
        const known = resolverDadosConta(anuncio.vendedorId, undefined, anuncio.vendedorNome);
        if (known?.farmName) {
          farmName = known.farmName;
        } else if (isCurrentUser && session?.conta?.nome) {
          farmName = `Fazenda ${session.conta.nome}`;
        }
      }
    }

    let vendedorNome =
      parsed?.account?.nome?.trim() ||
      (isCurrentUser && session?.conta.nome ? session.conta.nome : anuncio.vendedorNome);

    if (!vendedorNome || vendedorNome === "Produtor Rural") {
      const adMeta = KNOWN_AD_METADATA[anuncio.id];
      if (adMeta?.vendedorNome) {
        vendedorNome = adMeta.vendedorNome;
      } else {
        const known = resolverDadosConta(anuncio.vendedorId);
        if (known?.nome) {
          vendedorNome = known.nome;
        }
      }
    }

    const vendedorAvatar =
      parsed?.account?.avatarUrl ||
      (isCurrentUser ? session?.avatarUrl : undefined) ||
      localStorage.getItem(`safradireta_avatar_${anuncio.vendedorId}`) ||
      anuncio.vendedorAvatar;

    const localBadge = obterSeloVerificadoProdutorExplicito(anuncio.vendedorId);
    const hasVerifiedBadge =
      typeof anuncio.hasVerifiedBadge === "boolean"
        ? anuncio.hasVerifiedBadge
        : localBadge !== undefined
        ? localBadge
        : Boolean(parsed?.seller?.hasVerifiedBadge);

    return {
      ...anuncio,
      farmName: farmName || anuncio.farmName,
      vendedorNome: vendedorNome || anuncio.vendedorNome,
      vendedorAvatar: vendedorAvatar || anuncio.vendedorAvatar,
      hasVerifiedBadge,
    };
  } catch {
    return anuncio;
  }
}

export function sincronizarProdutorNosAnuncios(
  vendedorId: string,
  dados: { farmName?: string; vendedorNome?: string; avatarUrl?: string }
): void {
  try {
    const anuncios = carregarDoStorage();
    let modificado = false;

    const avatarParaPersistir = isDataOrLargeUrl(dados.avatarUrl) ? undefined : dados.avatarUrl;

    const atualizados = anuncios.map((anuncio) => {
      if (anuncio.vendedorId !== vendedorId) {
        return anuncio;
      }
      modificado = true;
      return {
        ...anuncio,
        ...(dados.farmName?.trim() ? { farmName: dados.farmName.trim() } : {}),
        ...(dados.vendedorNome?.trim() ? { vendedorNome: dados.vendedorNome.trim() } : {}),
        ...(avatarParaPersistir !== undefined ? { vendedorAvatar: avatarParaPersistir } : {}),
      };
    });

    if (modificado) {
      salvarNoStorage(atualizados);
    }
  } catch {
    /* falha silenciosa em ambientes restritos */
  }
}

/**
 * Normaliza uma string para comparação textual insensível a maiúsculas e diacríticos/acentos.
 */
export function normalizarTextoBusca(texto?: string | null): string {
  if (!texto) return "";
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim();
}

/**
 * Avalia se um anúncio do catálogo corresponde ao termo de pesquisa informado (US-020).
 * Executa divisão em múltiplos tokens (busca conjuntiva/AND) e pesquisa nos campos:
 * título, descrição, município, UF, fazenda, produtor, raça/cultura,
 * espécie/subtipo, finalidade/safra, embalagem e tags visuais do lote.
 */
export function correspondeBuscaAnuncio(anuncio: MarketplaceAd, termoBusca: string): boolean {
  const termoNormalizado = normalizarTextoBusca(termoBusca);
  if (!termoNormalizado) return true;

  const tokens = termoNormalizado.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;

  const camposPesquisaveis = [
    anuncio.titulo,
    anuncio.descricao,
    anuncio.cidade,
    anuncio.uf,
    anuncio.regiaoAproximada,
    anuncio.farmName,
    anuncio.vendedorNome,
    anuncio.categoria === "ANIMAL" ? anuncio.raca : anuncio.subtipo,
    anuncio.categoria === "ANIMAL" ? anuncio.especie : anuncio.cultura,
    anuncio.categoria === "ANIMAL" ? SPECIES_LABELS[anuncio.especie] : GRAIN_CROP_LABELS[anuncio.cultura],
    anuncio.categoria === "ANIMAL" ? anuncio.finalidade : anuncio.safra,
    anuncio.categoria === "GRAOS" ? anuncio.embalagem : undefined,
    anuncio.categoria === "GRAOS" ? GRAIN_PACKAGING_LABELS[anuncio.embalagem] : undefined,
    anuncio.categoria === "GRAOS" ? anuncio.culturaPersonalizada : undefined,
    ...obterTagsAnuncio(anuncio),
  ]
    .filter(Boolean)
    .map((c) => normalizarTextoBusca(c))
    .join(" ");

  return tokens.every((token) => camposPesquisaveis.includes(token));
}

export interface FiltrosCatalogoMercado {
  q?: string;
  categoria?: "ANIMAL" | "GRAOS" | "TODOS";
  cultura?: string;
  uf?: string;
  preco_min?: number | null;
  preco_max?: number | null;
  peso_min?: number | null;
  peso_max?: number | null;
  origemUf?: string;
  origemCidade?: string;
  raio?: number | null;
  ordem?: string;
  pagina?: number;
  tamanho?: number;
}

export async function listarAnunciosMercado(
  filtrosOuTermo?: string | FiltrosCatalogoMercado
): Promise<MarketplaceAd[]> {
  await new Promise((resolve) => setTimeout(resolve, 80));

  const filtros: FiltrosCatalogoMercado =
    typeof filtrosOuTermo === "string"
      ? { q: filtrosOuTermo }
      : filtrosOuTermo || {};

  const termoBusca = filtros.q;

  let apiItens: MarketplaceAd[] = [];
  let apiRespondeu = false;
  try {
    const apiFiltros: Record<string, string | number | undefined> = {};
    if (filtros.q && filtros.q.trim()) apiFiltros.q = filtros.q.trim();
    if (filtros.categoria && filtros.categoria !== "TODOS") apiFiltros.categoria = filtros.categoria;
    if (filtros.cultura && filtros.cultura !== "TODAS") apiFiltros.cultura = filtros.cultura;
    if (filtros.uf) apiFiltros.uf = filtros.uf;
    if (filtros.preco_min !== null && filtros.preco_min !== undefined) apiFiltros.preco_min = filtros.preco_min;
    if (filtros.preco_max !== null && filtros.preco_max !== undefined) apiFiltros.preco_max = filtros.preco_max;
    if (filtros.peso_min !== null && filtros.peso_min !== undefined) apiFiltros.peso_min = filtros.peso_min;
    if (filtros.peso_max !== null && filtros.peso_max !== undefined) apiFiltros.peso_max = filtros.peso_max;
    if (filtros.origemUf && filtros.origemUf.trim()) {
      apiFiltros.origemUf = filtros.origemUf.trim().toUpperCase();
    }
    if (filtros.origemCidade && filtros.origemCidade.trim()) {
      apiFiltros.origemCidade = filtros.origemCidade.trim();
    }
    if (
      filtros.origemCidade &&
      filtros.origemCidade.trim() &&
      filtros.raio !== null &&
      filtros.raio !== undefined &&
      filtros.raio > 0 &&
      filtros.raio <= 20000
    ) {
      apiFiltros.raio = filtros.raio;
    }
    if (filtros.ordem) apiFiltros.ordem = filtros.ordem;
    if (filtros.pagina) apiFiltros.pagina = filtros.pagina;
    apiFiltros.tamanho = filtros.tamanho ?? 50;

    const catalogo = await apiListarCatalogoPublico(apiFiltros);
    if (catalogo?.itens && Array.isArray(catalogo.itens)) {
      apiRespondeu = true;
      const mapaLocais = new Map((MOCK_API ? carregarDoStorage() : []).map((a) => [a.id, a]));
      apiItens = catalogo.itens.map((item) =>
        adaptarAnuncioDaApiParaFrontend(item, mapaLocais.get(String(item.id)))
      );
    }
  } catch (apiErr) {
    if (!MOCK_API) throw apiErr;
    console.warn("Aviso: consulta ao catálogo na API falhou:", apiErr);
  }

  const anunciosLocais = MOCK_API ? carregarDoStorage() : [];
  const apiIds = new Set(apiItens.map((a) => a.id));
  const locaisAtivos = anunciosLocais.filter((a) => a.status === "ATIVO" && !apiIds.has(a.id));

  const preservarOrdemApi =
    apiRespondeu && Boolean(filtros.ordem && filtros.ordem !== "recentes");

  const combinados = [...apiItens, ...locaisAtivos]
    .map((a) => hidratarAnuncioComPerfil(a))
    .filter((a) => a.status === "ATIVO");

  const todos = preservarOrdemApi
    ? combinados
    : combinados.sort((a, b) => new Date(b.criadoEm).getTime() - new Date(a.criadoEm).getTime());

  const resultado = !MOCK_API ? todos : await Promise.all(
    todos.map(async (anuncio) => {
      try {
        const midias = await obterMidiasDoIndexedDB(anuncio.id);
        if (midias) {
          const fotos = midias.fotos && midias.fotos.length > 0 ? midias.fotos : anuncio.fotos;
          const imagemCapa = (fotos && fotos[0]) || anuncio.imagemUrl;
          return {
            ...anuncio,
            fotos,
            imagemUrl: imagemCapa,
            video: midias.video || anuncio.video,
          };
        }
      } catch {
        /* fallback seguro */
      }
      return anuncio;
    })
  );

  if (termoBusca && termoBusca.trim()) {
    return resultado.filter((a) => correspondeBuscaAnuncio(a, termoBusca));
  }

  return resultado;
}

export async function listarMeusAnuncios(vendedorId: string, idsDosPedidos: string[] = []): Promise<MarketplaceAd[]> {
  const session = getSession();
  if (!MOCK_API) {
    if (!session?.token || session.conta.id !== vendedorId) {
      throw new Error("Entre novamente para consultar seus anúncios.");
    }
    const itens = await apiListarAnunciosDono(session.token);
    return itens.map((item) => adaptarAnuncioDaApiParaFrontend(item));
  }
  const cacheLocal = carregarDoStorage();
  const anuncios = MOCK_API ? carregarDoStorage() : [];

  if (session?.token && session.conta.id === vendedorId) {
    const token = session.token;
    const idsCandidatos = new Set([
      ...idsDosPedidos,
      ...cacheLocal.filter((a) => a.vendedorId === vendedorId).map((a) => a.id),
    ]);
    try {
      for (let pagina = 1; ; pagina += 1) {
        const { itens, total } = await apiListarCatalogoPublico({ vendedorId, pagina, tamanho: 50 });
        for (const item of itens) idsCandidatos.add(String(item.id));
        if (!itens.length || pagina * 50 >= total) break;
      }
    } catch {
      // Anúncios conhecidos ainda podem ser consultados na rota do proprietário.
    }

    let alterouStorage = false;
    for (const id of idsCandidatos) {
      try {
        const apiAd = await apiObterAnuncioDono(id, token);
        if (apiAd.vendedorId !== vendedorId) continue;
        const index = anuncios.findIndex((a) => a.id === id);
        const adaptado = adaptarAnuncioDaApiParaFrontend(apiAd, anuncios[index]);
        if (index === -1) anuncios.unshift(adaptado);
        else anuncios[index] = adaptado;
        alterouStorage = true;
      } catch {
        // Preserva os anúncios locais que não puderam ser carregados.
      }
    }

    if (alterouStorage) salvarNoStorage(anuncios);
  }

  const hidratados = anuncios
    .filter((a) => a.vendedorId === vendedorId)
    .map((a) => hidratarAnuncioComPerfil(a))
    .sort((a, b) => new Date(b.criadoEm).getTime() - new Date(a.criadoEm).getTime());

  const resultado = await Promise.all(
    hidratados.map(async (anuncio) => {
      try {
        const midias = await obterMidiasDoIndexedDB(anuncio.id);
        if (midias) {
          const fotos = midias.fotos && midias.fotos.length > 0 ? midias.fotos : anuncio.fotos;
          const imagemCapa = (fotos && fotos[0]) || anuncio.imagemUrl;
          return {
            ...anuncio,
            fotos,
            imagemUrl: imagemCapa,
            video: midias.video || anuncio.video,
          };
        }
      } catch {
        /* fallback seguro */
      }
      return anuncio;
    })
  );

  return resultado;
}

export async function listarAnunciosPublicosProdutor(vendedorId: string): Promise<MarketplaceAd[]> {
  if (!MOCK_API) {
    const itens: MarketplaceAd[] = [];
    for (let pagina = 1; ; pagina += 1) {
      const resp = await apiListarCatalogoPublico({ vendedorId, pagina, tamanho: 50 });
      itens.push(...resp.itens.map((item) => adaptarAnuncioDaApiParaFrontend(item)));
      if (!resp.itens.length || pagina * 50 >= resp.total) break;
    }
    return itens;
  }
  const anuncios = MOCK_API ? carregarDoStorage() : [];
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(vendedorId);

  let apiItens: MarketplaceAd[] = [];
  if (isUuid) {
    try {
      const resp = await apiListarCatalogoPublico({ vendedorId, tamanho: 50 });
      if (Array.isArray(resp.itens)) {
        apiItens = resp.itens.map((item) => {
          const localMatch = anuncios.find((a) => a.id === String(item.id));
          const adaptado = adaptarAnuncioDaApiParaFrontend(
            { ...item, vendedorId: item.vendedorId || vendedorId },
            localMatch
          );
          return hidratarAnuncioComPerfil(adaptado);
        });
      }
    } catch {
      /* fallback local */
    }
  }

  const locais = (MOCK_API ? anuncios : [])
    .filter((a) => a.vendedorId === vendedorId && a.status === "ATIVO")
    .map((a) => hidratarAnuncioComPerfil(a));

  const mapa = new Map<string, MarketplaceAd>();
  for (const item of apiItens) {
    mapa.set(item.id, item);
  }
  for (const local of locais) {
    if (!mapa.has(local.id)) {
      mapa.set(local.id, local);
    }
  }

  const combinados = Array.from(mapa.values()).sort(
    (a, b) => new Date(b.criadoEm).getTime() - new Date(a.criadoEm).getTime()
  );

  const resultado = await Promise.all(
    combinados.map(async (anuncio) => {
      try {
        const midias = await obterMidiasDoIndexedDB(anuncio.id);
        if (midias) {
          const fotos = midias.fotos && midias.fotos.length > 0 ? midias.fotos : anuncio.fotos;
          const imagemCapa = (fotos && fotos[0]) || anuncio.imagemUrl;
          return {
            ...anuncio,
            fotos,
            imagemUrl: imagemCapa,
            video: midias.video || anuncio.video,
          };
        }
      } catch {
        /* fallback seguro */
      }
      return anuncio;
    })
  );

  return resultado;
}

export async function obterAnuncioPorId(id: string): Promise<MarketplaceAd | null> {
  if (!MOCK_API) {
    const session = getSession();
    if (session?.token) {
      try {
        return adaptarAnuncioDaApiParaFrontend(await apiObterAnuncioDono(id, session.token));
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status !== 403 && status !== 404) throw error;
        // O anuncio pode pertencer a outro vendedor; a rota publica decide a visibilidade.
      }
    }
    return adaptarAnuncioDaApiParaFrontend(await apiObterAnuncioPublico(id));
  }
  await new Promise((resolve) => setTimeout(resolve, 60));
  const anuncios = carregarDoStorage();
  const encontrado = anuncios.find((a) => a.id === id);

  const session = getSession();
  try {
    let apiAd: any = null;
    if (session?.token) {
      try {
        apiAd = await apiObterAnuncioDono(id, session.token);
      } catch {
        apiAd = await apiObterAnuncioPublico(id);
      }
    } else {
      apiAd = await apiObterAnuncioPublico(id);
    }

    if (apiAd) {
      const adaptado = adaptarAnuncioDaApiParaFrontend(apiAd, encontrado);
      if (!adaptado.vendedorId && session?.conta?.id) {
        if (encontrado?.vendedorId === session.conta.id) {
          adaptado.vendedorId = session.conta.id;
        }
      }
      return hidratarAnuncioComPerfil(adaptado);
    }
  } catch {
    /* fallback para storage local */
  }

  if (!encontrado) return null;
  const hidratado = hidratarAnuncioComPerfil(encontrado);

  try {
    const midias = await obterMidiasDoIndexedDB(id);
    if (midias) {
      if (midias.fotos && midias.fotos.length > 0) {
        hidratado.fotos = midias.fotos;
        hidratado.imagemUrl = midias.fotos[0];
      }
      if (midias.video) {
        hidratado.video = midias.video;
      }
    }
  } catch {
    /* fallback seguro */
  }

  return hidratado;
}

export async function obterPerfilProdutorPublico(vendedorId: string): Promise<PublicProducerProfile | null> {
  if (!MOCK_API) {
    const apiPerfil = await apiObterPerfilPublico(vendedorId, getSession()?.token);
    if (!apiPerfil.vendedor) return null;
    const vendedor = apiPerfil.vendedor;
    return {
      id: apiPerfil.id,
      nome: apiPerfil.nome,
      avatarUrl: apiPerfil.avatarUrl || undefined,
      farmName: vendedor.nomePropriedade || "",
      bio: vendedor.bio || "",
      city: vendedor.cidade || "",
      state: vendedor.uf || "",
      publicPhone: vendedor.telefoneComercial || "",
      categories: vendedor.categorias,
      hasOwnTransport: vendedor.possuiTransporte,
      transport: vendedor.possuiTransporte ? "own" : "buyer",
      hasVerifiedBadge: vendedor.seloVerificado,
      seloVerificado: vendedor.seloVerificado,
      reputacao: apiPerfil.reputacao ? {
        media: apiPerfil.reputacao.media ?? 0,
        total: apiPerfil.reputacao.totalAvaliacoes,
      } : undefined,
      avaliacoes: apiPerfil.avaliacoes,
    };
  }
  const session = getSession();
  const isCurrentUser = Boolean(session && session.conta.id === vendedorId);
  const anuncios = carregarDoStorage();
  const anuncioVendedor = anuncios.find((a) => a.vendedorId === vendedorId);
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(vendedorId);

  if (isUuid) {
    try {
      const apiPerfil = await apiObterPerfilPublico(vendedorId, session?.token);
      const localRaw = localStorage.getItem(`safradireta_mock_profile:${vendedorId}`);
      const parsedLocal = localRaw ? JSON.parse(localRaw) : null;
      const hasVerifiedBadge =
        apiPerfil.vendedor?.seloVerificado !== undefined
          ? Boolean(apiPerfil.vendedor.seloVerificado)
          : Boolean(obterSeloVerificadoProdutorExplicito(vendedorId));

      const avatarUrl =
        apiPerfil.avatarUrl ||
        parsedLocal?.account?.avatarUrl ||
        localStorage.getItem(`safradireta_avatar_${vendedorId}`) ||
        anuncioVendedor?.vendedorAvatar ||
        undefined;

      const bannerUrl =
        parsedLocal?.seller?.bannerUrl ||
        localStorage.getItem(`safradireta_farm_banner_${vendedorId}`) ||
        undefined;

      const rawPhone = apiPerfil.vendedor?.telefoneComercial || "";
      const digits = rawPhone.replace(/\D/g, "");
      const cleanDigits = digits.startsWith("55") && digits.length > 11 ? digits.slice(2) : digits;
      const formattedPhone =
        cleanDigits.length === 11
          ? `(${cleanDigits.slice(0, 2)}) ${cleanDigits.slice(2, 7)}-${cleanDigits.slice(7)}`
          : cleanDigits.length === 10
          ? `(${cleanDigits.slice(0, 2)}) ${cleanDigits.slice(2, 6)}-${cleanDigits.slice(6)}`
          : rawPhone;

      return {
        id: apiPerfil.id,
        reputacao: apiPerfil.reputacao ? {
          media: apiPerfil.reputacao.media ?? 0,
          total: apiPerfil.reputacao.totalAvaliacoes,
        } : undefined,
        avaliacoes: apiPerfil.avaliacoes,
        nome: apiPerfil.nome || "Produtor Rural",
        avatarUrl,
        bannerUrl,
        farmName:
          apiPerfil.vendedor?.nomePropriedade ||
          parsedLocal?.seller?.farmName ||
          anuncioVendedor?.farmName ||
          `Propriedade de ${apiPerfil.nome}`,
        bio:
          apiPerfil.vendedor?.bio ||
          parsedLocal?.seller?.bio ||
          "Produtor rural no SafraDireta.",
        city: apiPerfil.vendedor?.cidade || parsedLocal?.seller?.city || anuncioVendedor?.cidade || "",
        state: apiPerfil.vendedor?.uf || parsedLocal?.seller?.state || anuncioVendedor?.uf || "",
        publicPhone: formattedPhone,
        categories:
          apiPerfil.vendedor?.categorias && apiPerfil.vendedor.categorias.length > 0
            ? apiPerfil.vendedor.categorias
            : parsedLocal?.seller?.categories || [],
        hasOwnTransport: Boolean(apiPerfil.vendedor?.possuiTransporte),
        transport: apiPerfil.vendedor?.possuiTransporte ? "own" : "buyer",
        hasVerifiedBadge,
        seloVerificado: hasVerifiedBadge,
      };
    } catch {
      /* fallback local */
    }
  }

  try {
    const raw = localStorage.getItem(`safradireta_mock_profile:${vendedorId}`);
    const parsed = raw ? JSON.parse(raw) : null;

    if (parsed?.seller || parsed?.account || isCurrentUser || anuncioVendedor) {
      const avatarUrl =
        parsed?.account?.avatarUrl ||
        (isCurrentUser ? session?.avatarUrl : undefined) ||
        anuncioVendedor?.vendedorAvatar ||
        localStorage.getItem(`safradireta_avatar_${vendedorId}`) ||
        undefined;

      const nome =
        parsed?.account?.nome?.trim() ||
        (isCurrentUser && session ? session.conta.nome : undefined) ||
        anuncioVendedor?.vendedorNome ||
        "Produtor Rural";

      const rawPhone =
        parsed?.seller?.publicPhone ||
        parsed?.account?.telefone ||
        (isCurrentUser && session ? session.conta.telefone || "" : "") ||
        "";

      const digits = rawPhone.replace(/\D/g, "");
      const cleanDigits = digits.startsWith("55") && digits.length > 11 ? digits.slice(2) : digits;
      const formattedPhone =
        cleanDigits.length === 11
          ? `(${cleanDigits.slice(0, 2)}) ${cleanDigits.slice(2, 7)}-${cleanDigits.slice(7)}`
          : cleanDigits.length === 10
          ? `(${cleanDigits.slice(0, 2)}) ${cleanDigits.slice(2, 6)}-${cleanDigits.slice(6)}`
          : rawPhone;

      const farmName =
        parsed?.seller?.farmName?.trim() ||
        anuncioVendedor?.farmName ||
        `Fazenda ${nome}`;

      const bio =
        parsed?.seller?.bio?.trim() ||
        "Produtor rural habilitado no SafraDireta, dedicado à produção agropecuária de alta qualidade com procedência garantida.";

      const city =
        parsed?.seller?.city?.trim() ||
        parsed?.address?.cidade?.trim() ||
        anuncioVendedor?.cidade ||
        "Uberaba";

      const state =
        parsed?.seller?.state?.trim() ||
        parsed?.address?.uf?.trim() ||
        anuncioVendedor?.uf ||
        "MG";

      const bannerUrl =
        parsed?.seller?.bannerUrl ||
        localStorage.getItem(`safradireta_farm_banner_${vendedorId}`) ||
        undefined;

      const localBadge = obterSeloVerificadoProdutorExplicito(vendedorId);
      const hasVerifiedBadge =
        localBadge !== undefined
          ? localBadge
          : Boolean(parsed?.seller?.hasVerifiedBadge ?? anuncioVendedor?.hasVerifiedBadge);

      return {
        id: vendedorId,
        nome,
        avatarUrl,
        bannerUrl,
        farmName,
        bio,
        city,
        state,
        publicPhone: formattedPhone,
        categories:
          parsed?.seller?.categories && parsed.seller.categories.length > 0
            ? parsed.seller.categories
            : anuncioVendedor?.categoria === "GRAOS"
            ? ["Grãos e Café"]
            : ["Boi Gordo"],
        hasOwnTransport:
          parsed?.seller?.transport !== undefined
            ? parsed.seller.transport === "own"
            : Boolean(parsed?.seller?.hasOwnTransport ?? anuncioVendedor),
        transport:
          parsed?.seller?.transport === "own" || parsed?.seller?.transport === "buyer"
            ? parsed.seller.transport
            : parsed?.seller?.hasOwnTransport !== undefined
            ? parsed.seller.hasOwnTransport
              ? "own"
              : "buyer"
            : anuncioVendedor
            ? "own"
            : "buyer",
        hasVerifiedBadge,
        seloVerificado: hasVerifiedBadge,
      };
    }
  } catch {
    /* fallback para anúncios */
  }

  if (anuncioVendedor) {
    const avatarUrl =
      anuncioVendedor.vendedorAvatar ||
      (isCurrentUser ? session?.avatarUrl : undefined) ||
      localStorage.getItem(`safradireta_avatar_${vendedorId}`) ||
      undefined;

    const bannerUrl =
      localStorage.getItem(`safradireta_farm_banner_${vendedorId}`) ||
      undefined;

    const localBadge = obterSeloVerificadoProdutorExplicito(vendedorId);
    const hasVerifiedBadge =
      localBadge !== undefined ? localBadge : Boolean(anuncioVendedor.hasVerifiedBadge);

    return {
      id: vendedorId,
      nome: anuncioVendedor.vendedorNome,
      avatarUrl,
      bannerUrl,
      farmName: anuncioVendedor.farmName,
      bio: "Produtor rural habilitado no SafraDireta, dedicado à produção agropecuária de alta qualidade com procedência garantida.",
      city: anuncioVendedor.cidade,
      state: anuncioVendedor.uf,
      publicPhone: isCurrentUser && session?.conta.telefone ? session.conta.telefone : "",
      categories: anuncioVendedor.categoria === "GRAOS" ? ["Grãos e Café"] : ["Boi Gordo"],
      hasOwnTransport: true,
      transport: "own",
      hasVerifiedBadge,
      seloVerificado: hasVerifiedBadge,
    };
  }

  return null;
}

export interface PublicProducerListItem extends PublicProducerProfile {
  totalAnunciosAtivos: number;
}

export async function listarTodosProdutoresPublicos(): Promise<PublicProducerListItem[]> {
  await new Promise((resolve) => setTimeout(resolve, 60));

  const session = getSession();
  let todosAnuncios = MOCK_API ? carregarDoStorage() : [];
  try {
    const ativos: MarketplaceAd[] = [];
    for (let pagina = 1; ; pagina += 1) {
      const { itens, total } = await apiListarCatalogoPublico({ pagina, tamanho: 50 });
      ativos.push(...itens.map((item) => adaptarAnuncioDaApiParaFrontend(item)));
      if (!itens.length || pagina * 50 >= total) break;
    }

    const semVendedor = ativos.filter((a) => !a.vendedorId && a.id);
    if (semVendedor.length > 0) {
      const detalhes = await Promise.allSettled(
        semVendedor.map((a) => apiObterAnuncioPublico(a.id))
      );
      const vendedorPorAnuncio = new Map<string, string>();
      detalhes.forEach((res, idx) => {
        if (res.status === "fulfilled" && res.value) {
          const vid = String(res.value.vendedor?.id || res.value.vendedorId || "");
          if (vid) {
            vendedorPorAnuncio.set(semVendedor[idx].id, vid);
          }
        }
      });
      todosAnuncios = ativos.map((a) => {
        const resolvedId = a.vendedorId || vendedorPorAnuncio.get(a.id) || "";
        return resolvedId === a.vendedorId ? a : { ...a, vendedorId: resolvedId };
      });
    } else {
      todosAnuncios = ativos;
    }
  } catch (error) {
    if (!MOCK_API) throw error;
  }
  const produtoresAdmin = MOCK_API ? listarProdutoresAdmin() : [];

  // Mapeia contagem de anúncios ativos por vendedorId
  const anunciosAtivosPorVendedor = new Map<string, number>();
  todosAnuncios.forEach((a) => {
    if (a.status === "ATIVO") {
      anunciosAtivosPorVendedor.set(a.vendedorId, (anunciosAtivosPorVendedor.get(a.vendedorId) || 0) + 1);
    }
  });

  // Reúne todos os IDs potenciais de produtores habilitados (filtrando banidos/suspensos e contas estritamente compradoras)
  const idsProdutores = new Set<string>();

  // 1. Produtores do adminStorage que estão HABILITADO
  produtoresAdmin.forEach((p) => {
    if (p.estado === "HABILITADO" && !BUYER_ONLY_ACCOUNT_IDS.has(p.id)) {
      idsProdutores.add(p.id);
    }
  });

  // 2. Vendedores que possuem anúncios (se não estiverem suspensos/banidos)
  todosAnuncios.forEach((a) => {
    if (a.vendedorId && !BUYER_ONLY_ACCOUNT_IDS.has(a.vendedorId)) {
      const reg = produtoresAdmin.find((p) => p.id === a.vendedorId);
      if (!reg || reg.estado === "HABILITADO") {
        idsProdutores.add(a.vendedorId);
      }
    }
  });

  // 3. Usuário logado se for vendedor habilitado
  if (MOCK_API &&
    session &&
    session.conta.tipo !== "ADMIN" &&
    !BUYER_ONLY_ACCOUNT_IDS.has(session.conta.id) &&
    session.vendedorEstado === "HABILITADO"
  ) {
    idsProdutores.add(session.conta.id);
  }

  const lista: PublicProducerListItem[] = [];

  for (const id of idsProdutores) {
    const perfil = await obterPerfilProdutorPublico(id);
    if (perfil) {
      lista.push({
        ...perfil,
        totalAnunciosAtivos: anunciosAtivosPorVendedor.get(id) || 0,
      });
    }
  }

  // Ordena prioritariamente por quem tem mais anúncios ativos, depois pelo nome da fazenda
  lista.sort((a, b) => {
    if (b.totalAnunciosAtivos !== a.totalAnunciosAtivos) {
      return b.totalAnunciosAtivos - a.totalAnunciosAtivos;
    }
    return a.farmName.localeCompare(b.farmName);
  });

  return lista;
}

function resolverDadosProdutorSessao(
  session: Session,
  farmNameParam?: string
): { resolvedFarmName: string; avatarPersistivel?: string } {
  let resolvedFarmName = farmNameParam?.trim();
  let resolvedAvatar = session.avatarUrl;

  try {
    const rawProfile = localStorage.getItem(`safradireta_mock_profile:${session.conta.id}`);
    if (rawProfile) {
      const parsed = JSON.parse(rawProfile);
      if (!resolvedFarmName && parsed?.seller?.farmName) {
        resolvedFarmName = parsed.seller.farmName.trim();
      }
      if (!resolvedAvatar && parsed?.account?.avatarUrl) {
        resolvedAvatar = parsed.account.avatarUrl;
      }
    }
    if (!resolvedAvatar) {
      resolvedAvatar =
        localStorage.getItem(`safradireta_avatar_${session.conta.id}`) ||
        undefined;
    }
  } catch {
    /* ignore */
  }

  if (!resolvedFarmName) {
    resolvedFarmName = `Fazenda ${session.conta.nome}`;
  }

  const avatarPersistivel = isDataOrLargeUrl(resolvedAvatar) ? undefined : resolvedAvatar;
  return { resolvedFarmName, avatarPersistivel };
}

export async function criarAnuncioAnimal(
  input: CreateAnimalAdInput,
  session: Session,
  farmNameParam?: string
): Promise<AnimalLotAd> {
  if (!MOCK_API && input.documentos?.length) {
    throw new Error("A publicação com documentos ainda não está disponível no servidor.");
  }
  await new Promise((resolve) => setTimeout(resolve, 150));
  const anuncios = carregarDoStorage();

  const cabecas = Math.max(1, Math.floor(input.quantidadeCabecas));
  const pesoVivoPorCabeca = Math.max(1, input.pesoMedioKg);
  const pesoArrobaPorCabeca = Number((pesoVivoPorCabeca / 30).toFixed(2));

  const pesoTotalKg = Number((pesoVivoPorCabeca * cabecas).toFixed(2));
  const pesoTotalArroba = Number((pesoTotalKg / 30).toFixed(2));

  let precoTotal = 0;
  if (input.pricingMode === "PER_HEAD" && input.precoPorCabeca) {
    precoTotal = Number((input.precoPorCabeca * cabecas).toFixed(2));
  } else if (input.precoTotal) {
    precoTotal = Number(input.precoTotal.toFixed(2));
  }

  const precoPorCabeca = Number((precoTotal / cabecas).toFixed(2));
  const precoPorArroba = pesoTotalArroba > 0 ? Number((precoTotal / pesoTotalArroba).toFixed(2)) : 0;

  const { resolvedFarmName, avatarPersistivel } = resolverDadosProdutorSessao(session, farmNameParam);
  let finalId = `lote-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;

  if (session?.token) {
    try {
      const payload = payloadAnimalParaBackend(input);
      const apiResp = await apiCriarAnuncioBackend(payload, session.token);
      if (!apiResp?.id) throw new Error("O backend não retornou o ID do anúncio criado.");
      finalId = String(apiResp.id);

      if (input.fotos && input.fotos.length > 0) {
        for (let i = 0; i < input.fotos.length; i++) {
          const foto = input.fotos[i];
          const blob = converterDataUrlParaBlob(foto);
          if (blob) {
            await apiUploadMidiaBackend(finalId, blob, `foto_${i + 1}.jpg`, session.token);
          }
        }
      }

      if (input.video?.tipo === "UPLOAD" && input.video.fileBlob) {
        await apiUploadMidiaBackend(
          finalId,
          input.video.fileBlob,
          input.video.fileName || "video.mp4",
          session.token
        );
      }
    } catch (apiErr) {
      if (!MOCK_API) throw apiErr;
      console.warn("Aviso: criação na API falhou, utilizando fallback local de desenvolvimento:", apiErr);
    }
  } else if (!MOCK_API) {
    throw new Error("Sua sessão não está conectada ao backend. Entre novamente antes de publicar.");
  }

  if (!MOCK_API) {
    return adaptarAnuncioDaApiParaFrontend(await apiObterAnuncioDono(finalId, session.token)) as AnimalLotAd;
  }

  const fotos = input.fotos && input.fotos.length > 0 ? input.fotos : [defaultFarmImage];
  const imagemCapa = fotos[0] || defaultFarmImage;

  // Persiste fotos completas e mídias no IndexedDB
  await salvarMidiasNoIndexedDB(finalId, fotos, input.video);

  const novoAnuncio: AnimalLotAd = {
    id: finalId,
    vendedorId: session.conta.id,
    vendedorNome: session.conta.nome,
    vendedorAvatar: avatarPersistivel,
    farmName: resolvedFarmName,
    titulo: input.titulo.trim(),
    descricao: input.descricao?.trim() || undefined,
    categoria: "ANIMAL",
    especie: input.especie,
    raca: input.raca.trim(),
    quantidadeCabecas: cabecas,
    finalidade: input.finalidade,
    idadeMeses: input.idadeMeses ? Number(input.idadeMeses) : undefined,
    pesoMedioKg: pesoVivoPorCabeca,
    pesoMedioArroba: pesoArrobaPorCabeca,
    pesoTotalKg,
    pesoTotalArroba,
    precoTotal,
    precoPorCabeca,
    precoPorArroba,
    cidade: input.cidade.trim(),
    uf: input.uf.trim().toUpperCase(),
    regiaoAproximada: input.regiaoAproximada?.trim() || undefined,
    fotos,
    video: input.video,
    documentos: input.documentos && input.documentos.length > 0 ? input.documentos : undefined,
    imagemUrl: imagemCapa,
    criadoEm: new Date().toISOString(),
    status: "ATIVO",
    seloVerificado: true,
  };

  if (MOCK_API) {
    const atualizados = [novoAnuncio, ...anuncios];
    const salvou = salvarNoStorage(atualizados);
    if (!salvou) {
      throw new Error("Não foi possível persistir o anúncio no armazenamento local do navegador.");
    }
  }

  return hidratarAnuncioComPerfil(novoAnuncio);
}

export async function criarAnuncioGraos(
  input: CreateGrainAdInput,
  session: Session,
  farmNameParam?: string
): Promise<GrainLotAd> {
  if (!MOCK_API && input.documentos?.length) {
    throw new Error("A publicação com documentos ainda não está disponível no servidor.");
  }
  await new Promise((resolve) => setTimeout(resolve, 150));
  const anuncios = carregarDoStorage();

  const quantidadeSacas = Math.max(1, Math.round(input.quantidadeSacas));
  const pesoTotalKg = Number((quantidadeSacas * 60).toFixed(2));
  const pesoTotalToneladas = Number(
    (input.pesoTotalToneladas > 0 ? input.pesoTotalToneladas : pesoTotalKg / 1000).toFixed(2)
  );

  let precoTotal = 0;
  if (input.pricingMode === "PER_SACK" && input.precoPorSaca) {
    precoTotal = Number((input.precoPorSaca * quantidadeSacas).toFixed(2));
  } else if (input.precoTotal) {
    precoTotal = Number(input.precoTotal.toFixed(2));
  }

  const precoPorSaca = Number((precoTotal / quantidadeSacas).toFixed(2));
  const precoPorTonelada = pesoTotalToneladas > 0 ? Number((precoTotal / pesoTotalToneladas).toFixed(2)) : 0;

  let tagPrincipal = GRAIN_CROP_LABELS[input.cultura];
  let tagSecundaria = input.subtipo.trim().slice(0, 30);

  if (input.cultura === "OUTRO") {
    tagPrincipal = "Outro";
    tagSecundaria = (input.culturaPersonalizada || input.subtipo || "Grão").trim().slice(0, 30);
  } else {
    const listaSubtipos = GRAIN_SUBTYPES[input.cultura];
    const match = listaSubtipos.find((item) => item.value === input.subtipo);
    if (match && match.value !== "OUTRO") {
      tagSecundaria = match.shortTag;
    }
  }

  const { resolvedFarmName, avatarPersistivel } = resolverDadosProdutorSessao(session, farmNameParam);
  let finalId = `safra-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 6)}`;

  if (session?.token) {
    try {
      const payload = payloadGraosParaBackend(input);
      const apiResp = await apiCriarAnuncioBackend(payload, session.token);
      if (!apiResp?.id) throw new Error("O backend não retornou o ID do anúncio criado.");
      finalId = String(apiResp.id);

      if (input.fotos && input.fotos.length > 0) {
        for (let i = 0; i < input.fotos.length; i++) {
          const foto = input.fotos[i];
          const blob = converterDataUrlParaBlob(foto);
          if (blob) {
            await apiUploadMidiaBackend(finalId, blob, `foto_${i + 1}.jpg`, session.token);
          }
        }
      }

      if (input.video?.tipo === "UPLOAD" && input.video.fileBlob) {
        await apiUploadMidiaBackend(
          finalId,
          input.video.fileBlob,
          input.video.fileName || "video.mp4",
          session.token
        );
      }
    } catch (apiErr) {
      if (!MOCK_API) throw apiErr;
      console.warn("Aviso: criação na API falhou, utilizando fallback local de desenvolvimento:", apiErr);
    }
  } else if (!MOCK_API) {
    throw new Error("Sua sessão não está conectada ao backend. Entre novamente antes de publicar.");
  }

  if (!MOCK_API) {
    return adaptarAnuncioDaApiParaFrontend(await apiObterAnuncioDono(finalId, session.token)) as GrainLotAd;
  }

  const fotos = input.fotos && input.fotos.length > 0 ? input.fotos : [harvestSunsetImage];
  const imagemCapa = fotos[0] || harvestSunsetImage;

  // Persiste fotos completas e mídias no IndexedDB
  await salvarMidiasNoIndexedDB(finalId, fotos, input.video);

  const novoAnuncio: GrainLotAd = {
    id: finalId,
    vendedorId: session.conta.id,
    vendedorNome: session.conta.nome,
    vendedorAvatar: avatarPersistivel,
    farmName: resolvedFarmName,
    titulo: input.titulo.trim(),
    descricao: input.descricao?.trim() || undefined,
    categoria: "GRAOS",
    cultura: input.cultura,
    culturaPersonalizada: input.culturaPersonalizada?.trim().slice(0, 30) || undefined,
    subtipo: input.subtipo.trim(),
    tagPrincipal,
    tagSecundaria,
    safra: input.safra,
    embalagem: input.embalagem,
    umidadePercentual:
      typeof input.umidadePercentual === "number" && input.umidadePercentual > 0
        ? Number(input.umidadePercentual.toFixed(1))
        : 13.5,
    laudoTecnico: input.laudoTecnico,
    quantidadeSacas,
    pesoTotalToneladas,
    pesoTotalKg,
    precoTotal,
    precoPorSaca,
    precoPorTonelada,
    cidade: input.cidade.trim(),
    uf: input.uf.trim().toUpperCase(),
    regiaoAproximada: input.regiaoAproximada?.trim() || undefined,
    fotos,
    video: input.video,
    documentos: input.documentos && input.documentos.length > 0 ? input.documentos : undefined,
    imagemUrl: imagemCapa,
    criadoEm: new Date().toISOString(),
    status: "ATIVO",
    seloVerificado: true,
  };

  if (MOCK_API) {
    const atualizados = [novoAnuncio, ...anuncios];
    const salvou = salvarNoStorage(atualizados);
    if (!salvou) {
      throw new Error("Não foi possível persistir o anúncio no armazenamento local do navegador.");
    }
  }

  return hidratarAnuncioComPerfil(novoAnuncio);
}

export async function atualizarAnuncio(
  id: string,
  input: UpdateAdInput,
  session: Session
): Promise<MarketplaceAd> {
  await new Promise((resolve) => setTimeout(resolve, 150));
  const anuncios = MOCK_API ? carregarDoStorage() : [];
  let index = anuncios.findIndex((a) => a.id === id);
  if (index === -1) {
    if (session?.token) {
      try {
        const apiAd = await apiObterAnuncioDono(id, session.token);
        if (apiAd) {
          const adaptado = adaptarAnuncioDaApiParaFrontend(apiAd);
          anuncios.push(adaptado);
          index = anuncios.length - 1;
        }
      } catch (error) {
        if (!MOCK_API) throw error;
      }
    }
  }
  if (index === -1) {
    throw new Error("Anúncio não localizado no sistema.");
  }

  const existente = anuncios[index];
  if (existente.vendedorId !== session.conta.id) {
    throw new Error("Acesso não autorizado para editar este anúncio.");
  }

  if (existente.status === "VENDIDO" || existente.status === "CANCELADO") {
    throw new Error("Lotes encerrados (vendidos ou cancelados) não podem ser editados.");
  }

  const fotosAlteradas = input.fotos !== undefined &&
    JSON.stringify(input.fotos) !== JSON.stringify(existente.fotos || []);
  const videoAlterado = input.video !== undefined &&
    JSON.stringify(input.video) !== JSON.stringify(existente.video);
  if (!MOCK_API && (fotosAlteradas || videoAlterado || Boolean(input.documentos?.length))) {
    throw new Error("A edição de mídias e documentos ainda não está disponível no servidor.");
  }

  if (session?.token) {
    try {
      let payloadApi: Record<string, any> = {};
      if (existente.categoria === "ANIMAL") {
        const inputAnimal = input as Partial<CreateAnimalAdInput>;
        payloadApi = {
          titulo: inputAnimal.titulo ? inputAnimal.titulo.trim() : undefined,
          descricao: inputAnimal.descricao !== undefined ? inputAnimal.descricao?.trim() : undefined,
          cidade: inputAnimal.cidade ? inputAnimal.cidade.trim() : undefined,
          uf: inputAnimal.uf ? inputAnimal.uf.trim().toUpperCase() : undefined,
          quantidadeCabecas: inputAnimal.quantidadeCabecas,
          pesoMedioKg: inputAnimal.pesoMedioKg,
          idadeMeses: inputAnimal.idadeMeses ? Number(inputAnimal.idadeMeses) : undefined,
          pricingMode: inputAnimal.pricingMode,
          precoTotal: inputAnimal.precoTotal,
          precoPorCabeca: inputAnimal.precoPorCabeca,
        };
      } else {
        const inputGraos = input as Partial<CreateGrainAdInput>;
        payloadApi = {
          titulo: inputGraos.titulo ? inputGraos.titulo.trim() : undefined,
          descricao: inputGraos.descricao !== undefined ? inputGraos.descricao?.trim() : undefined,
          cidade: inputGraos.cidade ? inputGraos.cidade.trim() : undefined,
          uf: inputGraos.uf ? inputGraos.uf.trim().toUpperCase() : undefined,
          quantidadeSacas: inputGraos.quantidadeSacas,
          embalagem: inputGraos.embalagem,
          umidadePercentual: inputGraos.umidadePercentual,
          laudoTecnico: inputGraos.laudoTecnico,
          pricingMode: inputGraos.pricingMode,
          precoTotal: inputGraos.precoTotal,
          precoPorSaca: inputGraos.precoPorSaca,
        };
      }
      Object.keys(payloadApi).forEach((k) => payloadApi[k] === undefined && delete payloadApi[k]);
      if (Object.keys(payloadApi).length > 0) {
        await apiEditarAnuncioBackend(id, payloadApi, session.token);
      }
    } catch (apiErr) {
      if (!MOCK_API) throw apiErr;
      console.warn("Aviso: atualização na API falhou, atualizando localmente:", apiErr);
    }
  }

  if (!MOCK_API) {
    return adaptarAnuncioDaApiParaFrontend(await apiObterAnuncioDono(id, session.token));
  }

  const agora = new Date().toISOString();
  const proximoStatus =
    existente.status === "PAUSADO_MODERACAO" ? "EM_REVISAO" : existente.status;

  if (existente.categoria === "ANIMAL") {
    const inputAnimal = input as Partial<CreateAnimalAdInput>;
    const cabecas =
      typeof inputAnimal.quantidadeCabecas === "number" && inputAnimal.quantidadeCabecas > 0
        ? Math.floor(inputAnimal.quantidadeCabecas)
        : existente.quantidadeCabecas;

    const pesoVivoPorCabeca =
      typeof inputAnimal.pesoMedioKg === "number" && inputAnimal.pesoMedioKg > 0
        ? inputAnimal.pesoMedioKg
        : existente.pesoMedioKg;

    const pesoArrobaPorCabeca = Number((pesoVivoPorCabeca / 30).toFixed(2));
    const pesoTotalKg = Number((pesoVivoPorCabeca * cabecas).toFixed(2));
    const pesoTotalArroba = Number((pesoTotalKg / 30).toFixed(2));

    let precoTotal = existente.precoTotal;
    if (inputAnimal.pricingMode === "PER_HEAD" && typeof inputAnimal.precoPorCabeca === "number" && inputAnimal.precoPorCabeca > 0) {
      precoTotal = Number((inputAnimal.precoPorCabeca * cabecas).toFixed(2));
    } else if (typeof inputAnimal.precoTotal === "number" && inputAnimal.precoTotal > 0) {
      precoTotal = Number(inputAnimal.precoTotal.toFixed(2));
    }

    const precoPorCabeca = Number((precoTotal / cabecas).toFixed(2));
    const precoPorArroba = pesoTotalArroba > 0 ? Number((precoTotal / pesoTotalArroba).toFixed(2)) : 0;

    const fotos =
      inputAnimal.fotos !== undefined
        ? inputAnimal.fotos.length > 0
          ? inputAnimal.fotos
          : [defaultFarmImage]
        : existente.fotos || [defaultFarmImage];
    const imagemCapa = fotos[0] || defaultFarmImage;
    const video = inputAnimal.video !== undefined ? inputAnimal.video : existente.video;

    await salvarMidiasNoIndexedDB(id, fotos, video);

    const anuncioAtualizado: AnimalLotAd = {
      ...existente,
      titulo: inputAnimal.titulo ? inputAnimal.titulo.trim() : existente.titulo,
      descricao:
        inputAnimal.descricao !== undefined
          ? inputAnimal.descricao?.trim() || undefined
          : existente.descricao,
      raca: existente.raca,
      quantidadeCabecas: cabecas,
      finalidade: inputAnimal.finalidade ?? existente.finalidade,
      idadeMeses:
        inputAnimal.idadeMeses !== undefined
          ? inputAnimal.idadeMeses
            ? Number(inputAnimal.idadeMeses)
            : undefined
          : existente.idadeMeses,
      pesoMedioKg: pesoVivoPorCabeca,
      pesoMedioArroba: pesoArrobaPorCabeca,
      pesoTotalKg,
      pesoTotalArroba,
      precoTotal,
      precoPorCabeca,
      precoPorArroba,
      cidade: inputAnimal.cidade ? inputAnimal.cidade.trim() : existente.cidade,
      uf: inputAnimal.uf ? inputAnimal.uf.trim().toUpperCase() : existente.uf,
      regiaoAproximada:
        inputAnimal.regiaoAproximada !== undefined
          ? inputAnimal.regiaoAproximada.trim() || undefined
          : (existente as AnimalLotAd).regiaoAproximada,
      fotos,
      video,
      documentos:
        inputAnimal.documentos !== undefined ? inputAnimal.documentos : existente.documentos,
      imagemUrl: imagemCapa,
      status: proximoStatus,
      atualizadoEm: agora,
    };

    anuncios[index] = anuncioAtualizado;
    const salvou = salvarNoStorage(anuncios);
    if (!salvou) {
      throw new Error("Não foi possível persistir o anúncio atualizado no armazenamento local.");
    }

    return hidratarAnuncioComPerfil(anuncioAtualizado);
  } else {
    // GRAOS
    const inputGraos = input as Partial<CreateGrainAdInput>;
    const quantidadeSacas =
      typeof inputGraos.quantidadeSacas === "number" && inputGraos.quantidadeSacas > 0
        ? Math.floor(inputGraos.quantidadeSacas)
        : existente.quantidadeSacas;

    const pesoTotalKg = Number((quantidadeSacas * 60).toFixed(2));
    const pesoTotalToneladas = Number((pesoTotalKg / 1000).toFixed(2));

    let precoTotal = existente.precoTotal;
    if (inputGraos.pricingMode === "PER_SACK" && typeof inputGraos.precoPorSaca === "number" && inputGraos.precoPorSaca > 0) {
      precoTotal = Number((inputGraos.precoPorSaca * quantidadeSacas).toFixed(2));
    } else if (typeof inputGraos.precoTotal === "number" && inputGraos.precoTotal > 0) {
      precoTotal = Number(inputGraos.precoTotal.toFixed(2));
    }

    const precoPorSaca = Number((precoTotal / quantidadeSacas).toFixed(2));
    const precoPorTonelada =
      pesoTotalToneladas > 0 ? Number((precoTotal / pesoTotalToneladas).toFixed(2)) : 0;

    const subtipo = existente.subtipo;
    const tagSecundaria = existente.tagSecundaria;

    const fotos =
      inputGraos.fotos !== undefined
        ? inputGraos.fotos.length > 0
          ? inputGraos.fotos
          : [harvestSunsetImage]
        : existente.fotos || [harvestSunsetImage];
    const imagemCapa = fotos[0] || harvestSunsetImage;
    const video = inputGraos.video !== undefined ? inputGraos.video : existente.video;

    await salvarMidiasNoIndexedDB(id, fotos, video);

    const anuncioAtualizado: GrainLotAd = {
      ...existente,
      titulo: inputGraos.titulo ? inputGraos.titulo.trim() : existente.titulo,
      descricao:
        inputGraos.descricao !== undefined
          ? inputGraos.descricao?.trim() || undefined
          : existente.descricao,
      culturaPersonalizada: existente.culturaPersonalizada,
      subtipo,
      tagSecundaria,
      safra: existente.safra,
      embalagem: inputGraos.embalagem ?? existente.embalagem,
      umidadePercentual:
        typeof inputGraos.umidadePercentual === "number" && inputGraos.umidadePercentual > 0
          ? Number(inputGraos.umidadePercentual.toFixed(1))
          : existente.umidadePercentual,
      laudoTecnico:
        inputGraos.laudoTecnico !== undefined ? inputGraos.laudoTecnico : existente.laudoTecnico,
      quantidadeSacas,
      pesoTotalToneladas,
      pesoTotalKg,
      precoTotal,
      precoPorSaca,
      precoPorTonelada,
      cidade: inputGraos.cidade ? inputGraos.cidade.trim() : existente.cidade,
      uf: inputGraos.uf ? inputGraos.uf.trim().toUpperCase() : existente.uf,
      regiaoAproximada:
        inputGraos.regiaoAproximada !== undefined
          ? inputGraos.regiaoAproximada.trim() || undefined
          : (existente as GrainLotAd).regiaoAproximada,
      fotos,
      video,
      documentos:
        inputGraos.documentos !== undefined ? inputGraos.documentos : existente.documentos,
      imagemUrl: imagemCapa,
      status: proximoStatus,
      atualizadoEm: agora,
    };

    anuncios[index] = anuncioAtualizado;
    const salvou = salvarNoStorage(anuncios);
    if (!salvou) {
      throw new Error("Não foi possível persistir o anúncio atualizado no armazenamento local.");
    }

    return hidratarAnuncioComPerfil(anuncioAtualizado);
  }
}

export async function alternarStatusAnuncio(
  id: string,
  novoStatus: "ATIVO" | "PAUSADO",
  session: Session
): Promise<MarketplaceAd> {
  if (!MOCK_API) {
    if (!session.token) throw new Error("Entre novamente para alterar o anúncio.");
    if (novoStatus === "PAUSADO") await apiPausarAnuncioBackend(id, session.token);
    else await apiReativarAnuncioBackend(id, session.token);
    return adaptarAnuncioDaApiParaFrontend(await apiObterAnuncioDono(id, session.token));
  }
  await new Promise((resolve) => setTimeout(resolve, 100));
  const anuncios = carregarDoStorage();
  let index = anuncios.findIndex((a) => a.id === id);
  if (index === -1) {
    if (session?.token) {
      try {
        const apiAd = await apiObterAnuncioDono(id, session.token);
        if (apiAd) {
          const adaptado = adaptarAnuncioDaApiParaFrontend(apiAd);
          anuncios.push(adaptado);
          index = anuncios.length - 1;
        }
      } catch {
        /* fallback */
      }
    }
  }
  if (index === -1) {
    throw new Error("Anúncio não localizado no sistema.");
  }

  const existente = anuncios[index];
  if (existente.vendedorId !== session.conta.id && session.conta.tipo !== "ADMIN") {
    throw new Error("Acesso não autorizado para alterar o status deste anúncio.");
  }

  if (existente.status === "VENDIDO" || existente.status === "CANCELADO") {
    throw new Error("Lotes encerrados são definitivos e não podem ser reativados ou pausados.");
  }

  if (
    session.conta.tipo !== "ADMIN" &&
    (existente.status === "PAUSADO_MODERACAO" ||
      existente.status === "EM_REVISAO" ||
      existente.status === "BLOQUEADO_MODERACAO")
  ) {
    throw new Error(
      "Este lote está sob moderação administrativa e não pode ser reativado diretamente."
    );
  }

  if (session?.token) {
    try {
      if (novoStatus === "PAUSADO") {
        await apiPausarAnuncioBackend(id, session.token);
      } else if (novoStatus === "ATIVO") {
        await apiReativarAnuncioBackend(id, session.token);
      }
    } catch (apiErr) {
      console.warn("Aviso: alternar status na API falhou, atualizando localmente:", apiErr);
    }
  }

  const agora = new Date().toISOString();
  const anuncioAtualizado: MarketplaceAd = {
    ...existente,
    status: novoStatus,
    atualizadoEm: agora,
  };

  anuncios[index] = anuncioAtualizado;
  const salvou = salvarNoStorage(anuncios);
  if (!salvou) {
    throw new Error("Não foi possível atualizar o status do anúncio no armazenamento local.");
  }

  if (novoStatus === "PAUSADO") {
    notificarFavoritadoresPorMudancaStatus(
      id,
      anuncioAtualizado.titulo,
      anuncioAtualizado.vendedorId,
      "PAUSADO"
    );
  }

  const hidratado = hidratarAnuncioComPerfil(anuncioAtualizado);
  try {
    const midias = await obterMidiasDoIndexedDB(id);
    if (midias) {
      if (midias.fotos && midias.fotos.length > 0) {
        hidratado.fotos = midias.fotos;
        hidratado.imagemUrl = midias.fotos[0];
      }
      if (midias.video) {
        hidratado.video = midias.video;
      }
    }
  } catch {
    /* fallback seguro */
  }

  return hidratado;
}

export async function encerrarAnuncio(
  id: string,
  payload: EncerramentoAnuncioPayload,
  session: Session
): Promise<MarketplaceAd> {
  if (!MOCK_API) {
    if (!session.token) throw new Error("Entre novamente para encerrar o anúncio.");
    await apiEncerrarAnuncioBackend(id, payload, session.token);
    return adaptarAnuncioDaApiParaFrontend(await apiObterAnuncioDono(id, session.token));
  }
  await new Promise((resolve) => setTimeout(resolve, 120));
  const anuncios = carregarDoStorage();
  let index = anuncios.findIndex((a) => a.id === id);
  if (index === -1) {
    if (session?.token) {
      try {
        const apiAd = await apiObterAnuncioDono(id, session.token);
        if (apiAd) {
          const adaptado = adaptarAnuncioDaApiParaFrontend(apiAd);
          anuncios.push(adaptado);
          index = anuncios.length - 1;
        }
      } catch {
        /* fallback */
      }
    }
  }
  if (index === -1) {
    throw new Error("Anúncio não localizado no sistema.");
  }

  const existente = anuncios[index];
  if (existente.vendedorId !== session.conta.id && session.conta.tipo !== "ADMIN") {
    throw new Error("Acesso não autorizado para encerrar este anúncio.");
  }

  if (existente.status === "VENDIDO" || existente.status === "CANCELADO") {
    throw new Error("Este anúncio já foi formalmente encerrado e seu estado é definitivo.");
  }

  if (
    existente.status !== "ATIVO" &&
    existente.status !== "PAUSADO" &&
    session.conta.tipo !== "ADMIN"
  ) {
    throw new Error("Apenas anúncios ativos ou pausados podem ser encerrados.");
  }

  if (session?.token) {
    try {
      await apiEncerrarAnuncioBackend(id, payload, session.token);
    } catch (apiErr) {
      console.warn("Aviso: encerramento na API backend falhou, prosseguindo com mock local:", apiErr);
      if (session.token && !session.token.startsWith("admin-") && !session.token.startsWith("mock-")) {
        throw apiErr;
      }
    }
  }

  const agora = new Date().toISOString();

  // Se solicitado pelo produtor, desvincula os documentos do lote
  let docsAtualizados = existente.documentos;
  if (payload.desvincularDocumentos) {
    docsAtualizados = undefined;
    try {
      await removerDocumentosDoAnuncioNoIndexedDB(id);
    } catch {
      /* ignore */
    }
  }

  // Revoga acessos concedidos e cancela solicitações pendentes (LGPD)
  try {
    await revogarAcessosAoEncerrarAnuncio(id);
  } catch (err) {
    console.warn("Aviso ao revogar acessos a documentos do lote encerrado:", err);
  }

  const anuncioAtualizado: MarketplaceAd = {
    ...existente,
    status: payload.tipo,
    encerradoEm: agora,
    motivoEncerramento: payload.motivo,
    observacoesEncerramento: payload.observacoes?.trim() || undefined,
    documentos: docsAtualizados,
    atualizadoEm: agora,
  };

  anuncios[index] = anuncioAtualizado;
  const salvou = salvarNoStorage(anuncios);
  if (!salvou) {
    throw new Error("Não foi possível persistir o encerramento do anúncio no armazenamento local.");
  }

  notificarFavoritadoresPorMudancaStatus(
    id,
    anuncioAtualizado.titulo,
    anuncioAtualizado.vendedorId,
    payload.tipo
  );

  const hidratado = hidratarAnuncioComPerfil(anuncioAtualizado);
  try {
    const midias = await obterMidiasDoIndexedDB(id);
    if (midias) {
      if (midias.fotos && midias.fotos.length > 0) {
        hidratado.fotos = midias.fotos;
        hidratado.imagemUrl = midias.fotos[0];
      }
      if (midias.video) {
        hidratado.video = midias.video;
      }
    }
  } catch {
    /* fallback seguro */
  }

  return hidratado;
}

export function obterTodosAnunciosRaw(): MarketplaceAd[] {
  return carregarDoStorage().map((a) => hidratarAnuncioComPerfil(a));
}

export function salvarTodosAnunciosRaw(anuncios: MarketplaceAd[]): boolean {
  return salvarNoStorage(anuncios);
}

/**
 * Higieniza um anúncio existente para servir de modelo de criação (US-017).
 * Remove ID, datas, fotos, mídias, documentos e permissões da US-013.
 * Valida autorização de propriedade (ownership) e restrição de moderação.
 */
export function extrairModeloParaNovoAnuncio(
  anuncioOriginal: MarketplaceAd,
  vendedorIdAtual: string
): AdModelTemplate | null {
  // 1. Validação de Ownership (apenas o próprio vendedor pode clonar seus anúncios)
  if (anuncioOriginal.vendedorId !== vendedorIdAtual) {
    return null;
  }

  // 2. Bloqueio de anúncios sob penalidade de moderação
  if (anuncioOriginal.status === "BLOQUEADO_MODERACAO") {
    return null;
  }

  // 3. Payload higienizado por categoria
  if (anuncioOriginal.categoria === "ANIMAL") {
    const isPerHead =
      Boolean(anuncioOriginal.precoPorCabeca) &&
      Boolean(anuncioOriginal.quantidadeCabecas) &&
      Boolean(anuncioOriginal.precoTotal) &&
      Math.round(anuncioOriginal.precoPorCabeca * anuncioOriginal.quantidadeCabecas) ===
        Math.round(anuncioOriginal.precoTotal);

    const pricingMode: PricingMode = isPerHead ? "PER_HEAD" : "TOTAL";

    return {
      categoria: "ANIMAL",
      titulo: anuncioOriginal.titulo,
      descricao: anuncioOriginal.descricao,
      cidade: anuncioOriginal.cidade,
      uf: anuncioOriginal.uf,
      regiaoAproximada: anuncioOriginal.regiaoAproximada,
      farmName: anuncioOriginal.farmName,

      // Dados Zootécnicos (Pecuária) - Mantém raça, espécie e finalidade estruturais
      especie: anuncioOriginal.especie,
      raca: anuncioOriginal.raca,
      finalidade: anuncioOriginal.finalidade,
      idadeMeses: anuncioOriginal.idadeMeses,

      // Reset obrigatório de pesagens físicas, contagens e precificação (US-017)
      quantidadeCabecas: undefined,
      pesoMedioKg: undefined,
      pesoMedioArroba: undefined,
      pesoTotalKg: undefined,
      pesoTotalArroba: undefined,
      precoTotal: undefined,
      precoPorCabeca: undefined,
      precoPorArroba: undefined,
      pricingMode,
      pesoUnitMode: "KG",

      // Reset obrigatório de mídias, documentos e dados de ciclo de vida
      fotos: [],
      video: undefined,
      documentos: [],
    };
  }

  // Categoria GRAOS
  const isPerSack =
    Boolean(anuncioOriginal.precoPorSaca) &&
    Boolean(anuncioOriginal.quantidadeSacas) &&
    Boolean(anuncioOriginal.precoTotal) &&
    Math.round(anuncioOriginal.precoPorSaca * anuncioOriginal.quantidadeSacas) ===
      Math.round(anuncioOriginal.precoTotal);

  const grainPricingMode: GrainPricingMode = isPerSack ? "PER_SACK" : "TOTAL";

  return {
    categoria: "GRAOS",
    titulo: anuncioOriginal.titulo,
    descricao: anuncioOriginal.descricao,
    cidade: anuncioOriginal.cidade,
    uf: anuncioOriginal.uf,
    regiaoAproximada: anuncioOriginal.regiaoAproximada,
    farmName: anuncioOriginal.farmName,

    // Dados Agronômicos (Grãos e Café) - Mantém dados estruturais de lavoura
    cultura: anuncioOriginal.cultura,
    culturaPersonalizada: anuncioOriginal.culturaPersonalizada,
    subtipo: anuncioOriginal.subtipo,
    safra: anuncioOriginal.safra,
    embalagem: anuncioOriginal.embalagem,

    // Reset obrigatório de amostragem física, umidade, laudos, balança e preços (US-017)
    umidadePercentual: undefined,
    quantidadeSacas: undefined,
    pesoTotalToneladas: undefined,
    pesoTotalKg: undefined,
    laudoTecnico: undefined,
    precoTotal: undefined,
    precoPorSaca: undefined,
    precoPorTonelada: undefined,
    grainPricingMode,
    volumeUnitMode: "SACAS",

    // Reset obrigatório de mídias, documentos e dados de ciclo de vida
    fotos: [],
    video: undefined,
    documentos: [],
  };
}

export {
  salvarDocumentoArquivoNoIndexedDB,
  obterDocumentoArquivoDoIndexedDB,
  removerDocumentoArquivoDoIndexedDB,
  removerDocumentosDoAnuncioNoIndexedDB,
  solicitarAcessoDocumentos,
  obterSolicitacaoComprador,
  listarSolicitacoesAnuncio,
  responderSolicitacaoAcesso,
  contarSolicitacoesPendentesAnuncio,
  revogarAcessoDocumentos,
} from "./adsDocumentStorage";

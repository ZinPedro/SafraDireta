import type { MarketplaceAd } from "./ads.types";
import {
  apiFavoritarAnuncio,
  apiDesfavoritarAnuncio,
  apiListarFavoritos,
  adaptarAnuncioDaApiParaFrontend,
} from "./adsApi";

// Cache apenas em memoria para os indicadores da interface; a API e a fonte de verdade.
const favoritosPorUsuario = new Map<string, string[]>();

export function obterFavoritosIds(usuarioId: string): string[] {
  return favoritosPorUsuario.get(usuarioId) ?? [];
}

export function verificarIsFavorito(usuarioId: string, anuncioId: string): boolean {
  return obterFavoritosIds(usuarioId).includes(anuncioId);
}

export async function alternarFavoritoStorage(
  usuarioId: string,
  anuncioId: string,
  token?: string,
): Promise<boolean> {
  if (!usuarioId || !anuncioId || !token) {
    throw new Error("Entre novamente para alterar seus favoritos.");
  }
  const atuais = obterFavoritosIds(usuarioId);
  const existe = atuais.includes(anuncioId);
  if (existe) await apiDesfavoritarAnuncio(anuncioId, token);
  else await apiFavoritarAnuncio(anuncioId, token);
  favoritosPorUsuario.set(usuarioId, existe
    ? atuais.filter((id) => id !== anuncioId)
    : [...atuais, anuncioId]);
  window.dispatchEvent(new CustomEvent("safra:favorites-updated", {
    detail: { usuarioId, anuncioId, isFavorito: !existe },
  }));
  return !existe;
}

export async function listarAnunciosFavoritados(
  usuarioId: string,
  token?: string,
): Promise<MarketplaceAd[]> {
  if (!usuarioId || !token) throw new Error("Entre novamente para consultar seus favoritos.");
  try {
    const anuncios: MarketplaceAd[] = [];
    for (let pagina = 1; ; pagina += 1) {
      const resp = await apiListarFavoritos(token, pagina, 50);
      if (!Array.isArray(resp.itens)) throw new Error("Resposta inválida da lista de favoritos.");
      anuncios.push(...resp.itens.map((item) => adaptarAnuncioDaApiParaFrontend(item)));
      if (!resp.itens.length || pagina * 50 >= resp.total) break;
    }
    favoritosPorUsuario.set(usuarioId, anuncios.map((ad) => ad.id));
    return anuncios;
  } catch (error) {
    favoritosPorUsuario.delete(usuarioId);
    throw error;
  }
}

// As notificacoes de favoritos sao emitidas pelo backend, que conhece todos os usuarios.
export function listarUsuariosQueFavoritaramAnuncio(_anuncioId: string): string[] {
  return [];
}

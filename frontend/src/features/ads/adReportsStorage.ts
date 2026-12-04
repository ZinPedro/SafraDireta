import type { MarketplaceAd } from "./ads.types";
import { MOCK_API } from "../../dev/mockApi";

export const AD_REPORTS_STORAGE_KEY = "safradireta_ad_reports_v1";
export const AD_REPORT_MIN_DESC_LENGTH = 15;
export const AD_REPORT_MAX_DESC_LENGTH = 600;

export type AdReportCategory =
  | "SUSPEITA_FRAUDE"
  | "FOTOS_ENGANOSAS"
  | "LOTE_JA_VENDIDO"
  | "LOCALIZACAO_FALSA"
  | "DOCUMENTACAO_SUSPEITA"
  | "CONTEUDO_INADEQUADO"
  | "OUTRO";

export type AdReportStatus =
  | "PENDENTE"
  | "EM_ANALISE"
  | "PROCEDENTE"
  | "IMPROCEDENTE";

export interface AdReport {
  id: string;
  protocolo: string;
  anuncioId: string;
  anuncioTitulo: string;
  vendedorId: string;
  vendedorNome: string;
  farmName: string;
  denuncianteId: string;
  denuncianteNome: string;
  categoria: AdReportCategory;
  descricao: string;
  status: AdReportStatus;
  criadoEm: string;
  analisadoEm?: string;
  analisadoPor?: string;
  decisaoModeracao?: string;
}

export interface AdReportCategoryOption {
  value: AdReportCategory;
  label: string;
  hint: string;
  requiresDescription: boolean;
}

export const AD_REPORT_CATEGORIES: readonly AdReportCategoryOption[] = [
  {
    value: "SUSPEITA_FRAUDE",
    label: "Suspeita de fraude ou golpe",
    hint: "Pedido de pagamento antecipado suspeito, identidade falsa ou tentativa de golpe.",
    requiresDescription: true,
  },
  {
    value: "FOTOS_ENGANOSAS",
    label: "Fotos falsas ou que não correspondem ao lote",
    hint: "Imagens retiradas da internet ou de outro rebanho/safra.",
    requiresDescription: false,
  },
  {
    value: "LOTE_JA_VENDIDO",
    label: "Lote já vendido ou indisponível",
    hint: "O vendedor informou que já negociou, mas mantém o anúncio ativo.",
    requiresDescription: false,
  },
  {
    value: "LOCALIZACAO_FALSA",
    label: "Localização falsa ou incorreta",
    hint: "Município/UF ou região aproximada não condiz com a origem real do lote.",
    requiresDescription: false,
  },
  {
    value: "DOCUMENTACAO_SUSPEITA",
    label: "Documentação ou laudo suspeito/irregular",
    hint: "GTA, laudo sanitário ou certificado com indícios de adulteração ou inconsistência.",
    requiresDescription: false,
  },
  {
    value: "CONTEUDO_INADEQUADO",
    label: "Conteúdo impróprio ou fora das regras",
    hint: "Linguagem ofensiva ou item não permitido na plataforma.",
    requiresDescription: false,
  },
  {
    value: "OUTRO",
    label: "Outro motivo",
    hint: "Descreva detalhadamente a irregularidade encontrada neste anúncio.",
    requiresDescription: true,
  },
] as const;

export function categoriaExigeDescricao(categoria: AdReportCategory): boolean {
  return categoria === "SUSPEITA_FRAUDE" || categoria === "OUTRO";
}

export function listarDenunciasStorage(): AdReport[] {
  if (!MOCK_API) return [];
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(AD_REPORTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AdReport[]) : [];
  } catch (err) {
    console.error("Erro ao carregar denúncias do localStorage:", err);
    return [];
  }
}

function salvarDenunciasStorage(denuncias: AdReport[]): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(AD_REPORTS_STORAGE_KEY, JSON.stringify(denuncias));
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("safra:ad-reports-updated"));
    }
  } catch (err) {
    console.error("Erro ao salvar denúncias no localStorage:", err);
  }
}

export function obterDenunciaAtivaUsuarioNoAnuncio(
  anuncioId: string,
  usuarioId: string
): AdReport | null {
  if (!anuncioId || !usuarioId) return null;
  const todas = listarDenunciasStorage();
  return (
    todas.find(
      (d) =>
        d.anuncioId === anuncioId &&
        d.denuncianteId === usuarioId &&
        (d.status === "PENDENTE" || d.status === "EM_ANALISE")
    ) || null
  );
}

export function contarDenunciasPendentesAnuncio(anuncioId: string): number {
  if (!anuncioId) return 0;
  return listarDenunciasStorage().filter(
    (d) =>
      d.anuncioId === anuncioId &&
      (d.status === "PENDENTE" || d.status === "EM_ANALISE")
  ).length;
}

function gerarProtocoloDenuncia(): string {
  const ano = new Date().getFullYear();
  const sufixo = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `DEN-${ano}-${sufixo}`;
}

export interface CreateAdReportInput {
  anuncio: Pick<
    MarketplaceAd,
    "id" | "titulo" | "vendedorId" | "vendedorNome" | "farmName" | "status"
  >;
  denuncianteId: string;
  denuncianteNome: string;
  categoria: AdReportCategory;
  descricao: string;
}

export function criarDenunciaAnuncio(params: CreateAdReportInput): AdReport {
  if (!MOCK_API) throw new Error("Denúncias devem ser registradas pelo servidor.");
  const { anuncio, denuncianteId, denuncianteNome, categoria, descricao } = params;

  if (!denuncianteId) {
    throw new Error("É necessário estar autenticado para denunciar um anúncio.");
  }

  if (anuncio.vendedorId === denuncianteId) {
    throw new Error("Você não pode denunciar o próprio anúncio.");
  }

  if (anuncio.status !== "ATIVO") {
    throw new Error(
      "Apenas anúncios ativos podem ser denunciados diretamente. Para lotes pausados ou encerrados, entre em contato com o suporte."
    );
  }

  const categoriaValida = AD_REPORT_CATEGORIES.some((c) => c.value === categoria);
  if (!categoriaValida) {
    throw new Error("Selecione um motivo válido para a denúncia.");
  }

  const textoLimpo = descricao.trim();
  if (textoLimpo.length > AD_REPORT_MAX_DESC_LENGTH) {
    throw new Error(
      `A descrição deve ter no máximo ${AD_REPORT_MAX_DESC_LENGTH} caracteres.`
    );
  }

  if (
    categoriaExigeDescricao(categoria) &&
    textoLimpo.length < AD_REPORT_MIN_DESC_LENGTH
  ) {
    throw new Error(
      `Para este motivo, detalhe o ocorrido com pelo menos ${AD_REPORT_MIN_DESC_LENGTH} caracteres.`
    );
  }

  const denunciaAtiva = obterDenunciaAtivaUsuarioNoAnuncio(anuncio.id, denuncianteId);
  if (denunciaAtiva) {
    throw new Error(
      `Você já possui uma denúncia em análise para este anúncio (Protocolo ${denunciaAtiva.protocolo}).`
    );
  }

  const agora = new Date().toISOString();
  const nova: AdReport = {
    id: `rep_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    protocolo: gerarProtocoloDenuncia(),
    anuncioId: anuncio.id,
    anuncioTitulo: anuncio.titulo,
    vendedorId: anuncio.vendedorId,
    vendedorNome: anuncio.vendedorNome || "Produtor Rural",
    farmName: anuncio.farmName || "Propriedade Rural",
    denuncianteId,
    denuncianteNome,
    categoria,
    descricao: textoLimpo,
    status: "PENDENTE",
    criadoEm: agora,
  };

  const todas = listarDenunciasStorage();
  salvarDenunciasStorage([nova, ...todas]);
  return nova;
}

// ---------------------------------------------------------------------------
// US-038: Agrupamento, Priorização Estrita e Deliberação na Moderação
// ---------------------------------------------------------------------------

export type ReportGroupFilter = "ABERTAS" | "PROCEDENTES" | "IMPROCEDENTES" | "TODAS";

export interface GroupedAdReport {
  anuncioId: string;
  anuncioTitulo: string;
  vendedorId: string;
  vendedorNome: string;
  farmName: string;
  denuncias: AdReport[];
  denunciasAbertas: AdReport[];
  totalAbertas: number;
  totalPendentes: number;
  totalEmAnalise: number;
  totalProcedentes: number;
  totalImprocedentes: number;
  categoriasUnicas: AdReportCategory[];
  ultimaDenunciaAbertaEm: string | null;
  ultimaAtividadeEm: string;
}

export function obterLabelCategoriaDenuncia(categoria: AdReportCategory): string {
  return (
    AD_REPORT_CATEGORIES.find((c) => c.value === categoria)?.label || categoria
  );
}

export function contarTotalDenunciasEmAberto(): number {
  return listarDenunciasStorage().filter(
    (d) => d.status === "PENDENTE" || d.status === "EM_ANALISE"
  ).length;
}

export function agruparDenunciasPorAnuncio(
  filtro: ReportGroupFilter = "TODAS",
  denunciasFonte?: AdReport[]
): GroupedAdReport[] {
  const todas = denunciasFonte ?? listarDenunciasStorage();
  const mapa = new Map<string, AdReport[]>();

  for (const rep of todas) {
    const lista = mapa.get(rep.anuncioId);
    if (lista) {
      lista.push(rep);
    } else {
      mapa.set(rep.anuncioId, [rep]);
    }
  }

  const grupos: GroupedAdReport[] = [];

  for (const [anuncioId, listaRaw] of mapa.entries()) {
    const denuncias = [...listaRaw].sort(
      (a, b) => new Date(b.criadoEm).getTime() - new Date(a.criadoEm).getTime()
    );
    const denunciasAbertas = denuncias.filter(
      (d) => d.status === "PENDENTE" || d.status === "EM_ANALISE"
    );
    const totalPendentes = denuncias.filter((d) => d.status === "PENDENTE").length;
    const totalEmAnalise = denuncias.filter((d) => d.status === "EM_ANALISE").length;
    const totalProcedentes = denuncias.filter((d) => d.status === "PROCEDENTE").length;
    const totalImprocedentes = denuncias.filter((d) => d.status === "IMPROCEDENTE").length;

    const categoriasUnicas = Array.from(
      new Set(denuncias.map((d) => d.categoria))
    );

    const ultimaDenunciaAbertaEm =
      denunciasAbertas.length > 0 ? denunciasAbertas[0].criadoEm : null;
    const ultimaAtividadeEm = denuncias[0].criadoEm;
    const ref = denuncias[0];

    const grupo: GroupedAdReport = {
      anuncioId,
      anuncioTitulo: ref.anuncioTitulo,
      vendedorId: ref.vendedorId,
      vendedorNome: ref.vendedorNome,
      farmName: ref.farmName,
      denuncias,
      denunciasAbertas,
      totalAbertas: denunciasAbertas.length,
      totalPendentes,
      totalEmAnalise,
      totalProcedentes,
      totalImprocedentes,
      categoriasUnicas,
      ultimaDenunciaAbertaEm,
      ultimaAtividadeEm,
    };

    if (filtro === "ABERTAS" && grupo.totalAbertas === 0) continue;
    if (filtro === "PROCEDENTES" && grupo.totalProcedentes === 0) continue;
    if (filtro === "IMPROCEDENTES" && grupo.totalImprocedentes === 0) continue;

    grupos.push(grupo);
  }

  return grupos.sort((a, b) => {
    // Grupos com denúncias em aberto sempre têm prioridade sobre histórico encerrado
    if (a.totalAbertas > 0 && b.totalAbertas === 0) return -1;
    if (a.totalAbertas === 0 && b.totalAbertas > 0) return 1;

    // Regra 1: Maior número de denúncias abertas primeiro
    if (a.totalAbertas > 0 && b.totalAbertas > 0) {
      if (b.totalAbertas !== a.totalAbertas) {
        return b.totalAbertas - a.totalAbertas;
      }
      // Regra 2 (Desempate): Quem atingiu aquela quantidade primeiro (mais antiga no topo)
      const timeA = a.ultimaDenunciaAbertaEm
        ? new Date(a.ultimaDenunciaAbertaEm).getTime()
        : 0;
      const timeB = b.ultimaDenunciaAbertaEm
        ? new Date(b.ultimaDenunciaAbertaEm).getTime()
        : 0;
      return timeA - timeB;
    }

    // Para histórico encerrado, mais recentes primeiro
    return (
      new Date(b.ultimaAtividadeEm).getTime() -
      new Date(a.ultimaAtividadeEm).getTime()
    );
  });
}

export function colocarDenunciasEmAnalise(
  anuncioId: string,
  operador = "Auditor de Governança SafraDireta"
): AdReport[] {
  const todas = listarDenunciasStorage();
  let mudou = false;

  const atualizadas = todas.map((d) => {
    if (d.anuncioId === anuncioId && d.status === "PENDENTE") {
      mudou = true;
      return {
        ...d,
        status: "EM_ANALISE" as const,
        analisadoPor: operador,
      };
    }
    return d;
  });

  if (mudou) {
    salvarDenunciasStorage(atualizadas);
  }
  return atualizadas;
}

export function deliberarDenunciasAnuncio(params: {
  anuncioId: string;
  decisao: "PROCEDENTE" | "IMPROCEDENTE";
  motivo: string;
  operador: string;
}): { todas: AdReport[]; afetadas: AdReport[] } {
  const { anuncioId, decisao, motivo, operador } = params;
  const todas = listarDenunciasStorage();
  const agora = new Date().toISOString();
  const afetadas: AdReport[] = [];

  const atualizadas = todas.map((d) => {
    if (
      d.anuncioId === anuncioId &&
      (d.status === "PENDENTE" || d.status === "EM_ANALISE")
    ) {
      const atualizado: AdReport = {
        ...d,
        status: decisao,
        analisadoEm: agora,
        analisadoPor: operador,
        decisaoModeracao: motivo.trim(),
      };
      afetadas.push(atualizado);
      return atualizado;
    }
    return d;
  });

  if (afetadas.length > 0) {
    salvarDenunciasStorage(atualizadas);
  }

  return { todas: atualizadas, afetadas };
}

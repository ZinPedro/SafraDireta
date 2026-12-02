export interface AdminSessionResponse {
  token: string;
  tipo: "ADMIN";
  conta_id: string;
  nome: string;
  email: string;
}

export interface EmpresaPendenteApi {
  conta_id: string;
  razao_social: string;
  cnpj: string;
  estado: string;
}

export interface ListaEmpresasPendentesApiResponse {
  empresas: EmpresaPendenteApi[];
  total: number;
}

export interface AvaliacaoDocumentoInput {
  resultado: "APROVADA" | "RECUSADA";
  motivo_recusa?: string;
}

export interface AplicarPunicaoInput {
  motivo: string;
  tipo_punicao: "SUSPENSAO_TEMPORARIA" | "ADVERTENCIA" | "BANIMENTO";
  dias_duracao?: number;
}

function extrairMensagemErro(data: unknown, fallback: string): string {
  if (!data || typeof data !== "object") return fallback;
  const anyData = data as Record<string, unknown>;

  if (typeof anyData.detail === "string") {
    return anyData.detail;
  }
  if (anyData.detail && typeof anyData.detail === "object") {
    const detailObj = anyData.detail as Record<string, unknown>;
    if (detailObj.erro && typeof detailObj.erro === "object") {
      const errObj = detailObj.erro as Record<string, unknown>;
      if (typeof errObj.mensagem === "string") return errObj.mensagem;
    }
    if (typeof detailObj.message === "string") return detailObj.message;
  }
  if (Array.isArray(anyData.detail) && anyData.detail.length > 0) {
    const first = anyData.detail[0];
    if (first && typeof first === "object" && typeof first.msg === "string") {
      return first.msg;
    }
  }
  if (typeof anyData.message === "string") {
    return anyData.message;
  }
  return fallback;
}

export async function loginAdminApi(payload: {
  email: string;
  senha: string;
  pin: string;
}): Promise<{ ok: true; data: AdminSessionResponse } | { ok: false; erro: string }> {
  try {
    const res = await fetch("/api/admin/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const body = await res.json().catch(() => null);

    if (!res.ok) {
      return {
        ok: false,
        erro: extrairMensagemErro(
          body,
          "Credenciais administrativas ou PIN de segurança inválidos."
        ),
      };
    }

    return { ok: true, data: body as AdminSessionResponse };
  } catch (error) {
    return {
      ok: false,
      erro: error instanceof Error ? error.message : "Erro ao conectar com servidor.",
    };
  }
}

export async function listarEmpresasPendentesApi(
  token: string
): Promise<{ ok: true; data: ListaEmpresasPendentesApiResponse } | { ok: false; erro: string }> {
  try {
    const res = await fetch("/api/admin/empresas/pendentes", {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    const body = await res.json().catch(() => null);

    if (!res.ok) {
      return {
        ok: false,
        erro: extrairMensagemErro(body, "Falha ao listar empresas pendentes."),
      };
    }

    return { ok: true, data: body as ListaEmpresasPendentesApiResponse };
  } catch (error) {
    return {
      ok: false,
      erro: error instanceof Error ? error.message : "Erro ao conectar com servidor.",
    };
  }
}

export async function avaliarDocumentoApi(
  documentoId: string,
  payload: AvaliacaoDocumentoInput,
  token: string
): Promise<{ ok: true; mensagem: string } | { ok: false; erro: string }> {
  try {
    const res = await fetch(`/api/admin/empresas/documentos/${documentoId}/avaliar`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });

    const body = await res.json().catch(() => null);

    if (!res.ok) {
      return {
        ok: false,
        erro: extrairMensagemErro(body, "Falha ao avaliar documento."),
      };
    }

    return {
      ok: true,
      mensagem: (body?.mensagem as string) || "Documento avaliado com sucesso.",
    };
  } catch (error) {
    return {
      ok: false,
      erro: error instanceof Error ? error.message : "Erro ao conectar com servidor.",
    };
  }
}

export async function suspenderContaApi(
  contaId: string,
  payload: AplicarPunicaoInput,
  token: string
): Promise<{ ok: true; mensagem: string } | { ok: false; erro: string }> {
  try {
    const res = await fetch(`/api/admin/contas/${contaId}/suspender`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });

    const body = await res.json().catch(() => null);

    if (!res.ok) {
      return {
        ok: false,
        erro: extrairMensagemErro(body, "Falha ao suspender conta."),
      };
    }

    return {
      ok: true,
      mensagem: (body?.mensagem as string) || "Conta suspensa com sucesso.",
    };
  } catch (error) {
    return {
      ok: false,
      erro: error instanceof Error ? error.message : "Erro ao conectar com servidor.",
    };
  }
}

export interface ProdutorListaItemApi {
  id: string;
  tipoDocumento: "CPF" | "CNPJ";
  nome: string;
  farmName?: string | null;
  documento?: string | null;
  cidade?: string | null;
  uf?: string | null;
  dataEntrada?: string;
  estado: "HABILITADO" | "SUSPENSO" | "BANIDO";
  revisadoPeloAdmin: boolean;
}

export interface ListaProdutoresAdminApiResponse {
  itens: ProdutorListaItemApi[];
  pagina: number;
  tamanho: number;
  total: number;
}

export interface FichaProdutorAdminApi {
  id: string;
  tipoDocumento: "CPF" | "CNPJ";
  isPJ: boolean;
  nome: string;
  documento?: string | null;
  email?: string | null;
  telefone?: string | null;
  avatarUrl?: string | null;
  dataEntrada: string;
  estado: "HABILITADO" | "SUSPENSO" | "BANIDO";
  motivoPunicao?: string | null;
  suspensoAte?: string | null;
  banidoEm?: string | null;
  revisadoPeloAdmin: boolean;
  auditadoEm?: string | null;
  auditadoPor?: string | null;
  observacoesAuditoria?: string | null;
  farmName?: string | null;
  bio?: string | null;
  endereco?: {
    cep?: string | null;
    logradouro?: string | null;
    numero?: string | null;
    complemento?: string | null;
    bairro?: string | null;
    cidade?: string | null;
    uf?: string | null;
  } | null;
  hasOwnTransport: boolean;
  seloVerificado: boolean;
  seloVerificadoEm?: string | null;
  seloVerificadoPor?: string | null;
  categories: string[];
  totalAnuncios: number;
  anunciosAtivos: number;
  anunciosPausados: number;
  anunciosBloqueados: number;
  representante?: {
    nome?: string | null;
    cpf?: string | null;
    vinculo?: string | null;
  } | null;
  documentos: Array<{
    id: string;
    tipo: string;
    status: string;
    motivoRecusa?: string | null;
    enviadoEm?: string | null;
    atualizadoEm?: string | null;
    novaVersao?: boolean;
  }>;
  historicoPunicoes: Array<{
    id: string;
    tipo: string;
    motivo: string;
    prazoDias?: number | null;
    suspensoAte?: string | null;
    data: string;
    autor?: string | null;
  }>;
}

export async function listarProdutoresAdminApi(
  token: string,
  params?: { busca?: string; estado?: string; revisado?: boolean; pagina?: number; tamanho?: number }
): Promise<{ ok: true; data: ListaProdutoresAdminApiResponse } | { ok: false; erro: string }> {
  try {
    const qs = new URLSearchParams();
    if (params?.busca) qs.set("busca", params.busca);
    if (params?.estado) qs.set("estado", params.estado);
    if (params?.revisado !== undefined) qs.set("revisado", String(params.revisado));
    if (params?.pagina) qs.set("pagina", String(params.pagina));
    qs.set("tamanho", String(params?.tamanho ?? 50));

    const res = await fetch(`/api/admin/produtores?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, erro: extrairMensagemErro(body, "Falha ao listar produtores.") };
    }
    return { ok: true, data: body as ListaProdutoresAdminApiResponse };
  } catch (error) {
    return { ok: false, erro: error instanceof Error ? error.message : "Erro ao conectar com servidor." };
  }
}

export async function obterFichaProdutorAdminApi(
  contaId: string,
  token: string
): Promise<{ ok: true; data: FichaProdutorAdminApi } | { ok: false; erro: string }> {
  try {
    const res = await fetch(`/api/admin/produtores/${contaId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, erro: extrairMensagemErro(body, "Falha ao carregar ficha do produtor.") };
    }
    return { ok: true, data: body as FichaProdutorAdminApi };
  } catch (error) {
    return { ok: false, erro: error instanceof Error ? error.message : "Erro ao conectar com servidor." };
  }
}

export async function auditarProdutorAdminApi(
  contaId: string,
  payload: { revisado: boolean; observacoes?: string },
  token: string
): Promise<
  | { ok: true; data: { revisadoPeloAdmin: boolean; auditadoEm: string; auditadoPor: string; observacoesAuditoria?: string | null } }
  | { ok: false; erro: string }
> {
  try {
    const res = await fetch(`/api/admin/produtores/${contaId}/auditoria`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, erro: extrairMensagemErro(body, "Falha ao registrar auditoria.") };
    }
    return {
      ok: true,
      data: body as {
        revisadoPeloAdmin: boolean;
        auditadoEm: string;
        auditadoPor: string;
        observacoesAuditoria?: string | null;
      },
    };
  } catch (error) {
    return { ok: false, erro: error instanceof Error ? error.message : "Erro ao conectar com servidor." };
  }
}

export async function concederSeloProdutorApi(
  contaId: string,
  token: string
): Promise<
  | { ok: true; data: { seloVerificado: boolean; seloVerificadoEm: string; seloVerificadoPor: string } }
  | { ok: false; erro: string }
> {
  try {
    const res = await fetch(`/api/admin/produtores/${contaId}/selo`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, erro: extrairMensagemErro(body, "Falha ao conceder selo verificado.") };
    }
    return {
      ok: true,
      data: body as { seloVerificado: boolean; seloVerificadoEm: string; seloVerificadoPor: string },
    };
  } catch (error) {
    return { ok: false, erro: error instanceof Error ? error.message : "Erro ao conectar com servidor." };
  }
}

export async function revogarSeloProdutorApi(
  contaId: string,
  token: string
): Promise<
  | { ok: true; data: { seloVerificado: boolean; revogadoEm: string } }
  | { ok: false; erro: string }
> {
  try {
    const res = await fetch(`/api/admin/produtores/${contaId}/selo`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, erro: extrairMensagemErro(body, "Falha ao revogar selo verificado.") };
    }
    return {
      ok: true,
      data: body as { seloVerificado: boolean; revogadoEm: string },
    };
  } catch (error) {
    return { ok: false, erro: error instanceof Error ? error.message : "Erro ao conectar com servidor." };
  }
}

export interface DenunciaAdminApi {
  id: string;
  protocolo: string;
  anuncioId: string;
  anuncioTitulo: string;
  vendedorId: string;
  vendedorNome: string;
  farmName?: string | null;
  denuncianteId: string;
  denuncianteNome: string;
  categoria: string;
  descricao: string;
  status: "PENDENTE" | "EM_ANALISE" | "PROCEDENTE" | "IMPROCEDENTE";
  criadoEm: string;
  analisadoEm?: string | null;
  analisadoPor?: string | null;
  decisaoModeracao?: string | null;
  anuncioEstadoComercial?: string | null;
  anuncioEstadoModeracao?: string | null;
}

export interface ListaDenunciasAdminApiResponse {
  itens: DenunciaAdminApi[];
  pagina: number;
  tamanho: number;
  total: number;
  totalAbertas: number;
}

export async function listarDenunciasAdminApi(
  token: string,
  params?: { filtro?: "ABERTAS" | "PROCEDENTES" | "IMPROCEDENTES" | "TODAS"; pagina?: number; tamanho?: number }
): Promise<{ ok: true; data: ListaDenunciasAdminApiResponse } | { ok: false; erro: string }> {
  try {
    const qs = new URLSearchParams();
    if (params?.filtro) qs.set("filtro", params.filtro);
    if (params?.pagina) qs.set("pagina", String(params.pagina));
    qs.set("tamanho", String(params?.tamanho ?? 50));

    const res = await fetch(`/api/admin/denuncias?${qs.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, erro: extrairMensagemErro(body, "Falha ao carregar fila de denúncias.") };
    }
    return { ok: true, data: body as ListaDenunciasAdminApiResponse };
  } catch (error) {
    return { ok: false, erro: error instanceof Error ? error.message : "Erro ao conectar com servidor." };
  }
}

export async function colocarDenunciasEmAnaliseAdminApi(
  anuncioId: string,
  token: string
): Promise<{ ok: true; data: { anuncioId: string; emAnalise: number; abertas: number } } | { ok: false; erro: string }> {
  try {
    const res = await fetch(`/api/admin/anuncios/${anuncioId}/denuncias/em-analise`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, erro: extrairMensagemErro(body, "Falha ao colocar denúncias em análise.") };
    }
    return {
      ok: true,
      data: body as { anuncioId: string; emAnalise: number; abertas: number },
    };
  } catch (error) {
    return { ok: false, erro: error instanceof Error ? error.message : "Erro ao conectar com servidor." };
  }
}

export async function decidirDenunciasAdminApi(
  anuncioId: string,
  payload: { acao: "DESCARTAR" | "PAUSAR" | "BLOQUEAR"; motivo: string },
  token: string
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; erro: string }> {
  try {
    const res = await fetch(`/api/admin/anuncios/${anuncioId}/denuncias/decisao`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      return { ok: false, erro: extrairMensagemErro(body, "Falha ao registrar decisão de moderação.") };
    }
    return { ok: true, data: (body || {}) as Record<string, unknown> };
  } catch (error) {
    return { ok: false, erro: error instanceof Error ? error.message : "Erro ao conectar com servidor." };
  }
}


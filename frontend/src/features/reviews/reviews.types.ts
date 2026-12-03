export type ReviewRating = 1 | 2 | 3 | 4 | 5;

export interface Review {
  id: string;
  pedidoId: string;
  anuncioId: string;
  anuncioTitulo: string;
  autorId: string;
  autorNome: string;
  avaliadoId: string;
  avaliadoNome: string;
  papelAutor: "COMPRADOR" | "VENDEDOR";
  nota: ReviewRating;
  comentario?: string;
  criadoEm: string;
}

export interface ReputationSummary {
  media: number;
  total: number;
}

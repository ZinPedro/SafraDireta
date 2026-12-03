import type { CartItemFreight } from "../cart/cart.types";

export type OrderStatus =
  | "AGUARDANDO_PAGAMENTO"
  | "PAGO"
  | "EM_TRANSPORTE"
  | "CONCLUIDO"
  | "EXPIRADO"
  | "CANCELADO";

export interface OrderPaymentReceipt {
  codigoTransacao: string;
  bandeira: string;
  ultimos4Digitos: string;
  parcelas: number;
  valorParcela: number;
  pagoEm: string;
}

export interface Order {
  id: string;
  codigo: string;
  anuncioId: string;
  compradorId: string;
  compradorNome: string;
  vendedorId: string;
  vendedorNome: string;
  farmName: string;
  loteSnapshot: {
    titulo: string;
    categoria: "ANIMAL" | "GRAOS";
    cidade: string;
    uf: string;
    fotoCapa?: string | null;
    resumoQuantidade: string;
  };
  valorLote: number;
  frete: CartItemFreight;
  valorFrete: number;
  valorTotal: number;
  status: OrderStatus;
  comprovante?: OrderPaymentReceipt | null;
  enviadoEm?: string | null;
  recebidoEm?: string | null;
  observacaoEntrega?: string | null;
  criadoEm: string;
  expiraEm: string;
  atualizadoEm: string;
}

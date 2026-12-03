export type CardBrand = "Visa" | "Mastercard" | "Elo" | "Amex" | "Outro";

export function somenteDigitos(valor: string): string {
  return valor.replace(/\D/g, "");
}

export function detectarBandeiraCartao(numero: string): CardBrand {
  const digits = somenteDigitos(numero);
  if (!digits) return "Outro";

  // Elo (verificar antes da Visa pois alguns BINs Elo iniciam com 4)
  if (
    /^(4011(78|79)|431274|438935|451416|457393|4576(31|32)|504175|506699|5067([0-6][0-9]|7[0-8])|509[0-9]{3}|627780|636297|636368|650(03[1-35-9]|04[0-9]|05[01]|4(0[5-9]|[1-3][0-9]|8[5-9]|9[0-9])|5([0-2][0-9]|3[0-8]|4[1-9]|[5-8][0-9]|9[0-8])|7(0[0-9]|1[0-8]|2[0-7])|9(0[1-9]|[1-6][0-9]|7[0-8]))|6516(5[2-9]|[6-7][0-9])|6550(0[0-9]|1[0-9]|2[1-9]|[3-4][0-9]|5[0-8]))/.test(
      digits,
    )
  ) {
    return "Elo";
  }

  if (/^3[47]/.test(digits)) {
    return "Amex";
  }

  if (/^4/.test(digits)) {
    return "Visa";
  }

  if (
    /^(5[1-5]|2(22[1-9]|2[3-9][0-9]|[3-6][0-9]{2}|7[01][0-9]|720))/.test(digits)
  ) {
    return "Mastercard";
  }

  return "Outro";
}

export function formatarNumeroCartao(numero: string): string {
  const brand = detectarBandeiraCartao(numero);
  const maxDigits = brand === "Amex" ? 15 : 16;
  const digits = somenteDigitos(numero).slice(0, maxDigits);

  if (brand === "Amex") {
    const p1 = digits.slice(0, 4);
    const p2 = digits.slice(4, 10);
    const p3 = digits.slice(10, 15);
    return [p1, p2, p3].filter(Boolean).join(" ");
  }

  return digits.replace(/(\d{4})(?=\d)/g, "$1 ").trim();
}

export function validarLuhn(numero: string): boolean {
  const digits = somenteDigitos(numero);
  if (digits.length < 13 || digits.length > 19) return false;
  if (/^(\d)\1+$/.test(digits)) return false;

  let soma = 0;
  let dobrar = false;

  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = Number(digits[i]);
    if (dobrar) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    soma += n;
    dobrar = !dobrar;
  }

  return soma % 10 === 0;
}

export function formatarValidadeCartao(valor: string): string {
  const digits = somenteDigitos(valor).slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}/${digits.slice(2)}`;
}

export function validarValidadeCartao(
  mmAa: string,
  refDate: Date = new Date(),
): { valido: boolean; erro?: string } {
  const match = /^(\d{2})\/(\d{2})$/.exec(mmAa.trim());
  if (!match) {
    return { valido: false, erro: "Informe a validade no formato MM/AA." };
  }

  const mes = Number(match[1]);
  const ano = 2000 + Number(match[2]);

  if (mes < 1 || mes > 12) {
    return { valido: false, erro: "Mês de validade inválido (01 a 12)." };
  }

  const anoAtual = refDate.getFullYear();
  const mesAtual = refDate.getMonth() + 1;

  if (ano < anoAtual || (ano === anoAtual && mes < mesAtual)) {
    return { valido: false, erro: "Este cartão está vencido." };
  }

  return { valido: true };
}

export function validarCvv(cvv: string, brand: CardBrand): boolean {
  const digits = somenteDigitos(cvv);
  if (brand === "Amex") return digits.length === 4;
  return digits.length === 3 || digits.length === 4;
}

export function formatarCpfCnpj(valor: string): string {
  const digits = somenteDigitos(valor).slice(0, 14);
  if (digits.length <= 11) {
    return digits
      .replace(/(\d{3})(\d)/, "$1.$2")
      .replace(/(\d{3})(\d)/, "$1.$2")
      .replace(/(\d{3})(\d{1,2})$/, "$1-$2");
  }
  return digits
    .replace(/(\d{2})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d)/, "$1.$2")
    .replace(/(\d{3})(\d)/, "$1/$2")
    .replace(/(\d{4})(\d{1,2})$/, "$1-$2");
}

export function validarCpfCnpjBasico(valor: string): boolean {
  const digits = somenteDigitos(valor);
  if (digits.length !== 11 && digits.length !== 14) return false;
  if (/^(\d)\1+$/.test(digits)) return false;
  return true;
}

export interface InstallmentOption {
  parcelas: number;
  valorParcela: number;
  label: string;
}

export function calcularParcelas(
  valorTotal: number,
  maxParcelas = 12,
): InstallmentOption[] {
  const opcoes: InstallmentOption[] = [];
  for (let n = 1; n <= maxParcelas; n += 1) {
    const valorParcela = Math.round((valorTotal / n) * 100) / 100;
    const formatted = valorParcela.toLocaleString("pt-BR", {
      style: "currency",
      currency: "BRL",
    });
    opcoes.push({
      parcelas: n,
      valorParcela,
      label: `${n}x de ${formatted} sem juros`,
    });
  }
  return opcoes;
}

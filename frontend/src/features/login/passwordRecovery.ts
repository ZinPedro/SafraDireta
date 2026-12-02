export const NEUTRAL_RECOVERY_MESSAGE =
  "Se este e-mail estiver cadastrado no SafraDireta, você receberá as instruções para redefinir sua senha em instantes.";

export interface RequestRecoveryResult {
  ok: boolean;
  mensagem: string;
}

export interface ResetPasswordResult {
  ok: boolean;
  mensagem: string;
}

export function isValidEmailFormat(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

/**
 * Etapa 1 — Solicitar Recuperação de Senha via API.
 */
export async function solicitarRecuperacaoSenha(
  email: string,
): Promise<RequestRecoveryResult> {
  const emailNormalizado = email.trim().toLowerCase();

  try {
    const response = await fetch("/api/auth/esqueci-senha", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: emailNormalizado }),
    });

    if (response.ok || (response.status >= 400 && response.status < 500 && response.status !== 404 && response.status !== 405)) {
      return {
        ok: true,
        mensagem: NEUTRAL_RECOVERY_MESSAGE,
      };
    }

    return {
      ok: false,
      mensagem: "Serviço temporariamente indisponível. Tente novamente em instantes.",
    };
  } catch {
    return {
      ok: false,
      mensagem: "Serviço temporariamente indisponível. Verifique sua conexão e tente novamente.",
    };
  }
}

/**
 * Etapa 2 — Redefinir Senha com Token via API.
 */
export async function redefinirSenhaComToken(
  token: string,
  novaSenha: string,
): Promise<ResetPasswordResult> {
  const tokenLimpo = token.trim();
  if (!tokenLimpo) {
    return {
      ok: false,
      mensagem: "Token de recuperação ausente.",
    };
  }

  if (novaSenha.length < 8) {
    return {
      ok: false,
      mensagem: "A nova senha deve ter pelo menos 8 caracteres.",
    };
  }

  try {
    const response = await fetch("/api/auth/redefinir-senha", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        token: tokenLimpo,
        novaSenha,
        password: novaSenha,
      }),
    });

    if (response.ok) {
      return {
        ok: true,
        mensagem: "Sua senha foi redefinida com sucesso! Você já pode entrar na sua conta.",
      };
    }

    if (response.status === 400 || (response.status > 400 && response.status < 500 && response.status !== 404 && response.status !== 405)) {
      const body = await response.json().catch(() => null);
      return {
        ok: false,
        mensagem:
          body?.erro?.mensagem ||
          body?.message ||
          "Não foi possível redefinir a senha. O link pode estar inválido ou expirado.",
      };
    }

    return {
      ok: false,
      mensagem: "Serviço temporariamente indisponível. Tente novamente em instantes.",
    };
  } catch {
    return {
      ok: false,
      mensagem: "Serviço temporariamente indisponível. Verifique sua conexão e tente novamente.",
    };
  }
}

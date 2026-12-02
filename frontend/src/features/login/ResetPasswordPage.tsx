import { type FormEvent, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Icon } from "../../components/Icon";
import { routes } from "../../data/site";
import type { OpenDevelopmentDialog } from "../../data/site";
import { redefinirSenhaComToken } from "./passwordRecovery";
import "./LoginDialog.css";

interface ResetPasswordPageProps {
  onOpenDialog?: OpenDevelopmentDialog;
}

export function ResetPasswordPage({ onOpenDialog }: ResetPasswordPageProps) {
  const [searchParams] = useSearchParams();
  const token = (searchParams.get("token") || "").trim();

  const [prevToken, setPrevToken] = useState(token);
  const [novaSenha, setNovaSenha] = useState("");
  const [confirmarSenha, setConfirmarSenha] = useState("");
  const [showNovaSenha, setShowNovaSenha] = useState(false);
  const [showConfirmarSenha, setShowConfirmarSenha] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | undefined>();
  const [submitting, setSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  if (token !== prevToken) {
    setPrevToken(token);
    setNovaSenha("");
    setConfirmarSenha("");
    setErrorMsg(undefined);
    setSuccessMsg(null);
  }

  function handleSolicitarNovoLink() {
    if (typeof window !== "undefined") {
      sessionStorage.setItem("safra_login_initial_view", "recovery");
    }
    onOpenDialog?.("login");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (novaSenha.length < 8) {
      setErrorMsg("A nova senha deve ter no mínimo 8 caracteres.");
      return;
    }
    if (novaSenha !== confirmarSenha) {
      setErrorMsg("As senhas não coincidem.");
      return;
    }

    setErrorMsg(undefined);
    setSubmitting(true);
    try {
      const result = await redefinirSenhaComToken(token, novaSenha);
      if (!result.ok) {
        setErrorMsg(result.mensagem);
        return;
      }
      setSuccessMsg(result.mensagem);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="reset-password-page" aria-labelledby="reset-password-title">
      <div className="container reset-password-container">
        <div className="reset-password-card">
          <p className="eyebrow">Segurança da Conta</p>
          <h1 id="reset-password-title">Redefinir senha</h1>

          {successMsg ? (
            <div className="reset-password-state" role="status">
              <div className="login-recovery-neutral">
                <Icon name="check" />
                <p>{successMsg}</p>
              </div>
              <div className="reset-password-actions">
                <button
                  type="button"
                  className="button button--primary"
                  onClick={() => onOpenDialog?.("login")}
                >
                  Entrar na minha conta
                </button>
                <Link to={routes.home} className="button button--outline">
                  Ir para o início
                </Link>
              </div>
            </div>
          ) : !token ? (
            <div className="reset-password-state" role="alert">
              <div className="reset-password-error-box">
                <Icon name="alert" />
                <div>
                  <strong>Link indisponível</strong>
                  <p>Nenhum token de recuperação foi informado na URL.</p>
                </div>
              </div>
              <div className="reset-password-actions">
                <button
                  type="button"
                  className="button button--primary"
                  onClick={handleSolicitarNovoLink}
                >
                  Solicitar novo link
                </button>
                <Link to={routes.home} className="button button--outline">
                  Voltar ao início
                </Link>
              </div>
            </div>
          ) : (
            <form className="login-form" onSubmit={handleSubmit} noValidate>
              <p className="login-form__notice">
                Defina uma nova senha para sua conta no SafraDireta.
              </p>

              <div className="login-form__field">
                <label htmlFor="reset-new-password">
                  Nova senha (mín. 8 caracteres) <span>*</span>
                </label>
                <div className="login-form__password">
                  <input
                    id="reset-new-password"
                    type={showNovaSenha ? "text" : "password"}
                    autoComplete="new-password"
                    minLength={8}
                    placeholder="Mínimo 8 caracteres"
                    value={novaSenha}
                    aria-invalid={Boolean(errorMsg)}
                    onChange={(e) => {
                      setNovaSenha(e.target.value);
                      if (errorMsg) setErrorMsg(undefined);
                    }}
                  />
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={showNovaSenha ? "Ocultar nova senha" : "Mostrar nova senha"}
                    onClick={() => setShowNovaSenha((prev) => !prev)}
                  >
                    <Icon name={showNovaSenha ? "eyeOff" : "eye"} />
                  </button>
                </div>
              </div>

              <div className="login-form__field">
                <label htmlFor="reset-confirm-password">
                  Confirmar nova senha <span>*</span>
                </label>
                <div className="login-form__password">
                  <input
                    id="reset-confirm-password"
                    type={showConfirmarSenha ? "text" : "password"}
                    autoComplete="new-password"
                    minLength={8}
                    placeholder="Repita a nova senha"
                    value={confirmarSenha}
                    aria-invalid={Boolean(errorMsg)}
                    onChange={(e) => {
                      setConfirmarSenha(e.target.value);
                      if (errorMsg) setErrorMsg(undefined);
                    }}
                  />
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={
                      showConfirmarSenha ? "Ocultar confirmação de senha" : "Mostrar confirmação de senha"
                    }
                    onClick={() => setShowConfirmarSenha((prev) => !prev)}
                  >
                    <Icon name={showConfirmarSenha ? "eyeOff" : "eye"} />
                  </button>
                </div>
              </div>

              {errorMsg && (
                <p className="login-form__error" role="alert">
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                className="button button--primary"
                disabled={submitting}
              >
                {submitting ? "Salvando..." : "Redefinir senha"}
              </button>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}

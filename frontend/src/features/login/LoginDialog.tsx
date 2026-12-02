import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icon";
import registrationImage from "../../assets/images/registration-landscape.jpeg";
import { LoginForm } from "./LoginForm";
import {
  isValidEmailFormat,
  solicitarRecuperacaoSenha,
} from "./passwordRecovery";
import type { RequestRecoveryResult } from "./passwordRecovery";
import "./LoginDialog.css";

type LoginDialogProps = {
  onClose: () => void;
  onPreview: () => void;
  onRegister: () => void;
};

export function LoginDialog({ onClose, onPreview, onRegister }: LoginDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [view, setView] = useState<"login" | "recovery">(() => {
    if (typeof window === "undefined") return "login";
    const pending = sessionStorage.getItem("safra_login_initial_view");
    if (pending === "recovery") {
      sessionStorage.removeItem("safra_login_initial_view");
      return "recovery";
    }
    return "login";
  });

  const [recoveryEmail, setRecoveryEmail] = useState("");
  const [recoveryError, setRecoveryError] = useState<string | undefined>();
  const [recoverySubmitting, setRecoverySubmitting] = useState(false);
  const [recoveryResult, setRecoveryResult] = useState<RequestRecoveryResult | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const trigger = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  useEffect(() => {
    headingRef.current?.focus();
  }, [view]);

  function handleKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    if (event.key !== "Tab") return;
    const controls = event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), a[href]");
    const first = controls[0];
    const last = controls[controls.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === headingRef.current)) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first?.focus();
    }
  }

  async function handleRecoverySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!recoveryEmail.trim()) {
      setRecoveryError("Informe o e-mail da sua conta.");
      return;
    }
    if (!isValidEmailFormat(recoveryEmail)) {
      setRecoveryError("Digite um e-mail válido.");
      return;
    }

    setRecoveryError(undefined);
    setRecoverySubmitting(true);
    try {
      const result = await solicitarRecuperacaoSenha(recoveryEmail);
      if (!result.ok) {
        setRecoveryError(result.mensagem);
        return;
      }
      setRecoveryResult(result);
    } finally {
      setRecoverySubmitting(false);
    }
  }

  function handleOpenLoginView() {
    setRecoveryResult(null);
    setRecoveryError(undefined);
    setView("login");
  }

  return (
    <dialog ref={dialogRef} className="login-dialog" aria-labelledby="login-title" onKeyDown={handleKeyDown}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
      }}>
      <div className="login-dialog__layout">
        <div className="login-dialog__visual" aria-hidden="true">
          <img src={registrationImage} alt="" />
          <div className="login-dialog__brand"><p>SafraDireta</p><span>Conectando o campo a bons negócios.</span></div>
        </div>
        <div className="login-dialog__content">
          <div className="login-dialog__navigation">
            <button type="button" className="login-dialog__back" onClick={() => view === "recovery" ? handleOpenLoginView() : onClose()}><Icon name="back" /> Voltar</button>
            <button type="button" className="icon-button" aria-label="Fechar login" onClick={onClose}><Icon name="close" /></button>
          </div>
          <p className="eyebrow">{view === "login" ? "Acesso" : "Recuperação de acesso"}</p>
          <h2 id="login-title" ref={headingRef} tabIndex={-1}>{view === "login" ? "Entre na sua conta" : "Recuperação de senha"}</h2>
          {view === "login" ? (
            <LoginForm onPreview={onPreview} onRecovery={() => setView("recovery")} onRegister={onRegister} />
          ) : (
            <div className="login-dialog__recovery">
              {!recoveryResult ? (
                <form className="login-form" onSubmit={handleRecoverySubmit} noValidate>
                  <p className="login-form__notice">
                    Informe o e-mail cadastrado para receber um link de redefinição de senha.
                  </p>
                  <div className="login-form__field">
                    <label htmlFor="recovery-email">
                      E-mail <span>*</span>
                    </label>
                    <input
                      id="recovery-email"
                      name="email"
                      type="email"
                      autoComplete="email"
                      placeholder="voce@exemplo.com"
                      value={recoveryEmail}
                      aria-invalid={Boolean(recoveryError)}
                      aria-describedby={recoveryError ? "recovery-email-error" : undefined}
                      onChange={(e) => {
                        setRecoveryEmail(e.target.value);
                        if (recoveryError) setRecoveryError(undefined);
                      }}
                    />
                    {recoveryError && (
                      <p id="recovery-email-error" className="login-form__error" role="alert">
                        {recoveryError}
                      </p>
                    )}
                  </div>
                  <button
                    type="submit"
                    className="button button--primary"
                    disabled={recoverySubmitting}
                  >
                    {recoverySubmitting ? "Enviando..." : "Enviar instruções"}
                  </button>
                  <button
                    type="button"
                    className="button button--outline"
                    onClick={handleOpenLoginView}
                  >
                    Voltar para o login
                  </button>
                </form>
              ) : (
                <div className="login-dialog__recovery-sent">
                  <div className="login-recovery-neutral" role="status">
                    <Icon name="check" />
                    <p>{recoveryResult.mensagem}</p>
                  </div>

                  <button
                    type="button"
                    className="button button--dark"
                    onClick={handleOpenLoginView}
                  >
                    Voltar para o login
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </dialog>
  );
}

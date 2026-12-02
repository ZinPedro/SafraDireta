import { type FormEvent, useEffect, useState } from "react";
import { Icon } from "../../components/Icon";
import { getSession } from "../../context/session";
import type { MarketplaceAd } from "./ads.types";
import { apiCriarDenunciaAnuncio } from "./adsApi";
import {
  AD_REPORT_CATEGORIES,
  AD_REPORT_MAX_DESC_LENGTH,
  AD_REPORT_MIN_DESC_LENGTH,
  categoriaExigeDescricao,
  criarDenunciaAnuncio,
} from "./adReportsStorage";
import type { AdReport, AdReportCategory } from "./adReportsStorage";

interface ReportAdModalProps {
  anuncio: MarketplaceAd;
  denuncianteId: string;
  denuncianteNome: string;
  onClose: () => void;
  onSuccess: (denuncia: AdReport) => void;
}

export function ReportAdModal({
  anuncio,
  denuncianteId,
  denuncianteNome,
  onClose,
  onSuccess,
}: ReportAdModalProps) {
  const [categoria, setCategoria] = useState<AdReportCategory | "">("");
  const [descricao, setDescricao] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [denunciaCriada, setDenunciaCriada] = useState<AdReport | null>(null);

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [onClose]);

  const exigeDescricao = Boolean(categoria && categoriaExigeDescricao(categoria));
  const textoLimpo = descricao.trim();

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setErro(null);

    if (!categoria) {
      setErro("Selecione o motivo principal da denúncia.");
      return;
    }

    if (exigeDescricao && textoLimpo.length < AD_REPORT_MIN_DESC_LENGTH) {
      setErro(
        `Para este motivo, detalhe o ocorrido com pelo menos ${AD_REPORT_MIN_DESC_LENGTH} caracteres.`
      );
      return;
    }

    const session = getSession();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      anuncio.id
    );

    if (session?.token && !session.token.startsWith("admin-") && isUuid) {
      setSubmitting(true);
      try {
        const res = await apiCriarDenunciaAnuncio(
          anuncio.id,
          { categoria, descricao: textoLimpo },
          session.token
        );
        const criada: AdReport = {
          id: res.id,
          protocolo: res.protocolo,
          anuncioId: res.anuncioId || anuncio.id,
          anuncioTitulo: anuncio.titulo,
          vendedorId: anuncio.vendedorId,
          vendedorNome: anuncio.vendedorNome || "Produtor Rural",
          farmName: anuncio.farmName || "Propriedade Rural",
          denuncianteId,
          denuncianteNome,
          categoria: (res.categoria as AdReportCategory) || categoria,
          descricao: textoLimpo,
          status: res.status || "PENDENTE",
          criadoEm: res.criadoEm || new Date().toISOString(),
        };
        setDenunciaCriada(criada);
        onSuccess(criada);
      } catch (err) {
        setErro(
          err instanceof Error
            ? err.message
            : "Não foi possível registrar a denúncia no momento."
        );
      } finally {
        setSubmitting(false);
      }
      return;
    }

    try {
      const criada = criarDenunciaAnuncio({
        anuncio,
        denuncianteId,
        denuncianteNome,
        categoria,
        descricao,
      });
      setDenunciaCriada(criada);
      onSuccess(criada);
    } catch (err) {
      setErro(
        err instanceof Error
          ? err.message
          : "Não foi possível registrar a denúncia no momento."
      );
    }
  };

  return (
    <div
      className="ad-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-ad-modal-title"
      onClick={onClose}
    >
      <div
        className="ad-modal-card ad-report-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="ad-report-modal__header">
          <div className="ad-report-modal__title-wrap">
            <span className="ad-report-modal__icon" aria-hidden="true">
              <Icon name="flag" />
            </span>
            <div>
              <h2 id="report-ad-modal-title">
                {denunciaCriada ? "Denúncia Registrada" : "Denunciar Anúncio"}
              </h2>
              <p className="ad-report-modal__subtitle">
                {anuncio.titulo} · {anuncio.farmName}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="ad-report-modal__close"
            onClick={onClose}
            aria-label="Fechar janela de denúncia"
          >
            <Icon name="close" />
          </button>
        </header>

        {denunciaCriada ? (
          <div className="ad-report-modal__success">
            <div className="ad-report-modal__success-icon" aria-hidden="true">
              <Icon name="shield" />
            </div>
            <h3>Obrigado por ajudar a manter o SafraDireta seguro</h3>
            <p>
              Sua denúncia foi encaminhada de forma confidencial para a fila de análise da nossa equipe de Governança.
            </p>
            <div className="ad-report-modal__protocol">
              <span>Protocolo de acompanhamento</span>
              <strong>{denunciaCriada.protocolo}</strong>
            </div>
            <button
              type="button"
              className="button button--primary button--full"
              onClick={onClose}
            >
              Concluir
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="ad-report-modal__form">
            <fieldset className="ad-report-modal__fieldset">
              <legend>Qual irregularidade você identificou neste lote?</legend>
              <div className="ad-report-modal__options">
                {AD_REPORT_CATEGORIES.map((opt) => {
                  const isSelected = categoria === opt.value;
                  return (
                    <label
                      key={opt.value}
                      className={`ad-report-option ${isSelected ? "ad-report-option--selected" : ""}`}
                    >
                      <input
                        type="radio"
                        name="report-category"
                        value={opt.value}
                        checked={isSelected}
                        onChange={() => {
                          setCategoria(opt.value);
                          setErro(null);
                        }}
                      />
                      <div className="ad-report-option__content">
                        <strong>{opt.label}</strong>
                        <span>{opt.hint}</span>
                      </div>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            <div className="ad-report-modal__desc-field">
              <div className="ad-report-modal__desc-header">
                <label htmlFor="report-ad-description">
                  <strong>
                    Detalhes do ocorrido{" "}
                    {exigeDescricao ? "(obrigatório)" : "(opcional)"}
                  </strong>
                </label>
                <span className="ad-report-modal__counter">
                  {descricao.length}/{AD_REPORT_MAX_DESC_LENGTH}
                </span>
              </div>
              <textarea
                id="report-ad-description"
                className="ad-report-modal__textarea"
                rows={4}
                maxLength={AD_REPORT_MAX_DESC_LENGTH}
                value={descricao}
                onChange={(e) => {
                  setDescricao(e.target.value);
                  if (erro) setErro(null);
                }}
                placeholder={
                  exigeDescricao
                    ? `Descreva com clareza o ocorrido (mínimo de ${AD_REPORT_MIN_DESC_LENGTH} caracteres)...`
                    : "Se desejar, acrescente informações que ajudem nossa equipe de moderação..."
                }
              />
            </div>

            <div className="ad-report-modal__privacy" role="note">
              <Icon name="lock" />
              <span>
                Sua identidade é mantida em <strong>sigilo perante o vendedor</strong> e visível apenas à equipe de Governança do SafraDireta.
              </span>
            </div>

            {erro && (
              <div className="ad-report-modal__error" role="alert">
                <Icon name="alert" />
                <span>{erro}</span>
              </div>
            )}

            <div className="ad-report-modal__actions">
              <button
                type="button"
                className="button button--outline"
                onClick={onClose}
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="button button--primary"
                disabled={!categoria || submitting}
              >
                <Icon name="flag" />
                <span>{submitting ? "Enviando..." : "Enviar Denúncia"}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

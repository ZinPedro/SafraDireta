import { type FormEvent, useState } from "react";
import { Icon } from "../../components/Icon";
import "./reviews.css";

interface ReviewModalProps {
  titulo: string;
  subtitulo: string;
  nomeAvaliado: string;
  onClose: () => void;
  onSubmit: (nota: number, comentario: string) => Promise<void>;
}

const LABELS_NOTA: Record<number, string> = {
  1: "Muito ruim",
  2: "Regular",
  3: "Bom",
  4: "Muito bom",
  5: "Excelente",
};

export function ReviewModal({
  titulo,
  subtitulo,
  nomeAvaliado,
  onClose,
  onSubmit,
}: ReviewModalProps) {
  const [nota, setNota] = useState<number>(0);
  const [hoverNota, setHoverNota] = useState<number>(0);
  const [comentario, setComentario] = useState("");
  const [erro, setErro] = useState<string | null>(null);

  const [sending, setSending] = useState(false);

  const notaVisivel = hoverNota || nota;

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (sending) return;
    if (nota < 1 || nota > 5) {
      setErro("Selecione de 1 a 5 estrelas para enviar sua avaliação.");
      return;
    }
    setErro(null);
    setSending(true);
    try {
      await onSubmit(nota, comentario);
    } catch (error) {
      setErro(error instanceof Error ? error.message : "Não foi possível enviar a avaliação.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      className="review-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="review-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form className="review-modal" onSubmit={handleSubmit} noValidate>
        <div className="review-modal__header">
          <div>
            <h2 id="review-modal-title">{titulo}</h2>
            <p className="review-modal__subtitle">{subtitulo}</p>
          </div>
          <button
            type="button"
            className="icon-button"
            aria-label="Fechar avaliação"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </div>

        <div className="review-modal__target">
          Avaliando: <strong>{nomeAvaliado}</strong>
        </div>

        <div className="review-modal__stars-block">
          <span className="review-modal__label">
            Sua nota (obrigatória) <span style={{ color: "#b91c1c" }}>*</span>
          </span>
          <div
            className="review-stars-row"
            role="radiogroup"
            aria-label="Nota de 1 a 5 estrelas"
            onMouseLeave={() => setHoverNota(0)}
          >
            {[1, 2, 3, 4, 5].map((estrela) => {
              const ativa = estrela <= notaVisivel;
              return (
                <button
                  key={estrela}
                  type="button"
                  role="radio"
                  aria-checked={nota === estrela}
                  aria-label={`${estrela} ${estrela === 1 ? "estrela" : "estrelas"}`}
                  className={`review-star-btn ${ativa ? "review-star-btn--active" : ""}`}
                  onMouseEnter={() => setHoverNota(estrela)}
                  onClick={() => {
                    setNota(estrela);
                    if (erro) setErro(null);
                  }}
                >
                  ★
                </button>
              );
            })}
            {notaVisivel > 0 && (
              <span className="review-stars-caption">
                {notaVisivel},0 — {LABELS_NOTA[notaVisivel]}
              </span>
            )}
          </div>
          {erro && (
            <p className="review-modal__error" role="alert">
              {erro}
            </p>
          )}
        </div>

        <div className="review-modal__field">
          <div className="review-modal__field-top">
            <label htmlFor="review-comment-input">Comentário (opcional)</label>
            <span className="review-modal__counter">{comentario.length}/500</span>
          </div>
          <textarea
            id="review-comment-input"
            rows={4}
            maxLength={500}
            placeholder="Conte como foi a negociação, comunicação, pesagem ou entrega do lote..."
            value={comentario}
            onChange={(e) => setComentario(e.target.value)}
          />
        </div>

        <div className="review-modal__actions">
          <button
            type="button"
            className="button button--outline"
            onClick={onClose}
          >
            Cancelar
          </button>
          <button type="submit" disabled={sending} className="button button--primary">
            Enviar Avaliação
          </button>
        </div>
      </form>
    </div>
  );
}

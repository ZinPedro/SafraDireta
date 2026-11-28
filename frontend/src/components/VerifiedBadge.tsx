import { Icon } from "./Icon";

export const VERIFIED_PRODUCER_TOOLTIP =
  "Produtor verificado — documentação rural e cadastral auditada pelo SafraDireta";

interface VerifiedBadgeProps {
  verified: boolean;
  /**
   * "full": Badge completo para Diretório de Produtores e Perfil Público.
   * "compact": Ícone sutil ao lado do nome da fazenda em anúncios e chat.
   */
  variant?: "full" | "compact";
  /**
   * Quando variant="full" e verified=false, exibe o selo neutro "Produtor Habilitado".
   */
  showUnverifiedLabel?: boolean;
  className?: string;
}

export function VerifiedBadge({
  verified,
  variant = "compact",
  showUnverifiedLabel = false,
  className = "",
}: VerifiedBadgeProps) {
  if (variant === "compact") {
    if (!verified) return null;
    return (
      <span
        className={`verified-icon-compact ${className}`.trim()}
        title="Vendedor Verificado"
        aria-label="Vendedor Verificado"
      >
        <Icon name="check" />
      </span>
    );
  }

  if (verified) {
    return (
      <span
        className={`verified-badge-full verified-badge-full--verified ${className}`.trim()}
        title={VERIFIED_PRODUCER_TOOLTIP}
      >
        <Icon name="shield" />
        <span>Vendedor Verificado</span>
      </span>
    );
  }

  if (!showUnverifiedLabel) return null;

  return (
    <span
      className={`verified-badge-full verified-badge-full--enabled ${className}`.trim()}
      title="Produtor rural habilitado para anunciar no SafraDireta"
    >
      <Icon name="leaf" />
      <span>Produtor Habilitado</span>
    </span>
  );
}

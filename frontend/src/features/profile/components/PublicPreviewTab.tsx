import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import farmImage from "../../../assets/images/farm-landscape.jpeg";
import { Avatar } from "../../../components/Avatar";
import { Icon } from "../../../components/Icon";
import { VERIFIED_PRODUCER_TOOLTIP, VerifiedBadge } from "../../../components/VerifiedBadge";
import { useAuth } from "../../../context/authContext";
import { routes } from "../../../data/site";
import { obterSeloVerificadoProdutor } from "../../admin/adminStorage";
import { formatarNotaMedia } from "../../reviews/reputation";
import { apiObterPerfilPublico } from "../../ads/adsApi";
import "../../reviews/reviews.css";
import { formatPhone, phoneDigits, sellerCategories } from "../profile";
import type { UserProfileData } from "../profile";

export function PublicPreviewTab({ profile }: { profile: UserProfileData }) {
  const { session } = useAuth();
  const [reputation, setReputation] = useState<{ id: string; media: number | null; totalAvaliacoes: number }>();
  const accountId = profile.account.id;
  useEffect(() => {
    let active = true;
    void apiObterPerfilPublico(accountId)
      .then(({ reputacao }) => {
        if (active && reputacao) setReputation({ id: accountId, ...reputacao });
      })
      .catch(() => {});
    return () => { active = false; };
  }, [accountId]);
  const [badgeFromEvent, setBadgeFromEvent] = useState<boolean | undefined>(undefined);
  const hasVerifiedBadge =
    badgeFromEvent !== undefined
      ? badgeFromEvent
      : typeof profile.seller?.hasVerifiedBadge === "boolean"
      ? profile.seller.hasVerifiedBadge
      : obterSeloVerificadoProdutor(profile.account.id);

  useEffect(() => {
    const sync = (event: Event) => {
      const detail = (event as CustomEvent<{ produtorId?: string; hasVerifiedBadge?: boolean }>)?.detail;
      if (detail?.produtorId && detail.produtorId === profile.account.id && typeof detail.hasVerifiedBadge === "boolean") {
        setBadgeFromEvent(detail.hasVerifiedBadge);
      } else {
        setBadgeFromEvent(obterSeloVerificadoProdutor(profile.account.id));
      }
    };
    window.addEventListener("safra:verified-badge-updated", sync);
    return () => window.removeEventListener("safra:verified-badge-updated", sync);
  }, [profile.account.id]);

  const seller = profile.seller;
  if (!seller) return null;
  const labels = sellerCategories.filter((c) => seller.categories.includes(c.value));
  const formattedPhone = seller.publicPhone ? formatPhone(phoneDigits(seller.publicPhone)) : null;

  return (
    <article className="profile-preview" aria-label="Prévia da vitrine pública">
      <p className="corporate__hint">É assim que os compradores veem seu cartão de produtor no mercado. As alterações aparecem aqui depois de salvas.</p>
      <Link
        to={routes.producerProfile(profile.account.id)}
        className="profile-preview__card"
        aria-label="Ver meu perfil público completo"
      >
        <img className="profile-preview__banner" src={seller.bannerUrl || farmImage} alt="" width="1200" height="320" />
        <div className="profile-preview__body">
          <div className="profile-preview__head">
            <Avatar url={session?.avatarUrl} name={profile.account.nome} size={72} className="profile-preview__avatar" />
            <div>
              <VerifiedBadge variant="full" verified={hasVerifiedBadge} showUnverifiedLabel />
              <h2>{seller.farmName || "Nome da propriedade"}</h2>
              {hasVerifiedBadge && (
                <p style={{ margin: "0.2rem 0 0.4rem", fontSize: "0.8rem", color: "#166534" }}>
                  {VERIFIED_PRODUCER_TOOLTIP}
                </p>
              )}
              <div className="profile-preview__meta">
                <p className="profile-preview__location"><Icon name="location" /> {seller.city && seller.state ? `${seller.city} — ${seller.state}` : "Localização não informada"}</p>
                {formattedPhone && (
                  <p className="profile-preview__location"><Icon name="phone" /> {formattedPhone}</p>
                )}
                {(() => {
                  const rep = reputation?.id === accountId ? reputation : undefined;
                  if (!rep) return null;
                  if (rep.totalAvaliacoes === 0) {
                    return (
                      <span className="reputation-pill reputation-pill--empty">
                        Ainda sem avaliações
                      </span>
                    );
                  }
                  return (
                    <span className="reputation-pill">
                      ★ {formatarNotaMedia(rep.media ?? 0)} ({rep.totalAvaliacoes}{" "}
                      {rep.totalAvaliacoes === 1 ? "avaliação" : "avaliações"})
                    </span>
                  );
                })()}
              </div>
            </div>
          </div>
          <h3>Sobre a fazenda</h3>
          <p>{seller.bio || "O produtor ainda não adicionou uma descrição."}</p>
          {labels.length > 0 && (
            <ul className="profile-preview__tags" aria-label="Culturas comercializadas">
              {labels.map((c) => <li key={c.value}>{c.label}</li>)}
            </ul>
          )}
          <span className="button registration__submit profile-preview__contact" aria-hidden="true">
            {formattedPhone ? `Falar com o produtor (${formattedPhone})` : "Falar com o produtor (simulado)"}
          </span>
        </div>
      </Link>
    </article>
  );
}

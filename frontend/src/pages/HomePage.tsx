import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import heroImage from "../assets/images/harvest-sunset.jpeg";
import sellerImage from "../assets/images/farm-landscape.jpeg";
import cattleImage from "../assets/images/categories/cattle.jpg";
import cornImage from "../assets/images/categories/corn.jpg";
import soyImage from "../assets/images/categories/soy.jpg";
import coffeeImage from "../assets/images/categories/coffee.jpg";
import { Icon } from "../components/Icon";
import { VerifiedBadge } from "../components/VerifiedBadge";
import {
  OfferPlaceholder,
  ProducerPlaceholder,
} from "../components/PlaceholderCards";
import { guideSteps, homeFeaturedCategories, otherMarketCategories, routes } from "../data/site";
import type { OpenDevelopmentDialog } from "../data/site";
import { useAuth } from "../context/authContext";
import { Avatar } from "../components/Avatar";
import { listarAnunciosMercado, listarTodosProdutoresPublicos } from "../features/ads/adsStorage";
import type { PublicProducerListItem } from "../features/ads/adsStorage";
import { obterTagsAnuncio } from "../features/ads/ads.types";
import type { MarketplaceAd } from "../features/ads/ads.types";
import "./HomePage.css";

const categoryImages = {
  cattle: cattleImage,
  corn: cornImage,
  soy: soyImage,
  coffee: coffeeImage,
};

export function HomePage({
  onOpenDialog,
}: {
  onOpenDialog: OpenDevelopmentDialog;
}) {
  const { session } = useAuth();
  const navigate = useNavigate();
  const [anuncios, setAnuncios] = useState<MarketplaceAd[]>([]);
  const [produtores, setProdutores] = useState<PublicProducerListItem[]>([]);

  useEffect(() => {
    let isMounted = true;
    const carregar = () => {
      listarAnunciosMercado().then((res) => {
        if (isMounted) setAnuncios(res.slice(0, 6));
      }).catch((error) => {
        if (isMounted) setAnuncios([]);
        console.error("Falha ao carregar o mercado:", error);
      });
      listarTodosProdutoresPublicos().then((res) => {
        if (isMounted) setProdutores(res.slice(0, 3));
      }).catch((error) => {
        if (isMounted) setProdutores([]);
        console.error("Falha ao carregar produtores:", error);
      });
    };
    carregar();
    window.addEventListener("safra:verified-badge-updated", carregar);
    return () => {
      isMounted = false;
      window.removeEventListener("safra:verified-badge-updated", carregar);
    };
  }, []);
  return (
    <>
      <section className="hero" aria-labelledby="hero-title">
        <img
          className="hero__image"
          src={heroImage}
          alt=""
          fetchPriority="high"
          width="1457"
          height="720"
        />
        <div className="container hero__inner">
          <div className="hero__content">
            <p className="eyebrow hero__eyebrow">Do campo à negociação</p>
            <h1 id="hero-title">
              O mercado do
              <br />
              <em>agronegócio</em>
              <br />
              brasileiro
            </h1>
            <p className="hero__description">
              Conectamos produtores rurais e compradores.
              <br className="hero__line-break" /> Café, grãos, gado e muito mais
              — novas oportunidades começam aqui.
            </p>
            <div className="hero__actions">
              <Link className="button button--primary" to={routes.market}>
                Explorar o mercado
                <Icon name="arrow" />
              </Link>
              {session ? (
                <Link className="button button--outline-light" to={routes.profile}>
                  Meu perfil
                </Link>
              ) : (
                <button
                  className="button button--outline-light"
                  type="button"
                  onClick={() => onOpenDialog("registration")}
                >
                  Cadastre-se
                </button>
              )}
            </div>
          </div>
        </div>
      </section>

      <section
        className="section categories-section"
        aria-labelledby="categories-title"
      >
        <div className="container">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Categorias</p>
              <h2 id="categories-title">O que você encontra aqui</h2>
            </div>
            <p className="section-heading__aside">
              Novas categorias ganham espaço
              <br />
              conforme o mercado cresce.
            </p>
          </div>
          <div className="category-grid">
            {homeFeaturedCategories.map((category, index) => (
              <Link
                key={category.id}
                className="category-card"
                to={category.href}
                aria-label={`Ver ofertas de ${category.name}: ${category.description}`}
              >
                <img
                  className="category-card__image"
                  src={categoryImages[category.image]}
                  alt=""
                  loading="lazy"
                  width="640"
                  height="480"
                />
                <span className="category-card__overlay" aria-hidden="true" />
                <span className="category-card__number" aria-hidden="true">
                  0{index + 1}
                </span>
                <span className="category-card__content">
                  <span className="category-card__label">{category.eyebrow}</span>
                  <span className="category-card__title">{category.name}</span>
                  <span className="category-card__description">{category.description}</span>
                  <span className="category-card__explore">
                    Explorar categoria <Icon name="arrow" />
                  </span>
                </span>
              </Link>
            ))}
          </div>
          <div className="category-discovery" aria-labelledby="other-categories-title">
            <div className="category-discovery__intro">
              <p className="eyebrow">Amplie sua busca</p>
              <h3 id="other-categories-title">Outras categorias</h3>
              <p>Explore mais culturas disponíveis no mercado.</p>
            </div>
            <div className="category-discovery__actions">
              <div className="category-discovery__badges" aria-label="Outras culturas">
                {otherMarketCategories.map((category) => (
                  <Link className="category-badge" key={category.name} to={category.href}>
                    {category.name}
                    <Icon name="arrow" />
                  </Link>
                ))}
              </div>
              <Link className="button button--outline category-discovery__cta" to={routes.market}>
                Ver Todas as Categorias no Mercado
                <Icon name="arrow" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section
        className="section offers-section"
        aria-labelledby="offers-title"
      >
        <div className="container">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Encontre novas oportunidades</p>
              <h2 id="offers-title">Ofertas do momento</h2>
            </div>
            <span className="section-heading__aside">
              Os próximos lotes começam aqui.
            </span>
          </div>
          <div className="offer-grid">
            {anuncios.length > 0
              ? anuncios.map((anuncio) => {
                  const [tag1, tag2] = obterTagsAnuncio(anuncio);
                  return (
                    <article
                      key={anuncio.id}
                      className="offer-card offer-card--active"
                      onClick={() => navigate(`/anuncios/${anuncio.id}`)}
                      tabIndex={0}
                      style={{ cursor: "pointer" }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          navigate(`/anuncios/${anuncio.id}`);
                        }
                      }}
                    >
                      <div className="offer-card__top">
                        <span className="badge badge--success">
                          {tag1} · {tag2}
                        </span>
                        <Icon name="leaf" />
                      </div>
                      <h3>{anuncio.titulo}</h3>
                      <p className="offer-card__producer">
                        {anuncio.farmName}
                        <VerifiedBadge
                          variant="compact"
                          verified={Boolean(anuncio.hasVerifiedBadge)}
                        />
                      </p>
                      <p
                        className="offer-card__location"
                        title={`${anuncio.cidade} - ${anuncio.uf}${anuncio.regiaoAproximada ? ` (${anuncio.regiaoAproximada})` : ""}`}
                      >
                        <Icon name="location" />
                        {anuncio.cidade}, {anuncio.uf}
                      </p>
                      <dl className="offer-card__details">
                        <div>
                          <dt>{anuncio.categoria === "GRAOS" ? "Volume" : "Quantidade"}</dt>
                          <dd>
                            {anuncio.categoria === "GRAOS"
                              ? `${anuncio.quantidadeSacas.toLocaleString("pt-BR")} sacas`
                              : `${anuncio.quantidadeCabecas} cabeças`}
                          </dd>
                        </div>
                        <div>
                          <dt>Preço total</dt>
                          <dd>
                            {anuncio.precoTotal.toLocaleString("pt-BR", {
                              style: "currency",
                              currency: "BRL",
                            })}
                          </dd>
                        </div>
                      </dl>
                      <button className="button button--primary button--small" type="button">
                        Ver detalhes do lote
                      </button>
                    </article>
                  );
                })
              : [1, 2, 3, 4, 5, 6].map((index) => (
                  <OfferPlaceholder key={index} index={index} />
                ))}
          </div>
          <div className="section-action">
            <Link className="button button--outline" to={routes.market}>
              Explorar todas as ofertas
              <Icon name="arrow" />
            </Link>
          </div>
        </div>
      </section>

      <section className="section how-section" aria-labelledby="how-title">
        <div className="container">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Como funciona</p>
              <h2 id="how-title">Simples, do primeiro contato à compra</h2>
            </div>
          </div>
          <ol className="steps-grid">
            {guideSteps.map((step) => (
              <li className="step" key={step.number}>
                <span className="step__number" aria-hidden="true">
                  {step.number}
                </span>
                <h3>{step.title}</h3>
                <p>{step.description}</p>
              </li>
            ))}
          </ol>
          <div className="how-section__footer">
            <p>Conheça a jornada que estamos construindo para você.</p>
            <Link className="text-link" to={routes.guide}>
              Ver guia do usuário
              <Icon name="arrow" />
            </Link>
          </div>
        </div>
      </section>

      <section
        className="section producers-section"
        aria-labelledby="producers-title"
      >
        <div className="container">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Gente que faz o campo acontecer</p>
              <h2 id="producers-title">Quem está vendendo</h2>
            </div>
            <span className="section-heading__aside">
              Origem com procedência e negociação direta.
            </span>
          </div>
          <div className="producer-grid">
            {produtores.length > 0
              ? produtores.map((produtor) => (
                  <article
                    key={produtor.id}
                    className="producer-card producer-card--clickable"
                    onClick={() => navigate(routes.producerProfile(produtor.id))}
                    tabIndex={0}
                    style={{ cursor: "pointer" }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        navigate(routes.producerProfile(produtor.id));
                      }
                    }}
                    aria-label={`Conhecer produtor ${produtor.farmName}`}
                  >
                    <Avatar
                      url={produtor.avatarUrl}
                      name={produtor.nome}
                      size={56}
                      className="producer-card__avatar"
                    />
                    <div>
                      <VerifiedBadge
                        variant="full"
                        verified={Boolean(produtor.hasVerifiedBadge)}
                        showUnverifiedLabel
                      />
                      <h3>{produtor.farmName}</h3>
                      <p>
                        <Icon name="location" />
                        {produtor.city}, {produtor.state}
                      </p>
                    </div>
                    <div className="producer-card__footer">
                      <span>{produtor.nome}</span>
                      <span>
                        {produtor.totalAnunciosAtivos > 0
                          ? `${produtor.totalAnunciosAtivos} ${produtor.totalAnunciosAtivos === 1 ? "lote ativo" : "lotes ativos"}`
                          : "Vitrine disponível"}
                      </span>
                    </div>
                  </article>
                ))
              : [1, 2, 3].map((index) => (
                  <ProducerPlaceholder key={index} index={index} />
                ))}
          </div>
          <div className="section-action">
            <Link
              className="button button--outline-light"
              to={routes.producers}
            >
              Conheça os produtores
              <Icon name="arrow" />
            </Link>
          </div>
        </div>
      </section>

      <section className="seller-banner" aria-labelledby="seller-title">
        <img
          className="seller-banner__image"
          src={sellerImage}
          alt=""
          loading="lazy"
          width="2752"
          height="1536"
        />
        <div className="container seller-banner__inner">
          <p className="eyebrow">Para quem vive de produzir</p>
          <h2 id="seller-title">
            Sua próxima colheita
            <br />
            merece o melhor preço.
          </h2>
          <p>
            Aproxime sua produção de novos compradores.
            <br />O próximo capítulo da sua safra começa com uma conexão.
          </p>
          {session ? (
            session.vendedorEstado === "HABILITADO" ? (
              <Link className="button button--primary" to={`${routes.profile}?aba=produtor`}>
                Minha vitrine de produtor
                <Icon name="arrow" />
              </Link>
            ) : session.conta.tipo === "PJ" ? (
              <Link className="button button--primary" to={routes.profile}>
                Acessar perfil corporativo
                <Icon name="arrow" />
              </Link>
            ) : (
              <Link className="button button--primary" to={routes.sellerUpgrade}>
                Habilitar vendas
                <Icon name="arrow" />
              </Link>
            )
          ) : (
            <button
              className="button button--primary"
              type="button"
              onClick={() => onOpenDialog("sellerRegistration")}
            >
              Sou vendedor — quero me cadastrar
              <Icon name="arrow" />
            </button>
          )}
        </div>
      </section>
    </>
  );
}

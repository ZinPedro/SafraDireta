import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { BrowserRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { CartProvider } from "./features/cart/CartProvider";
import { AuthProvider } from "./context/SessionProvider";
import { Header } from "./components/Header";
import { Footer } from "./components/Footer";
import { DevelopmentDialog } from "./components/DevelopmentDialog";
import { LegalDialog } from "./components/LegalDialog";
import { AdminBar } from "./features/admin/AdminBar";
import { LoginDialog } from "./features/login/LoginDialog";
import { ADMIN_SECRET_SLUG, routes } from "./data/site";
import type { DevelopmentFeature } from "./data/site";
import "./App.css";

const RegistrationPage = lazy(() =>
  import("./features/registration/RegistrationPage").then((m) => ({ default: m.RegistrationPage })),
);
const CorporateRegistrationPage = lazy(() =>
  import("./features/corporate-registration/CorporateRegistrationPage").then((m) => ({
    default: m.CorporateRegistrationPage,
  })),
);
const SellerUpgradePage = lazy(() =>
  import("./features/seller-upgrade/SellerUpgradePage").then((m) => ({ default: m.SellerUpgradePage })),
);
const ProfilePage = lazy(() =>
  import("./features/profile/ProfilePage").then((m) => ({ default: m.ProfilePage })),
);
const ResetPasswordPage = lazy(() =>
  import("./features/login/ResetPasswordPage").then((m) => ({ default: m.ResetPasswordPage })),
);
const HomePage = lazy(() => import("./pages/HomePage").then((m) => ({ default: m.HomePage })));
const DevelopmentPage = lazy(() =>
  import("./pages/DevelopmentPage").then((m) => ({ default: m.DevelopmentPage })),
);
const MarketPage = lazy(() =>
  import("./features/ads/MarketPage").then((m) => ({ default: m.MarketPage })),
);
const FavoritesPage = lazy(() =>
  import("./features/ads/FavoritesPage").then((m) => ({ default: m.FavoritesPage })),
);
const AnimalAdCreatePage = lazy(() =>
  import("./features/ads/AnimalAdCreatePage").then((m) => ({ default: m.AnimalAdCreatePage })),
);
const MyAdsPage = lazy(() =>
  import("./features/ads/MyAdsPage").then((m) => ({ default: m.MyAdsPage })),
);
const AdDetailPage = lazy(() =>
  import("./features/ads/AdDetailPage").then((m) => ({ default: m.AdDetailPage })),
);
const AdEditPage = lazy(() =>
  import("./features/ads/AdEditPage").then((m) => ({ default: m.AdEditPage })),
);
const PublicProducerProfilePage = lazy(() =>
  import("./features/ads/PublicProducerProfilePage").then((m) => ({ default: m.PublicProducerProfilePage })),
);
const ProducersPage = lazy(() =>
  import("./features/ads/ProducersPage").then((m) => ({ default: m.ProducersPage })),
);
const NegotiationsPage = lazy(() =>
  import("./features/chat/NegotiationsPage").then((m) => ({ default: m.NegotiationsPage })),
);
const NotificationsPage = lazy(() =>
  import("./features/notifications/NotificationsPage").then((m) => ({ default: m.NotificationsPage })),
);
const CartPage = lazy(() =>
  import("./features/cart/CartPage").then((m) => ({ default: m.CartPage })),
);
const OrdersPage = lazy(() =>
  import("./features/orders/OrdersPage").then((m) => ({ default: m.OrdersPage })),
);
const PaymentPage = lazy(() =>
  import("./features/orders/PaymentPage").then((m) => ({ default: m.PaymentPage })),
);
const AdminDashboardPage = lazy(() =>
  import("./features/admin/AdminDashboardPage").then((m) => ({ default: m.AdminDashboardPage })),
);

const pageTitles: Record<string, string> = {
  [routes.registration]: "Crie sua conta | SafraDireta",
  [routes.corporateRegistration]: "Cadastro Corporativo | SafraDireta",
  [routes.sellerUpgrade]: "Habilitar vendedor | SafraDireta",
  [routes.profile]: "Meu perfil | SafraDireta",
  [routes.favorites]: "Meus Favoritos | SafraDireta",
  [routes.home]: "SafraDireta — Do campo à negociação",
  [routes.market]: "Mercado Agropecuário | SafraDireta",
  [routes.myAds]: "Meus Anúncios | SafraDireta",
  [routes.createAd]: "Cadastrar Lote de Animais | SafraDireta",
  [routes.producers]: "Produtores | SafraDireta",
  [routes.chat]: "Minhas Negociações | SafraDireta",
  [routes.notifications]: "Notificações | SafraDireta",
  [routes.guide]: "Guia do usuário | SafraDireta",
  [ADMIN_SECRET_SLUG]: "Portal de Governança e Moderação | SafraDireta",
};

function Site() {
  const [dialogFeature, setDialogFeature] = useState<DevelopmentFeature | null>(
    null,
  );
  const location = useLocation();
  const navigate = useNavigate();
  const isRegistrationPage =
    location.pathname === routes.registration ||
    location.pathname === routes.corporateRegistration ||
    location.pathname === routes.sellerUpgrade ||
    location.pathname === ADMIN_SECRET_SLUG;

  function openFeature(feature: DevelopmentFeature) {
    if (feature === "registration" || feature === "sellerRegistration") {
      navigate(routes.registration + (feature === "sellerRegistration" ? "?intencao=produtor" : ""), {
        state: { from: location.pathname },
      });
      return;
    }
    setDialogFeature(feature);
  }
  const mainRef = useRef<HTMLElement>(null);
  const previousPathname = useRef(location.pathname);

  useEffect(() => {
    if (location.pathname.startsWith("/anuncios/") && location.pathname.endsWith("/editar")) {
      document.title = "Editar Anúncio | SafraDireta";
    } else if (location.pathname.startsWith("/anuncios/")) {
      document.title = "Ficha Técnica do Lote | SafraDireta";
    } else if (location.pathname.startsWith("/produtor/")) {
      document.title = "Vitrine do Produtor | SafraDireta";
    } else if (location.pathname.startsWith("/negociacoes")) {
      document.title = "Minhas Negociações | SafraDireta";
    } else {
      document.title =
        pageTitles[location.pathname] ?? "Página não encontrada | SafraDireta";
    }

    // Só reseta o scroll e move o foco para o <main> ao navegar entre páginas distintas (pathname diferente).
    // NUNCA executar quando apenas a query string de filtros/busca (?q=..., ?categoria=...) for alterada.
    if (previousPathname.current !== location.pathname) {
      window.scrollTo({ top: 0, behavior: "instant" });
      mainRef.current?.focus({ preventScroll: true });
      previousPathname.current = location.pathname;
    }
  }, [location.pathname]);

  return (
    <>
      <a className="skip-link" href="#main-content">
        Pular para o conteúdo
      </a>
      <AdminBar />
      {!isRegistrationPage && <Header key={location.pathname} onOpenDialog={openFeature} />}
      <main id="main-content" ref={mainRef} tabIndex={-1}>
        <Suspense
          fallback={
            <div className="route-loading" role="status">
              Carregando página…
            </div>
          }
        >
          <Routes>
            <Route path={ADMIN_SECRET_SLUG} element={<AdminDashboardPage />} />
            <Route
              path={routes.registration}
              element={<RegistrationPage onOpenDialog={openFeature} />}
            />
            <Route
              path={routes.sellerUpgrade}
              element={<SellerUpgradePage onOpenDialog={openFeature} />}
            />
            <Route path={routes.profile} element={<ProfilePage onOpenDialog={openFeature} />} />
            <Route
              path={routes.corporateRegistration}
              element={<CorporateRegistrationPage onOpenDialog={openFeature} />}
            />
            <Route path={routes.home} element={<HomePage onOpenDialog={openFeature} />} />
            <Route path={routes.market} element={<MarketPage onOpenDialog={openFeature} />} />
            <Route path={routes.favorites} element={<FavoritesPage onOpenDialog={openFeature} />} />
            <Route
              path={routes.createAd}
              element={<AnimalAdCreatePage onOpenDialog={openFeature} />}
            />
            <Route path={routes.myAds} element={<MyAdsPage onOpenDialog={openFeature} />} />
            <Route path={routes.adEdit} element={<AdEditPage onOpenDialog={openFeature} />} />
            <Route path="/anuncios/:id" element={<AdDetailPage onOpenDialog={openFeature} />} />
            <Route path="/produtor/:id" element={<PublicProducerProfilePage />} />
            <Route
              path={routes.producers}
              element={<ProducersPage onOpenDialog={openFeature} />}
            />
            <Route path={routes.chat} element={<NegotiationsPage onOpenDialog={openFeature} />} />
            <Route
              path="/negociacoes/:chatId"
              element={<NegotiationsPage onOpenDialog={openFeature} />}
            />
            <Route
              path="/negociacoes/anuncio/:anuncioId"
              element={<NegotiationsPage onOpenDialog={openFeature} />}
            />
            <Route
              path={routes.notifications}
              element={<NotificationsPage onOpenDialog={openFeature} />}
            />
            <Route path={routes.cart} element={<CartPage onOpenDialog={openFeature} />} />
            <Route path={routes.orders} element={<OrdersPage onOpenDialog={openFeature} />} />
            <Route
              path="/pedidos/:pedidoId/pagar"
              element={<PaymentPage onOpenDialog={openFeature} />}
            />
            <Route
              path={routes.passwordRecovery}
              element={<ResetPasswordPage onOpenDialog={openFeature} />}
            />
            <Route
              path={routes.guide}
              element={
                <DevelopmentPage
                  title="Seu caminho pelo SafraDireta."
                  description="Estamos preparando um guia para ajudar você a criar sua conta, explorar o mercado e dar os próximos passos."
                  onOpenDialog={openFeature}
                />
              }
            />
            <Route
              path="*"
              element={
                <DevelopmentPage
                  title="Este caminho ainda não foi plantado."
                  description="Não encontramos a página que você procurou. Volte ao início para continuar explorando o SafraDireta."
                  onOpenDialog={openFeature}
                  notFound
                />
              }
            />
          </Routes>
        </Suspense>
      </main>
      {!isRegistrationPage && <Footer onOpenDialog={openFeature} />}
      {dialogFeature === "login" && <LoginDialog
        onClose={() => setDialogFeature(null)}
        onPreview={() => {
          setDialogFeature(null);
          navigate(routes.market);
        }}
        onRegister={() => {
          setDialogFeature(null);
          if (!isRegistrationPage) openFeature("registration");
        }}
      />}
      {(dialogFeature === "terms" || dialogFeature === "privacy") && (
        <LegalDialog
          key={dialogFeature}
          initialTab={dialogFeature}
          onClose={() => setDialogFeature(null)}
        />
      )}
      <DevelopmentDialog
        feature={
          dialogFeature === "login" ||
          dialogFeature === "terms" ||
          dialogFeature === "privacy"
            ? null
            : dialogFeature
        }
        onClose={() => setDialogFeature(null)}
      />
    </>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <CartProvider>
          <Site />
        </CartProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

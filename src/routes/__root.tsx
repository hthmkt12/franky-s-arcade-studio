import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";
import { Toaster } from "sonner";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { CartProvider } from "../lib/cart/CartContext";
import { Header } from "../components/frankys/Header";
import { TopMarquee, BottomMarquee } from "../components/frankys/Marquee";
import { CartDrawer } from "../components/frankys/CartDrawer";
import { PixelHorse } from "../components/frankys/PixelHorse";
import { ArModal } from "../components/frankys/ArModal";
import { SizeGuideModal } from "../components/frankys/SizeGuideModal";

function AnalyticsScripts() {
  const gtmId = import.meta.env.VITE_GTM_ID?.trim();
  const gaId = import.meta.env.VITE_GA_MEASUREMENT_ID?.trim();

  if (gtmId) {
    const gtmScript = `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
})(window,document,'script','dataLayer','${gtmId}');`;

    return <script dangerouslySetInnerHTML={{ __html: gtmScript }} />;
  }

  if (gaId) {
    const gaInit = `window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', '${gaId}');`;

    return (
      <>
        <script async src={`https://www.googletagmanager.com/gtag/js?id=${gaId}`} />
        <script dangerouslySetInnerHTML={{ __html: gaInit }} />
      </>
    );
  }

  return null;
}

function AnalyticsNoScript() {
  const gtmId = import.meta.env.VITE_GTM_ID?.trim();
  if (!gtmId) return null;

  return (
    <noscript>
      <iframe
        src={`https://www.googletagmanager.com/ns.html?id=${gtmId}`}
        height="0"
        width="0"
        style={{ display: "none", visibility: "hidden" }}
        title="gtm-noscript"
      />
    </noscript>
  );
}

function NotFoundComponent() {
  return (
    <div
      className="flex-1 flex flex-col items-center justify-center gap-4 py-16 px-4 text-center checker-bg"
      style={{ fontFamily: "var(--font-arcade)" }}
    >
      <PixelHorse size={10} />
      <h1 style={{ fontSize: 22, letterSpacing: 2 }}>GAME OVER</h1>
      <p style={{ fontSize: 12 }}>THIS PAGE DOES NOT EXIST — INSERT COIN</p>
      <Link
        to="/"
        className="bg-ink text-cream px-4 py-3 rounded-btn border border-ink arcade-bevel"
        style={{ fontSize: 12, letterSpacing: 2 }}
      >
        RETURN HOME
      </Link>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div
      className="flex-1 flex flex-col items-center justify-center gap-4 py-16 px-4 text-center"
      style={{ fontFamily: "var(--font-arcade)" }}
    >
      <h1 style={{ fontSize: 18, letterSpacing: 2 }}>SYSTEM ERROR</h1>
      <p style={{ fontSize: 11 }}>SOMETHING BROKE. TRY AGAIN OR RETURN HOME.</p>
      <div className="flex gap-2">
        <button
          onClick={() => {
            router.invalidate();
            reset();
          }}
          className="bg-ink text-cream px-4 py-3 rounded-btn border border-ink arcade-bevel"
          style={{ fontSize: 10, letterSpacing: 2 }}
        >
          RETRY
        </button>
        <Link
          to="/"
          className="border border-ink px-4 py-3 rounded-btn arcade-bevel"
          style={{ fontSize: 10, letterSpacing: 2 }}
        >
          HOME
        </Link>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Franky's — Handmade Wool Caps" },
      {
        name: "description",
        content:
          "Franky's makes handmade merino wool caps in Portugal. Arcade-shop energy, one warm orange call, cream paper and pixel rules.",
      },
      { property: "og:title", content: "Franky's — Handmade Wool Caps" },
      {
        property: "og:description",
        content: "Handmade merino wool caps from Portugal. Insert coin. Press start.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Press+Start+2P&family=VT323&display=swap",
      },
      { rel: "stylesheet", href: appCss },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
        <AnalyticsScripts />
      </head>
      <body>
        <AnalyticsNoScript />
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  return (
    <QueryClientProvider client={queryClient}>
      <CartProvider>
        <div className="min-h-screen flex flex-col bg-cream text-ink">
          <TopMarquee />
          <Header />
          <main className="flex-1 flex flex-col">
            <Outlet />
          </main>
          <BottomMarquee />
          <CartDrawer />
          <ArModal />
          <SizeGuideModal />

          <Toaster
            position="bottom-center"
            toastOptions={{
              style: {
                fontFamily: "var(--font-arcade)",
                fontSize: 10,
                background: "var(--ink)",
                color: "var(--cream)",
                border: "1px solid var(--ink)",
                borderRadius: 6,
                letterSpacing: 1,
              },
            }}
          />
        </div>
      </CartProvider>
    </QueryClientProvider>
  );
}

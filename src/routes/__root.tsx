import { HeadContent, Outlet, Scripts, createRootRoute } from "@tanstack/react-router";
import type { ReactNode } from "react";

import appCss from "~/styles/app.css?url";
import { LanguageProvider, useLanguage } from "~/components/language";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Noty Print Lab — instant 3D print quotes" },
      {
        name: "description",
        content:
          "Upload an STL, OBJ or 3MF and get an instant 3D printing quote: filament, print time and price in SEK.",
      },
      { name: "theme-color", content: "#08090b" },
    ],
    // Ad review refuses a site with no favicon, so every site starts with one.
    links: [
      { rel: "stylesheet", href: appCss },
      // Vite's base, so the icon still resolves when the site is served from a
      // sub-path (GitHub Pages).
      { rel: "icon", type: "image/png", href: `${import.meta.env.BASE_URL}favicon.png` },
    ],
  }),
  notFoundComponent: NotFound,
  component: RootComponent,
});

function RootComponent() {
  return (
    <RootDocument>
      <LanguageProvider>
        <Outlet />
      </LanguageProvider>
    </RootDocument>
  );
}

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function NotFound() {
  const { t } = useLanguage();
  return <div>{t("notFound")}</div>;
}

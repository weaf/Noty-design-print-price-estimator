import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import tsConfigPaths from "vite-tsconfig-paths";

// GitHub Pages build. The Pages site is a static SPA served from a project
// sub-path, so Vite's base has to match or every asset (and the slicer worker)
// 404s, and TanStack Start has to emit a single client-rendered shell instead of
// an SSR server. Left unset, the dev server and the server build are unchanged.
const pagesBase = process.env.PAGES_BASE;

export default defineConfig({
  base: pagesBase ?? "/",
  server: {
    port: 3000,
    host: true,
    // The dev server can serve source files; never let it serve local secrets,
    // and never let it serve anything outside the site dir. Gotchas this list
    // encodes: a custom `deny` REPLACES Vite's defaults (so .git must be
    // restated), patterns containing "/" match the ABSOLUTE path (so dir
    // patterns need a leading **/), and `allow` left to its default widens to
    // the nearest workspace root.
    fs: {
      strict: true,
      allow: [import.meta.dirname],
      deny: [".env", ".env.*", "*.{crt,pem,key}", "**/.git/**"],
    },
  },
  plugins: [
    tailwindcss(),
    tsConfigPaths({
      projects: ["./tsconfig.json"],
    }),
    tanstackStart(pagesBase ? { spa: { enabled: true } } : {}),
    viteReact(),
  ],
  // The browser slicer (three-slicer) runs in a module worker whose kernel glue
  // uses top-level await, which the default "iife" worker format cannot express.
  worker: { format: "es" },
});

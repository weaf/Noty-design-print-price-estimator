/**
 * GitHub Pages post-build.
 *
 * TanStack Start's SPA mode emits the client-rendered shell as `_shell.html`
 * (the file its own server rewrites every route to). Static Pages has no such
 * rewrite, so:
 *   - `index.html` is the shell, for the site root;
 *   - `404.html` is the shell too — Pages serves it for any unknown path, so a
 *     direct visit to /settings boots the app and the router takes over the URL.
 * `.nojekyll` stops Pages from filtering files whose names start with `_`.
 */
import { copyFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const out = "dist/client";
const shell = [join(out, "index.html"), join(out, "_shell.html")].find((file) => existsSync(file));

if (!shell) {
  console.error("pages-postbuild: no SPA shell in dist/client — the build did not emit one.");
  process.exit(1);
}

copyFileSync(shell, join(out, "index.html"));
copyFileSync(shell, join(out, "404.html"));
writeFileSync(join(out, ".nojekyll"), "");
console.log(`pages-postbuild: shell ${shell} -> index.html + 404.html`);

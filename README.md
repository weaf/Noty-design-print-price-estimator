# Noty Print Lab — print price estimator

Source for the Noty Print Lab 3D-printing quote site
(<https://weaf.github.io/Noty-design-print-price-estimator/>): upload or pick a model,
preview it in 3D, and get a price in SEK before ordering. Built with TanStack Start
(React + Vite + Tailwind) and deployed as a static SPA to GitHub Pages on every push to
`main` (`.github/workflows/deploy-pages.yml`); pull requests run typecheck, unit tests
and the Pages build in CI (`.github/workflows/ci.yml`).

## Prices live in `prices.json`

`prices.json` at the root of this repository is the live price file. The site fetches it
(raw GitHub URL, 30-minute cache) and falls back to its shipped defaults if it cannot be
read. **Committing a change to `prices.json` is what changes real prices** — the site's `/settings`
page only previews print parameters — it saves nothing. The price is material
(grams × kr/kg) plus machine time (hours × `machine.hourlyRate`), with no minimum
charge (owner decision 2026-12-27).

## Fallback estimate calibration

When the browser slicer cannot run, the quote falls back to a geometry
estimate whose print time is extruded volume divided by
`machine.effectiveFlowMm3s`, plus a per-layer cost. That flow is calibrated
(3,2 mm³/s since 2026-12-27) against real slices of the sample models, which
implied 2,7–3,6 mm³/s; see the comment on `effectiveFlowMm3s` in
`src/lib/pricing.config.ts`. Re-check it if print speeds change materially.

## Licence obligation: three-slicer is AGPL-3.0

Estimation uses [`three-slicer`](https://www.npmjs.com/package/three-slicer), the OrcaSlicer
port compiled to WebAssembly (which in turn depends on `three-slicer-viewer`). Both are
**AGPL-3.0** licensed.

Offering this site to the public over a network therefore obliges us to offer the complete
corresponding source of the program — including any modifications we make to those
libraries — to every visitor. Keeping this repository public (with the site source and
`prices.json` in it) is how that obligation is met. If this repository is ever made
private, the AGPL obligation is not met unless the source is published some other way, and
the site's use of `three-slicer` would need to be reconsidered.

## Languages

The UI is Swedish/English with a SV/EN switcher in the header (no i18n
library): typed dictionaries in `src/lib/i18n.ts`, saved choice in
localStorage, otherwise Swedish browsers get Swedish and everyone else
English. The quote email and number format follow the chosen language.

## Running locally

```sh
bun install
bun run dev      # http://localhost:3000
bun run build:pages   # static SPA as deployed to GitHub Pages
bun run typecheck     # after a build (generates the route tree)
bun run test          # bun:test unit tests for the pricing logic
```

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

## Coloured models: preview and per-filament price

A coloured 3MF previews in its colours and prices per filament. Both colour
channels are read (`src/lib/colors.ts`, `src/lib/mesh.ts`): standard 3MF
material data (`m:colorgroup`/`m:basematerials` + triangle `pid`/`p1..p3`)
and Orca/Bambu facet painting (`paint_color` split trees, palette from
`Metadata/project_settings.config` `filament_colour`) — brepia_viewer's Orca
Color export writes both. Coloured OBJ vertex colours work too.

When the model uses at most sixteen filaments, the painting is loaded into
the slicer (`prepare` + `importPaint`, `extruder_count` set) and the
per-colour grams/metres are the kernel's per-tool statistics
(`filament_mm_by_tool`), prime-tower/purge included and shown separately.
The chosen material (PLA/PETG) applies to every filament. Past sixteen
colours — or when the geometry estimate replaces the slice — the total is
distributed by coloured surface area and labelled as an estimated split.
Split-triangle painting previews as its dominant colour per facet.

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

## Model handoff protocol v1 (postMessage)

Another site can hand a model straight to this quote tool instead of asking
the visitor to download and re-upload it. brepia_viewer
(<https://viewer.notydesign.se>) is the first sender; the protocol is generic
so other senders can implement it the same way.

Flow:

1. The sender opens this site in a new window (`window.open`), keeping the
   `Window` reference.
2. When the quote tool has loaded and `window.opener` exists, it posts
   `{ type: "brepia:print-service-ready", version: 1 }` to the opener
   (targetOrigin `"*"` — the message carries no data).
3. The sender answers by posting the model to this site's origin:

   ```js
   quoteWindow.postMessage(
     {
       type: "brepia:print-service-handoff",
       version: 1,
       file: {
         name: "snake.3mf", // .3mf, .stl or .obj
         mimeType: "model/3mf",
         data: arrayBuffer, // the file contents, max 100 MB
       },
       model: {
         name: "Flexible snake", // optional display name
         sourceUrl: "https://viewer.notydesign.se/…", // optional
       },
     },
     "https://weaf.github.io",
   );
   ```

4. The quote tool validates the message (see below), loads the model exactly
   like an upload, shows a notice that it was received, and acknowledges with
   `{ type: "brepia:print-service-received", version: 1 }` posted back to the
   sender's origin.

Validation and origin rules:

- A handoff is accepted **only** when `event.origin` is exactly
  `https://viewer.notydesign.se`. Any other origin is ignored silently, as
  are messages with the wrong `type`/`version`, a file name without a
  `.3mf`/`.stl`/`.obj` extension, data that is not an `ArrayBuffer`, or data
  that is empty or larger than 100 MB (the same limit as a manual upload).
- Senders must post the handoff to this site's exact origin, never `"*"`,
  so the model file cannot leak to another page that happens to occupy the
  window. The ready message is the only one sent with `"*"`, because it
  contains no data and the opener's origin is not known in advance.
- Nothing is uploaded anywhere: the model moves between two browser windows
  on the visitor's own machine and is sliced locally, like an upload.

Optional pre-sliced estimate: a sender that has already sliced the model
with the standard parameters or a named preset may attach the result as
`printEstimate` — only on an exact parameter match. When the metadata
validates (version/source, dimensions within the build volume, plausible
time and grams, 1–16 filaments with `#RRGGBB` colours, prime tower within
the total, material PLA/PETG) and matches the handed-over model's
dimensions, the quote is shown instantly from the metadata — grams per
colour, prime tower, time and dimensions — clearly labelled
pre-calculated, with prices always computed from `prices.json`. Missing
or invalid metadata is ignored silently and the model is sliced as usual.
If the visitor picks another material or a scale other than 100 %, the
metadata no longer applies and a real slice runs instead.

```js
printEstimate: {
  version: 1,
  source: "pre-sliced",
  modelId: "ball-buddies",
  presetName: "Pac man", // optional
  parameterHash: "…", // identifies the exact parameter set
  dimensionsMm: { x: 148.3, y: 102.5, z: 140.5 },
  printTimeSeconds: 72960,
  filaments: [{ colorHex: "#FFCC05", grams: 87.4 }],
  primeTowerGrams: 19.8, // optional, included in the filament total
  profile: { printer: "Snapmaker U1", material: "PLA" },
}
```

To allow another sender origin, add it to the allowlist in
`src/lib/handoff.ts` (`HANDOFF_ORIGIN`) — deliberately a code change, not a
runtime setting, so the set of trusted senders is reviewable in git history.

## Running locally

```sh
bun install
bun run dev      # http://localhost:3000
bun run build:pages   # static SPA as deployed to GitHub Pages
bun run typecheck     # after a build (generates the route tree)
bun run test          # bun:test unit tests for the pricing logic
```

# Noty Print Lab — print price estimator

Source for the notydesign.se 3D-printing quote site: upload or pick a model, preview it in
3D, and get a price in SEK before ordering. Built with TanStack Start (React + Vite +
Tailwind).

## Prices live in `prices.json`

`prices.json` at the root of this repository is the live price file. The site fetches it
(raw GitHub URL, 30-minute cache) and falls back to its shipped defaults if it cannot be
read. **Committing a change to `prices.json` is what changes real prices** — editing the
site's `/settings` page only stages values until they are exported and committed here.

## Licence obligation: three-slicer is AGPL-3.0

Estimation uses [`three-slicer`](https://www.npmjs.com/package/three-slicer), the OrcaSlicer
port compiled to WebAssembly, together with `three-slicer-viewer`. Both are **AGPL-3.0**
licensed.

Offering this site to the public over a network therefore obliges us to offer the complete
corresponding source of the program — including any modifications we make to those
libraries — to every visitor. Keeping this repository public (with the site source and
`prices.json` in it) is how that obligation is met. If this repository is ever made
private, the AGPL obligation is not met unless the source is published some other way, and
the site's use of `three-slicer` would need to be reconsidered.

## Running locally

```sh
bun install
bun run dev      # http://localhost:3000
bun run build
bun run start
```

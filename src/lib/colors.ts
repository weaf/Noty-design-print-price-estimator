/**
 * Model colours: what a 3MF (or coloured OBJ) says about which filament goes
 * where, in the shape the viewer, the slicer and the quote each need.
 *
 * Two colour channels exist in the wild and brepia_viewer's Orca Color
 * export writes both:
 *  - standard 3MF material data (`m:colorgroup` / `m:basematerials`, triangle
 *    `pid` + `p1`/`p2`/`p3`) — RGB per triangle/vertex, no filament meaning;
 *  - Orca/Bambu facet painting (`paint_color` per triangle, a hex-encoded
 *    split tree whose leaves are filament states 1..16) with the palette in
 *    `Metadata/project_settings.config` (`filament_colour`).
 *
 * Painting state N is extruder N; the slicer reports filament per tool with
 * state 1 as tool 0, and unpainted facets also print on tool 0 — so slot
 * index 0 below is both "first palette colour" and the default filament.
 */

/** Painting supports sixteen filaments (states 1..16); RGB palettes can be larger. */
export const MAX_PAINT_FILAMENTS = 16;

/** Neutral colour for uncoloured facets of an otherwise coloured model. */
export const UNCOLORED_HEX = "#A0A0A0";

export type MeshColors = {
  /** Palette in filament-slot order, `#RRGGBB` uppercase. Slot 0 is the default tool. */
  palette: string[];
  /** Dominant palette slot per triangle; -1 = uncoloured (prints on slot 0). */
  triangleSlot: Int32Array;
  /** Linear-sRGB RGB per vertex, ready for three.js vertex colours. */
  vertexColors: Float32Array;
  /**
   * Coloured surface-area share per palette slot (uncoloured area counted to
   * slot 0, paint split trees weighted by leaf area). Sums to 1. This is the
   * fallback split when the slicer cannot report per-filament grams.
   */
  areaShare: number[];
  /**
   * Facet painting for the slicer's `importPaint`, when the model uses at
   * most sixteen filaments: facet indices into the triangle soup and the
   * newline-joined paint codes, in the same order. Null when there is
   * nothing to paint (one colour) or too many colours to paint.
   */
  paint: { facets: Int32Array; hex: string; extruderCount: number } | null;
};

/** `#RRGGBB` or `#RRGGBBAA` (any case) -> `#RRGGBB` uppercase, else null. */
export function normaliseHex(value: string | null | undefined): string | null {
  if (!value) return null;
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(value.trim());
  return m ? `#${m[1].toUpperCase()}` : null;
}

/** sRGB hex -> linear-sRGB triple, the working space three.js renders in. */
export function hexToLinearRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return [channel((n >> 16) & 255), channel((n >> 8) & 255), channel(n & 255)];
}

/**
 * The paint code for a whole facet in one filament slot (0-based):
 * state 1 is `4`, state 2 is `8`, states 3..16 are `<state-3>C` in hex —
 * the leaf encoding of the split-tree format below.
 */
export function paintCodeForSlot(slot: number): string {
  const state = slot + 1;
  if (state === 1) return "4";
  if (state === 2) return "8";
  if (state >= 3 && state <= MAX_PAINT_FILAMENTS) return `${(state - 3).toString(16).toUpperCase()}C`;
  throw new Error(`No paint code for filament slot ${slot}`);
}

/**
 * Decode an Orca `paint_color` split tree into area shares per filament
 * state (1..16; state 0 inherits the default tool). The wire format reads
 * right-to-left: each nibble's low bits are the split count, the high bits
 * the special vertex (or, for a leaf, the state; state 3 escapes into
 * following nibbles). Split children subdivide the facet by edge midpoints,
 * so their area fractions are fixed per split count. Returns null on a
 * malformed code — a bad paint string must not lose the model.
 */
export function decodePaintShares(code: string): Map<number, number> | null {
  if (!code || code.length > 2_000_000 || !/^[0-9A-Fa-f]+$/.test(code)) return null;
  const upper = code.toUpperCase();
  let cursor = upper.length - 1;
  const read = () => (cursor < 0 ? -1 : parseInt(upper[cursor--], 16));
  // Child area fractions in decoded index order, per split count.
  const CHILD_AREA: Record<number, number[]> = {
    1: [0.5, 0.5],
    2: [0.25, 0.25, 0.5],
    3: [0.25, 0.25, 0.25, 0.25],
  };
  const shares = new Map<number, number>();
  const walk = (weight: number, depth: number): boolean => {
    if (depth > 24) return false;
    const tag = read();
    if (tag < 0) return false;
    const splits = tag & 3;
    const side = tag >> 2;
    if (splits === 0) {
      let state = side;
      if (state === 3) {
        let ext = read();
        if (ext < 0) return false;
        while (ext === 15) {
          state += 15;
          if (state > MAX_PAINT_FILAMENTS) return false;
          ext = read();
          if (ext < 0) return false;
        }
        state += ext;
      }
      if (state > MAX_PAINT_FILAMENTS) return false;
      shares.set(state, (shares.get(state) ?? 0) + weight);
      return true;
    }
    if (side > 2 || (splits === 3 && side !== 0)) return false;
    // Child order on the wire is reversed.
    for (let i = splits; i >= 0; i--) {
      if (!walk(weight * CHILD_AREA[splits][i], depth + 1)) return false;
    }
    return true;
  };
  if (!walk(1, 0) || cursor !== -1) return null;
  return shares;
}

/** Dominant filament state of a paint code (largest area share), or null. */
export function dominantPaintState(code: string): number | null {
  const shares = decodePaintShares(code);
  if (!shares) return null;
  let best: number | null = null;
  let bestShare = -1;
  for (const [state, share] of shares) {
    if (share > bestShare) {
      best = state;
      bestShare = share;
    }
  }
  return best;
}

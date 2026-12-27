import { strFromU8, unzipSync } from "fflate";
import {
  decodePaintShares,
  dominantPaintState,
  hexToLinearRgb,
  normaliseHex,
  paintCodeForSlot,
  UNCOLORED_HEX,
  type MeshColors,
} from "./colors";
import type { MeshMetrics } from "./estimate";

export type { MeshColors };

/** A triangle soup in millimetres, Z-up (as STL / 3MF / most CAD exports are). */
export type ParsedMesh = {
  name: string;
  positions: Float32Array;
  metrics: MeshMetrics;
  /** [width, depth, height] in mm */
  dims: [number, number, number];
  /** Filament colours when the file carries them (coloured 3MF / OBJ), else null. */
  colors: MeshColors | null;
};

/** Parse failure with a stable code, so the UI can show it in the visitor's language. */
export class MeshParseError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const num = (s: string | null | undefined, fallback = 0) => {
  const n = Number(s);
  return Number.isFinite(n) ? n : fallback;
};

/* ------------------------------------------------------------------ metrics */

export function computeMetrics(positions: Float32Array): MeshMetrics {
  const triangleCount = Math.floor(positions.length / 9);
  if (triangleCount === 0) throw new MeshParseError("noTriangles", "That file contains no triangles.");

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) throw new MeshParseError("noCoordinates", "The model has no valid coordinates.");

  // Reference point keeps the signed-volume sum numerically stable far from origin.
  const rx = (minX + maxX) / 2, ry = (minY + maxY) / 2, rz = (minZ + maxZ) / 2;
  // A face needs support once it tilts more than 45° below horizontal, i.e. its
  // unit normal drops below -cos(45°) in Z.
  const cosThreshold = Math.cos(Math.PI / 4);
  const bedTolerance = 0.5; // mm — flat faces on the plate don't need support

  let signedVolume = 0;
  let surfaceArea = 0;
  let overhangArea = 0;

  for (let t = 0; t < triangleCount; t++) {
    const o = t * 9;
    const ax = positions[o] - rx, ay = positions[o + 1] - ry, az = positions[o + 2] - rz;
    const bx = positions[o + 3] - rx, by = positions[o + 4] - ry, bz = positions[o + 5] - rz;
    const cx = positions[o + 6] - rx, cy = positions[o + 7] - ry, cz = positions[o + 8] - rz;

    // cross(b - a, c - a)
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const area2 = Math.sqrt(nx * nx + ny * ny + nz * nz);

    signedVolume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    surfaceArea += area2 / 2;

    if (area2 > 0) {
      const normalZ = nz / area2;
      const triMinZ = Math.min(positions[o + 2], positions[o + 5], positions[o + 8]);
      if (normalZ < -cosThreshold && triMinZ > minZ + bedTolerance) overhangArea += area2 / 2;
    }
  }

  const width = maxX - minX, depth = maxY - minY, height = maxZ - minZ;
  const bboxVolume = Math.max(0, width * depth * height);

  let volume = Math.abs(signedVolume);
  if (!Number.isFinite(volume) || volume <= 0) volume = bboxVolume * 0.3; // open / non-manifold mesh
  volume = Math.min(volume, bboxVolume);

  return {
    volumeMm3: volume,
    surfaceAreaMm2: surfaceArea,
    overhangAreaMm2: overhangArea,
    heightMm: height,
    widthMm: width,
    depthMm: depth,
    triangles: triangleCount,
  };
}

/* -------------------------------------------------------------------- STL */

function parseBinaryStl(buffer: ArrayBuffer): Float32Array {
  const view = new DataView(buffer);
  const count = view.getUint32(80, true);
  const positions = new Float32Array(count * 9);
  let o = 84;
  for (let i = 0; i < count; i++) {
    o += 12; // facet normal, recomputed from the vertices
    for (let j = 0; j < 9; j++) {
      positions[i * 9 + j] = view.getFloat32(o, true);
      o += 4;
    }
    o += 2; // attribute byte count
  }
  return positions;
}

function parseAsciiStl(text: string): Float32Array {
  const values: number[] = [];
  const re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    values.push(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  if (values.length < 9) throw new MeshParseError("stlNoTriangles", "Could not read any triangles from that STL.");
  return new Float32Array(values.slice(0, Math.floor(values.length / 9) * 9));
}

function parseStl(buffer: ArrayBuffer): Float32Array {
  if (buffer.byteLength >= 84) {
    const view = new DataView(buffer);
    const count = view.getUint32(80, true);
    if (count > 0 && 84 + count * 50 === buffer.byteLength) return parseBinaryStl(buffer);
  }
  const text = new TextDecoder().decode(buffer);
  if (/vertex/i.test(text)) return parseAsciiStl(text);
  if (buffer.byteLength >= 84) return parseBinaryStl(buffer);
  throw new MeshParseError("stlDamaged", "That STL file looks empty or damaged.");
}

/* ------------------------------------------------------------------ colours */

/**
 * Assemble the colour channels a parser collected into MeshColors: vertex
 * colours for the viewer, area shares for the fallback split, and facet
 * painting for the slicer when the model fits its sixteen filaments.
 */
function buildColors(
  positions: Float32Array,
  palette: string[],
  triangleSlot: Int32Array,
  vertexHex: (string | null)[],
  paintCodes: (string | null)[] | null,
): MeshColors | null {
  const triangles = Math.floor(positions.length / 9);
  if (palette.length === 0 || triangles === 0) return null;

  const vertexColors = new Float32Array((positions.length / 3) * 3);
  const rgbCache = new Map<string, [number, number, number]>();
  const rgb = (hex: string) => {
    let cached = rgbCache.get(hex);
    if (!cached) {
      cached = hexToLinearRgb(hex);
      rgbCache.set(hex, cached);
    }
    return cached;
  };
  for (let v = 0; v < positions.length / 3; v++) {
    const tri = Math.floor(v / 3);
    const slot = triangleSlot[tri];
    const hex = vertexHex[v] ?? (slot >= 0 ? palette[slot] : undefined) ?? UNCOLORED_HEX;
    const [r, g, b] = rgb(hex);
    vertexColors[v * 3] = r;
    vertexColors[v * 3 + 1] = g;
    vertexColors[v * 3 + 2] = b;
  }

  // Area shares: paint split trees weight by leaf area, plain triangles by
  // their slot; uncoloured area belongs to the default filament (slot 0),
  // which is where the slicer prints it.
  const areaShare = new Array<number>(palette.length).fill(0);
  let totalArea = 0;
  for (let t = 0; t < triangles; t++) {
    const o = t * 9;
    const ux = positions[o + 3] - positions[o], uy = positions[o + 4] - positions[o + 1], uz = positions[o + 5] - positions[o + 2];
    const vx = positions[o + 6] - positions[o], vy = positions[o + 7] - positions[o + 1], vz = positions[o + 8] - positions[o + 2];
    const area =
      Math.sqrt((uy * vz - uz * vy) ** 2 + (uz * vx - ux * vz) ** 2 + (ux * vy - uy * vx) ** 2) / 2;
    if (!(area > 0)) continue;
    totalArea += area;
    const code = paintCodes?.[t];
    const shares = code ? decodePaintShares(code) : null;
    if (shares) {
      for (const [state, share] of shares) {
        const slot = state === 0 ? 0 : state - 1;
        if (slot < palette.length) areaShare[slot] += area * share;
      }
    } else {
      areaShare[Math.max(0, triangleSlot[t])] += area;
    }
  }
  if (totalArea > 0) for (let i = 0; i < areaShare.length; i++) areaShare[i] /= totalArea;

  // Facet painting for the slicer: the file's own paint codes where it has
  // them, synthesised whole-facet codes from the slot otherwise. Slot 0 is
  // the default tool and needs no mark. More than sixteen used filaments
  // cannot be painted; the quote then splits by area share instead.
  const usedSlots = areaShare.flatMap((share, slot) => (share > 0 ? [slot] : []));
  const maxSlot = usedSlots.length ? Math.max(...usedSlots) : 0;
  let paint: MeshColors["paint"] = null;
  if (usedSlots.length >= 2 && maxSlot < 16) {
    const facets: number[] = [];
    const codes: string[] = [];
    for (let t = 0; t < triangles; t++) {
      const code = paintCodes?.[t];
      if (code && decodePaintShares(code)) {
        facets.push(t);
        codes.push(code.toUpperCase());
      } else if (triangleSlot[t] >= 1) {
        facets.push(t);
        codes.push(paintCodeForSlot(triangleSlot[t]));
      }
    }
    if (facets.length > 0) {
      paint = { facets: new Int32Array(facets), hex: codes.join("\n"), extruderCount: maxSlot + 1 };
    }
  }

  return { palette, triangleSlot, vertexColors, areaShare, paint };
}

/* -------------------------------------------------------------------- OBJ */

function parseObj(text: string): { positions: Float32Array; colors: MeshColors | null } {
  const verts: number[] = [];
  const vertHex: (string | null)[] = [];
  const out: number[] = [];
  const outHex: (string | null)[] = [];
  const triHex: (string | null)[] = [];

  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("v ")) {
      const p = trimmed.slice(2).trim().split(/\s+/);
      verts.push(num(p[0]), num(p[1]), num(p[2]));
      // Vertex colours ride along as `v x y z r g b` (0..1, sometimes 0..255).
      let hex: string | null = null;
      if (p.length >= 6) {
        const rgb = [num(p[3], -1), num(p[4], -1), num(p[5], -1)];
        if (rgb.every((v) => v >= 0)) {
          const scale = rgb.some((v) => v > 1) ? 1 : 255;
          hex =
            "#" +
            rgb
              .map((v) => Math.max(0, Math.min(255, Math.round(v * scale))).toString(16).padStart(2, "0"))
              .join("")
              .toUpperCase();
        }
      }
      vertHex.push(hex);
    }
  }
  const vertexCount = verts.length / 3;
  const resolve = (token: string) => {
    const idx = parseInt(token.split("/")[0], 10);
    if (!Number.isFinite(idx) || idx === 0) return -1;
    return idx > 0 ? idx - 1 : vertexCount + idx;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("f ")) continue;
    const tokens = trimmed.slice(2).trim().split(/\s+/);
    const idx = tokens.map(resolve).filter((i) => i >= 0 && i < vertexCount);
    for (let i = 2; i < idx.length; i++) {
      const tri = [idx[0], idx[i - 1], idx[i]];
      for (const vi of tri) {
        out.push(verts[vi * 3], verts[vi * 3 + 1], verts[vi * 3 + 2]);
        outHex.push(vertHex[vi]);
      }
      // The triangle's filament is its dominant vertex colour.
      const hexes = tri.map((vi) => vertHex[vi]).filter((h): h is string => h !== null);
      triHex.push(hexes.sort((a, b) => hexes.filter((h) => h === b).length - hexes.filter((h) => h === a).length)[0] ?? null);
    }
  }
  if (out.length < 9) throw new MeshParseError("objNoFaces", "Could not read any faces from that OBJ.");
  const positions = new Float32Array(out);

  let colors: MeshColors | null = null;
  if (triHex.some((h) => h !== null)) {
    const palette: string[] = [];
    const slotFor = new Map<string, number>();
    for (const hex of triHex) {
      if (hex && !slotFor.has(hex)) {
        slotFor.set(hex, palette.length);
        palette.push(hex);
      }
    }
    const triangleSlot = new Int32Array(triHex.map((hex) => (hex ? (slotFor.get(hex) ?? -1) : -1)));
    colors = buildColors(positions, palette, triangleSlot, outHex, null);
  }
  return { positions, colors };
}

/* -------------------------------------------------------------------- 3MF */

type Mat4 = number[]; // row-major 4x4

const IDENTITY: Mat4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

function parseTransform(value: string | null): Mat4 {
  if (!value) return IDENTITY;
  const n = value.trim().split(/\s+/).map(Number);
  if (n.length !== 12 || n.some((v) => !Number.isFinite(v))) return IDENTITY;
  // 3MF stores a 4x3 matrix (3 basis rows + translation row) in row-major order.
  return [n[0], n[1], n[2], 0, n[3], n[4], n[5], 0, n[6], n[7], n[8], 0, n[9], n[10], n[11], 1];
}

function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Array(16).fill(0);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[r * 4 + k] * b[k * 4 + c];
      out[r * 4 + c] = sum;
    }
  }
  return out;
}

function unitScale(unit: string | null): number {
  switch ((unit ?? "millimeter").toLowerCase()) {
    case "micron": return 0.001;
    case "centimeter": return 10;
    case "inch": return 25.4;
    case "foot": return 304.8;
    case "meter": return 1000;
    default: return 1;
  }
}

/* ------------------------------------------------------------- XML reading */

/**
 * The slice of XML the 3MF reader needs: local tag names, attributes by
 * local name, element children. DOMParser does it in the browser; a small
 * tokenizer covers headless runs (tests) so both paths feed the same tree.
 */
type XmlNode = { tag: string; attrs: Record<string, string>; children: XmlNode[] };

const localName = (name: string) => name.split(":").pop()?.toLowerCase() ?? name.toLowerCase();

function decodeEntities(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/g, "&");
}

function parseXmlMini(text: string): XmlNode | null {
  const root: XmlNode = { tag: "#root", attrs: {}, children: [] };
  const stack: XmlNode[] = [root];
  let i = 0;
  while (i < text.length) {
    const lt = text.indexOf("<", i);
    if (lt === -1) break;
    if (text.startsWith("<!--", lt)) {
      const end = text.indexOf("-->", lt + 4);
      if (end === -1) return null;
      i = end + 3;
      continue;
    }
    if (text.startsWith("<![CDATA[", lt)) {
      const end = text.indexOf("]]>", lt + 9);
      if (end === -1) return null;
      i = end + 3;
      continue;
    }
    if (text.startsWith("<?", lt) || text.startsWith("<!", lt)) {
      const end = text.indexOf(">", lt + 2);
      if (end === -1) return null;
      i = end + 1;
      continue;
    }
    // Find the tag end, respecting quoted attribute values.
    let j = lt + 1;
    let quote = "";
    while (j < text.length) {
      const ch = text[j];
      if (quote) {
        if (ch === quote) quote = "";
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === ">") break;
      j++;
    }
    if (j >= text.length) return null;
    const inner = text.slice(lt + 1, j);
    i = j + 1;
    if (inner.startsWith("/")) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const selfClosing = inner.endsWith("/");
    const body = selfClosing ? inner.slice(0, -1) : inner;
    const nameMatch = /^([^\s/>]+)/.exec(body);
    if (!nameMatch) continue;
    const node: XmlNode = { tag: localName(nameMatch[1]), attrs: {}, children: [] };
    const attrRe = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m: RegExpExecArray | null;
    while ((m = attrRe.exec(body)) !== null) {
      node.attrs[localName(m[1])] = decodeEntities(m[2] ?? m[3] ?? "");
    }
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push(node);
  }
  return root.children[0] ?? null;
}

function parseXml(text: string): XmlNode | null {
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(text, "application/xml");
    const el = doc.documentElement;
    if (!el || doc.getElementsByTagName("parsererror").length > 0) return null;
    const convert = (node: Element): XmlNode => {
      const attrs: Record<string, string> = {};
      for (const attr of Array.from(node.attributes)) attrs[localName(attr.name)] = attr.value;
      return {
        tag: localName(node.tagName),
        attrs,
        children: Array.from(node.children).map(convert),
      };
    };
    return convert(el);
  }
  return parseXmlMini(text);
}

function findAll(node: XmlNode, tag: string, out: XmlNode[] = []): XmlNode[] {
  for (const child of node.children) {
    if (child.tag === tag) out.push(child);
    findAll(child, tag, out);
  }
  return out;
}

const childNamed = (node: XmlNode, tag: string) => node.children.find((c) => c.tag === tag);

/* -------------------------------------------------------------------- 3MF */

function parse3mf(buffer: ArrayBuffer): { positions: Float32Array; colors: MeshColors | null } {
  const files = unzipSync(new Uint8Array(buffer));
  const modelName = Object.keys(files).find((k) => k.toLowerCase().endsWith(".model"));
  if (!modelName) throw new MeshParseError("threeMfNoModel", "That 3MF has no model inside it.");

  const root = parseXml(strFromU8(files[modelName]));
  if (!root) throw new MeshParseError("threeMfUnreadable", "That 3MF model file could not be read.");

  // Standard material colour groups, by resource id.
  const groups = new Map<string, string[]>();
  for (const tag of ["colorgroup", "basematerials"]) {
    for (const group of findAll(root, tag)) {
      const id = group.attrs.id;
      if (!id || groups.has(id)) continue;
      const colors = group.children
        .map((c) => normaliseHex(c.attrs.color ?? c.attrs.displaycolor))
        .filter((c): c is string => c !== null);
      if (colors.length > 0) groups.set(id, colors);
    }
  }

  // Orca project palette: filament_colour in Metadata/project_settings.config.
  let filamentPalette: string[] | null = null;
  const settingsName = Object.keys(files).find((k) =>
    k.toLowerCase().endsWith("metadata/project_settings.config"),
  );
  if (settingsName) {
    try {
      const settings = JSON.parse(strFromU8(files[settingsName])) as Record<string, unknown>;
      const raw = settings.filament_colour ?? settings.filament_color;
      if (Array.isArray(raw)) {
        const colors = raw.map((c) => normaliseHex(typeof c === "string" ? c : null));
        if (colors.length > 0 && colors.every((c) => c !== null)) filamentPalette = colors as string[];
      }
    } catch {
      // A broken settings file must not lose the model; standard colours remain.
    }
  }

  const objects = new Map<string, XmlNode>();
  for (const el of findAll(root, "object")) {
    const id = el.attrs.id;
    if (id && !objects.has(id)) objects.set(id, el);
  }

  const scale = unitScale(root.attrs.unit ?? null);
  const scaleMat: Mat4 = [scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, 1];
  const out: number[] = [];
  const vertexHex: (string | null)[] = [];
  const triGroupSlot: number[] = []; // p1 index into its colour group, -1 = none
  const triGroupId: (string | null)[] = [];
  const triPaint: (string | null)[] = [];

  type Inherited = { pid: string | null; pindex: number };
  const emit = (el: XmlNode, matrix: Mat4, depth: number, inherited: Inherited) => {
    if (depth > 8) return;
    const own: Inherited = {
      pid: el.attrs.pid ?? inherited.pid,
      pindex: el.attrs.pindex !== undefined ? num(el.attrs.pindex, -1) : inherited.pindex,
    };
    const mesh = childNamed(el, "mesh");
    if (mesh) {
      const verts: number[] = [];
      const verticesEl = childNamed(mesh, "vertices");
      for (const v of verticesEl ? findAll(verticesEl, "vertex") : []) {
        verts.push(num(v.attrs.x), num(v.attrs.y), num(v.attrs.z));
      }
      const count = verts.length / 3;
      const trianglesEl = childNamed(mesh, "triangles");
      for (const tri of trianglesEl ? findAll(trianglesEl, "triangle") : []) {
        const ids = [num(tri.attrs.v1, -1), num(tri.attrs.v2, -1), num(tri.attrs.v3, -1)];
        if (ids.some((i) => i < 0 || i >= count)) continue;
        const pid = tri.attrs.pid ?? own.pid;
        const group = pid ? groups.get(pid) : undefined;
        const pIndices = [tri.attrs.p1, tri.attrs.p2, tri.attrs.p3].map((p) =>
          p !== undefined ? num(p, -1) : own.pindex,
        );
        for (let k = 0; k < 3; k++) {
          const i = ids[k];
          const x = verts[i * 3], y = verts[i * 3 + 1], z = verts[i * 3 + 2];
          out.push(
            x * matrix[0] + y * matrix[4] + z * matrix[8] + matrix[12],
            x * matrix[1] + y * matrix[5] + z * matrix[9] + matrix[13],
            x * matrix[2] + y * matrix[6] + z * matrix[10] + matrix[14],
          );
          vertexHex.push(group && pIndices[k] >= 0 ? (group[pIndices[k]] ?? null) : null);
        }
        triGroupSlot.push(group ? pIndices[0] : -1);
        triGroupId.push(group ? pid : null);
        const paint = tri.attrs.paint_color ?? tri.attrs.mmu_segmentation ?? null;
        triPaint.push(paint && decodePaintShares(paint) ? paint.toUpperCase() : null);
      }
    }
    for (const comp of findAll(el, "component")) {
      const child = objects.get(comp.attrs.objectid ?? "");
      if (child) {
        emit(
          child,
          multiply(matrix, parseTransform(comp.attrs.transform ?? null)),
          depth + 1,
          {
            pid: comp.attrs.pid ?? own.pid,
            pindex: comp.attrs.pindex !== undefined ? num(comp.attrs.pindex, -1) : own.pindex,
          },
        );
      }
    }
  };

  const build = findAll(root, "build")[0];
  const items = build ? findAll(build, "item") : [];
  if (items.length > 0) {
    for (const item of items) {
      const obj = objects.get(item.attrs.objectid ?? "");
      if (obj) {
        emit(obj, multiply(scaleMat, parseTransform(item.attrs.transform ?? null)), 0, {
          pid: item.attrs.pid ?? null,
          pindex: item.attrs.pindex !== undefined ? num(item.attrs.pindex, -1) : -1,
        });
      }
    }
  } else {
    for (const obj of objects.values()) emit(obj, scaleMat, 0, { pid: null, pindex: -1 });
  }

  if (out.length < 9) throw new MeshParseError("threeMfNoGeometry", "That 3MF model has no printable geometry.");
  const positions = new Float32Array(out);
  const triangles = Math.floor(positions.length / 9);

  // Palette: the Orca filament palette wins (its order is the filament
  // order), then the standard colour group the triangles reference.
  const referencedGroupId = triGroupId.find((id) => id !== null) ?? null;
  const groupPalette = referencedGroupId ? groups.get(referencedGroupId) : undefined;
  const hasPaint = triPaint.some((p) => p !== null);
  const hasStandard = triGroupSlot.some((s) => s >= 0);
  if (!filamentPalette && !groupPalette && !hasPaint) return { positions, colors: null };

  let palette: string[] = filamentPalette ?? groupPalette ?? [];
  const triangleSlot = new Int32Array(triangles).fill(-1);
  let maxSlot = -1;
  for (let t = 0; t < triangles; t++) {
    const code = triPaint[t];
    const state = code ? dominantPaintState(code) : null;
    if (state !== null) {
      triangleSlot[t] = state === 0 ? 0 : state - 1;
    } else if (triGroupSlot[t] >= 0) {
      // Standard slot: direct when the palette is that group (or the Orca
      // palette mirroring it), else matched by colour.
      const hex = vertexHex[t * 3];
      const byHex = hex ? palette.indexOf(hex) : -1;
      triangleSlot[t] =
        filamentPalette && groupPalette && filamentPalette.length !== groupPalette.length && byHex >= 0
          ? byHex
          : triGroupSlot[t];
    }
    if (triangleSlot[t] > maxSlot) maxSlot = triangleSlot[t];
  }
  // Painting without a palette (or past its end): neutral slots, so the
  // per-filament split still works even when the colours are unknown.
  while (palette.length <= maxSlot) palette = [...palette, UNCOLORED_HEX];
  if (palette.length === 0 || (!hasPaint && !hasStandard)) return { positions, colors: null };
  // A single standard colour with no painting is just a coloured model;
  // buildColors keeps it for the preview and the quote stays one line.
  const colors = buildColors(positions, palette, triangleSlot, vertexHex, hasPaint ? triPaint : null);
  return { positions, colors };
}

/* ------------------------------------------------------------------- entry */

export function parseMeshFile(fileName: string, buffer: ArrayBuffer): ParsedMesh {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  let positions: Float32Array;
  let colors: MeshColors | null = null;
  switch (ext) {
    case "stl": positions = parseStl(buffer); break;
    case "obj": ({ positions, colors } = parseObj(new TextDecoder().decode(buffer))); break;
    case "3mf": ({ positions, colors } = parse3mf(buffer)); break;
    default: throw new MeshParseError("unsupported", "Upload an STL, OBJ or 3MF file.");
  }
  const metrics = computeMetrics(positions);
  return {
    name: fileName,
    positions,
    metrics,
    dims: [metrics.widthMm, metrics.depthMm, metrics.heightMm],
    colors,
  };
}

/* --------------------------------------------------------------- binary STL */

/**
 * The mesh as a binary STL, uniformly scaled — what the server slices.
 * Written here rather than posting the original file so 3MF and OBJ uploads
 * reach the slicer as the same geometry the viewer is showing, at the chosen
 * scale.
 */
export function toBinaryStl(positions: Float32Array, scale: number): ArrayBuffer {
  const triangles = Math.floor(positions.length / 9);
  const buffer = new ArrayBuffer(84 + triangles * 50);
  const view = new DataView(buffer);
  view.setUint32(80, triangles, true);
  let offset = 84;
  for (let t = 0; t < triangles; t++) {
    offset += 12; // facet normal, left zero: the slicer works it out from the vertices
    const base = t * 9;
    for (let k = 0; k < 9; k++) {
      view.setFloat32(offset, positions[base + k] * scale, true);
      offset += 4;
    }
    offset += 2; // attribute byte count
  }
  return buffer;
}

/* ----------------------------------------------------------- sample models */

type Triangle = readonly [number, number, number][];

function soup(triangles: Triangle[]): Float32Array {
  const out = new Float32Array(triangles.length * 9);
  triangles.forEach((tri, i) => {
    tri.forEach((p, j) => {
      out[i * 9 + j * 3] = p[0];
      out[i * 9 + j * 3 + 1] = p[1];
      out[i * 9 + j * 3 + 2] = p[2];
    });
  });
  return out;
}

function cube(size = 20): Triangle[] {
  const s = size;
  const A: [number, number, number] = [0, 0, 0], B: [number, number, number] = [s, 0, 0];
  const C: [number, number, number] = [s, s, 0], D: [number, number, number] = [0, s, 0];
  const E: [number, number, number] = [0, 0, s], F: [number, number, number] = [s, 0, s];
  const G: [number, number, number] = [s, s, s], H: [number, number, number] = [0, s, s];
  return [
    [A, D, C], [A, C, B],
    [E, F, G], [E, G, H],
    [A, B, F], [A, F, E],
    [B, C, G], [B, G, F],
    [C, D, H], [C, H, G],
    [D, A, E], [D, E, H],
  ];
}

function cylinder(radius = 15, height = 60, segments = 64): Triangle[] {
  const tris: Triangle[] = [];
  const ring = (z: number) =>
    Array.from({ length: segments }, (_, i): [number, number, number] => {
      const a = (i / segments) * Math.PI * 2;
      return [Math.cos(a) * radius, Math.sin(a) * radius, z];
    });
  const bottom = ring(0), top = ring(height);
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    tris.push([bottom[i], bottom[j], top[j]], [bottom[i], top[j], top[i]]);
  }
  const cBottom: [number, number, number] = [0, 0, 0];
  const cTop: [number, number, number] = [0, 0, height];
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    tris.push([cBottom, bottom[j], bottom[i]], [cTop, top[i], top[j]]);
  }
  return tris;
}

function torus(majorRadius = 25, minorRadius = 8, segU = 64, segV = 32): Triangle[] {
  const tris: Triangle[] = [];
  const point = (u: number, v: number): [number, number, number] => {
    const au = (u / segU) * Math.PI * 2;
    const av = (v / segV) * Math.PI * 2;
    const rr = majorRadius + minorRadius * Math.cos(av);
    return [rr * Math.cos(au), rr * Math.sin(au), minorRadius * Math.sin(av) + minorRadius];
  };
  for (let u = 0; u < segU; u++) {
    for (let v = 0; v < segV; v++) {
      const a = point(u, v), b = point(u + 1, v), c = point(u + 1, v + 1), d = point(u, v + 1);
      tris.push([a, b, c], [a, c, d]);
    }
  }
  return tris;
}

export type SampleModel = { id: string; name: string; note: string; mesh: ParsedMesh };

export function sampleModels(): SampleModel[] {
  const make = (id: string, name: string, note: string, tris: Triangle[]): SampleModel => {
    const positions = soup(tris);
    const metrics = computeMetrics(positions);
    return { id, name, note, mesh: { name, positions, metrics, dims: [metrics.widthMm, metrics.depthMm, metrics.heightMm], colors: null } };
  };
  return [
    make("cube", "Calibration cube", "20 × 20 × 20 mm", cube(20)),
    make("cylinder", "Cylinder", "Ø30 × 60 mm", cylinder(15, 60)),
    make("torus", "Torus", "Ø66 × 16 mm", torus(25, 8)),
  ];
}

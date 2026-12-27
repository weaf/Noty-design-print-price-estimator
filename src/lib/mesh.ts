import { strFromU8, unzipSync } from "fflate";
import type { MeshMetrics } from "./estimate";

/** A triangle soup in millimetres, Z-up (as STL / 3MF / most CAD exports are). */
export type ParsedMesh = {
  name: string;
  positions: Float32Array;
  metrics: MeshMetrics;
  /** [width, depth, height] in mm */
  dims: [number, number, number];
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

/* -------------------------------------------------------------------- OBJ */

function parseObj(text: string): Float32Array {
  const verts: number[] = [];
  const out: number[] = [];

  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("v ")) {
      const p = trimmed.slice(2).trim().split(/\s+/);
      verts.push(num(p[0]), num(p[1]), num(p[2]));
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
      for (const vi of [idx[0], idx[i - 1], idx[i]]) {
        out.push(verts[vi * 3], verts[vi * 3 + 1], verts[vi * 3 + 2]);
      }
    }
  }
  if (out.length < 9) throw new MeshParseError("objNoFaces", "Could not read any faces from that OBJ.");
  return new Float32Array(out);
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

function parse3mf(buffer: ArrayBuffer): Float32Array {
  if (typeof DOMParser === "undefined") throw new MeshParseError("threeMfNeedsBrowser", "3MF needs a browser to read.");
  const files = unzipSync(new Uint8Array(buffer));
  const modelName = Object.keys(files).find((k) => k.toLowerCase().endsWith(".model"));
  if (!modelName) throw new MeshParseError("threeMfNoModel", "That 3MF has no model inside it.");

  const xml = new DOMParser().parseFromString(strFromU8(files[modelName]), "application/xml");
  const root = xml.documentElement;
  if (!root || root.getElementsByTagName("parsererror").length > 0) {
    throw new MeshParseError("threeMfUnreadable", "That 3MF model file could not be read.");
  }

  const objects = new Map<string, Element>();
  for (const el of Array.from(root.getElementsByTagName("object"))) {
    const id = el.getAttribute("id");
    if (id && !objects.has(id)) objects.set(id, el);
  }

  const scale = unitScale(root.getAttribute("unit"));
  const scaleMat: Mat4 = [scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, 1];
  const out: number[] = [];

  const emit = (el: Element, matrix: Mat4, depth: number) => {
    if (depth > 8) return;
    const mesh = Array.from(el.children).find((c) => c.tagName.toLowerCase() === "mesh");
    if (mesh) {
      const verts: number[] = [];
      for (const v of Array.from(mesh.getElementsByTagName("vertex"))) {
        verts.push(num(v.getAttribute("x")), num(v.getAttribute("y")), num(v.getAttribute("z")));
      }
      const count = verts.length / 3;
      for (const tri of Array.from(mesh.getElementsByTagName("triangle"))) {
        const ids = [num(tri.getAttribute("v1"), -1), num(tri.getAttribute("v2"), -1), num(tri.getAttribute("v3"), -1)];
        if (ids.some((i) => i < 0 || i >= count)) continue;
        for (const i of ids) {
          const x = verts[i * 3], y = verts[i * 3 + 1], z = verts[i * 3 + 2];
          out.push(
            x * matrix[0] + y * matrix[4] + z * matrix[8] + matrix[12],
            x * matrix[1] + y * matrix[5] + z * matrix[9] + matrix[13],
            x * matrix[2] + y * matrix[6] + z * matrix[10] + matrix[14],
          );
        }
      }
    }
    for (const comp of Array.from(el.getElementsByTagName("component"))) {
      const child = objects.get(comp.getAttribute("objectid") ?? "");
      if (child) emit(child, multiply(matrix, parseTransform(comp.getAttribute("transform"))), depth + 1);
    }
  };

  const build = root.getElementsByTagName("build")[0];
  const items = build ? Array.from(build.getElementsByTagName("item")) : [];
  if (items.length > 0) {
    for (const item of items) {
      const obj = objects.get(item.getAttribute("objectid") ?? "");
      if (obj) emit(obj, multiply(scaleMat, parseTransform(item.getAttribute("transform"))), 0);
    }
  } else {
    for (const obj of objects.values()) emit(obj, scaleMat, 0);
  }

  if (out.length < 9) throw new MeshParseError("threeMfNoGeometry", "That 3MF model has no printable geometry.");
  return new Float32Array(out);
}

/* ------------------------------------------------------------------- entry */

export function parseMeshFile(fileName: string, buffer: ArrayBuffer): ParsedMesh {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  let positions: Float32Array;
  switch (ext) {
    case "stl": positions = parseStl(buffer); break;
    case "obj": positions = parseObj(new TextDecoder().decode(buffer)); break;
    case "3mf": positions = parse3mf(buffer); break;
    default: throw new MeshParseError("unsupported", "Upload an STL, OBJ or 3MF file.");
  }
  const metrics = computeMetrics(positions);
  return {
    name: fileName,
    positions,
    metrics,
    dims: [metrics.widthMm, metrics.depthMm, metrics.heightMm],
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
    return { id, name, note, mesh: { name, positions, metrics, dims: [metrics.widthMm, metrics.depthMm, metrics.heightMm] } };
  };
  return [
    make("cube", "Calibration cube", "20 × 20 × 20 mm", cube(20)),
    make("cylinder", "Cylinder", "Ø30 × 60 mm", cylinder(15, 60)),
    make("torus", "Torus", "Ø66 × 16 mm", torus(25, 8)),
  ];
}

import { createFileRoute } from "@tanstack/react-router";
import { buildQuote, type MeshMetrics } from "~/lib/estimate";
import { defaultSettings } from "~/lib/pricing.config";
import { ensureSlicer, sliceModel, MAX_SLICE_BYTES, type SlicedNumbers } from "~/lib/slicer.server";

const FIELDS: (keyof MeshMetrics)[] = [
  "volumeMm3",
  "surfaceAreaMm2",
  "overhangAreaMm2",
  "heightMm",
  "widthMm",
  "depthMm",
  "triangles",
];

function readMetrics(value: unknown): MeshMetrics | null {
  let body = value;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return null;
    }
  }
  if (typeof body !== "object" || body === null) return null;
  const source = body as Record<string, unknown>;
  const metrics = {} as MeshMetrics;
  for (const field of FIELDS) {
    const raw = source[field];
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) return null;
    metrics[field] = raw;
  }
  if (metrics.volumeMm3 <= 0 || metrics.triangles < 1) return null;
  return metrics;
}

type QuoteRequest = {
  metrics: MeshMetrics;
  materialId?: string;
  scalePercent: number;
  /** the model itself, as a binary STL, so the server can slice it */
  model: Uint8Array | null;
};

async function readRequest(request: Request): Promise<QuoteRequest | { error: string }> {
  const contentType = request.headers.get("content-type") ?? "";

  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    const metrics = readMetrics(form.get("metrics"));
    if (!metrics) return { error: "Could not read the model measurements." };
    const scale = Number(form.get("scalePercent"));
    const materialId = form.get("materialId");
    const file = form.get("model");
    let model: Uint8Array | null = null;
    if (file instanceof File && file.size > 0 && file.size <= MAX_SLICE_BYTES) {
      model = new Uint8Array(await file.arrayBuffer());
    }
    return {
      metrics,
      materialId: typeof materialId === "string" && materialId ? materialId : undefined,
      scalePercent: Number.isFinite(scale) ? scale : 100,
      model,
    };
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return { error: "Expected a JSON body." };
  }
  const source = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const metrics = readMetrics(source.metrics);
  if (!metrics) return { error: "Could not read the model measurements." };
  return {
    metrics,
    materialId: typeof source.materialId === "string" ? source.materialId : undefined,
    scalePercent: typeof source.scalePercent === "number" ? source.scalePercent : 100,
    model: null,
  };
}

/**
 * Public quote — the fallback used only when the browser slice cannot run. The
 * browser sends the mesh measurements, the model itself (as a scaled binary STL)
 * and the chosen material — never a rate and never a print setting. The server
 * slices it with the shipped print profile; the browser re-prices the returned
 * grams and seconds with the live prices.json. The response carries only what
 * the public page displays.
 */
export const Route = createFileRoute("/api/quote")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let parsed: QuoteRequest | { error: string };
        try {
          parsed = await readRequest(request);
        } catch {
          return Response.json({ error: "Could not read the request." }, { status: 400 });
        }
        if ("error" in parsed) {
          return Response.json({ error: parsed.error }, { status: 400 });
        }

        const settings = defaultSettings;
        const material =
          settings.materials.find((m) => m.id === parsed.materialId) ??
          settings.materials[0] ??
          null;

        let sliced: SlicedNumbers | null = null;
        if (parsed.model && material) {
          // If a rebuild has wiped CuraEngine this starts the reinstall in the
          // background and answers with the estimate; later quotes slice.
          await ensureSlicer();
          sliced = await sliceModel(parsed.model, settings, material.densityGcm3);
        }

        const quote = buildQuote({
          metrics: parsed.metrics,
          settings,
          materialId: parsed.materialId,
          scalePercent: parsed.scalePercent,
          sliced,
        });
        return Response.json({ quote }, { headers: { "cache-control": "no-store" } });
      },
    },
  },
});

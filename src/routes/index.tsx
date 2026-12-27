import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { ModelViewer } from "~/components/ModelViewer";
import { QuoteRequestForm } from "~/components/QuoteRequestForm";
import { buildQuote, type Quote } from "~/lib/estimate";
import { cachedPrices, loadPrices } from "~/lib/prices";
import type { Settings } from "~/lib/pricing.config";
import { parseMeshFile, sampleModels, toBinaryStl, type ParsedMesh } from "~/lib/mesh";

export const Route = createFileRoute("/")({
  component: Home,
});

const ACCEPTED = ["stl", "obj", "3mf"];
const MAX_BYTES = 100 * 1024 * 1024;
const MIN_SCALE = 25;
const MAX_SCALE = 300;

/** Swedish decimal comma everywhere a number is shown. */
const dec = (value: number, digits = 1) => value.toFixed(digits).replace(".", ",");
const kr = (value: number) => `${dec(value, 2)} kr`;
const grams = (value: number) => `${dec(value)} g`;
const mm = (value: number) => dec(value);

function duration(seconds: number) {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function Home() {
  const [mesh, setMesh] = useState<ParsedMesh | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  // No prices are shown until the live file (or a fresh cache of it) has
  // loaded — the shipped defaults must never flash on screen as if live.
  const [settings, setSettings] = useState<Settings | null>(() => cachedPrices());
  const [materialId, setMaterialId] = useState(() => cachedPrices()?.materials[0]?.id ?? "");
  const [scalePercent, setScalePercent] = useState(100);
  /** Free text in the scale field while typing; null follows scalePercent. */
  const [scaleText, setScaleText] = useState<string | null>(null);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  /** Identifies the newest quote request, so a slow slice cannot overwrite a newer one. */
  const sliceToken = useRef(0);
  const [samples] = useState(() => sampleModels());
  const materials = settings?.materials ?? [];

  // The live prices and print settings: prices.json, cached for 30 minutes, and
  // the shipped defaults when it cannot be read. These values are what the
  // browser slice is made with, so an edit to the file changes the quote.
  useEffect(() => {
    let cancelled = false;
    void loadPrices().then((loaded) => {
      if (cancelled) return;
      setSettings(loaded);
      setMaterialId((current) =>
        loaded.materials.some((material) => material.id === current)
          ? current
          : (loaded.materials[0]?.id ?? ""),
      );
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const requestQuote = useCallback(
    async (target: ParsedMesh, chosenMaterial: string, scale: number) => {
      if (!settings) return;
      const token = ++sliceToken.current;
      setLoadingQuote(true);
      // The model goes to the slicer as a binary STL at the chosen scale.
      const stl = toBinaryStl(target.positions, scale / 100);

      try {
        // Slice it here, in the visitor's browser (OrcaSlicer compiled to WASM),
        // with the print settings from prices.json. Nothing is uploaded, and the
        // grams and the print time come out of the G-code. There is no server to
        // fall back on: this is the whole slicer.
        let estimateReason: string | null = null;
        try {
          const { sliceInBrowser, sliceFailureText } = await import("~/lib/slicer.browser");
          const outcome = await sliceInBrowser(stl, settings, chosenMaterial);
          if (token !== sliceToken.current) return;
          if (outcome.slice) {
            setQuote(
              buildQuote({
                metrics: target.metrics,
                settings,
                materialId: chosenMaterial,
                scalePercent: scale,
                sliced: outcome.slice,
              }),
            );
            return;
          }
          if (outcome.failure) estimateReason = sliceFailureText(outcome.failure);
        } catch {
          estimateReason = "the slicer could not start in this browser";
        }
        if (token !== sliceToken.current) return;

        // No slice: the geometry estimate, computed here and labelled with
        // the reason the slicer did not produce numbers.
        setQuote(
          buildQuote({
            metrics: target.metrics,
            settings,
            materialId: chosenMaterial,
            scalePercent: scale,
            estimateReason,
          }),
        );
      } finally {
        if (token === sliceToken.current) setLoadingQuote(false);
      }
    },
    [settings],
  );

  // Re-quote whenever the model, the material, the scale or the settings change.
  useEffect(() => {
    if (!mesh || !materialId || !settings) return;
    const timer = setTimeout(() => void requestQuote(mesh, materialId, scalePercent), 200);
    return () => clearTimeout(timer);
  }, [mesh, materialId, scalePercent, settings, requestQuote]);

  const showModel = useCallback((parsed: ParsedMesh) => {
    setError(null);
    setMesh(parsed);
    setQuote(null);
  }, []);

  /** Commit the scale field's free text, clamped — typing is never clamped. */
  const commitScaleText = useCallback(() => {
    if (scaleText === null) return;
    const next = Number(scaleText.replace(",", "."));
    if (Number.isFinite(next) && scaleText.trim() !== "") {
      setScalePercent(Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(next))));
    }
    setScaleText(null);
  }, [scaleText]);

  const handleFiles = useCallback(
    async (files: FileList | File[]) => {
      const file = Array.from(files)[0];
      if (!file) return;
      const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
      if (!ACCEPTED.includes(ext)) {
        setError("That file type isn't supported — upload an STL, OBJ or 3MF.");
        return;
      }
      if (file.size > MAX_BYTES) {
        setError("That file is larger than 100 MB.");
        return;
      }
      setParsing(true);
      setError(null);
      try {
        const buffer = await file.arrayBuffer();
        // Let the dropzone repaint before the (synchronous) parse takes over.
        await new Promise((resolve) => setTimeout(resolve, 0));
        showModel(parseMeshFile(file.name, buffer));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not read that file.");
      } finally {
        setParsing(false);
      }
    },
    [showModel],
  );

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    if (event.dataTransfer.files.length) void handleFiles(event.dataTransfer.files);
  };

  const breakdown = quote?.breakdown;
  const scaleFactor = scalePercent / 100;
  const dims = quote?.dimensionsMm ?? {
    widthMm: (mesh?.metrics.widthMm ?? 0) * scaleFactor,
    depthMm: (mesh?.metrics.depthMm ?? 0) * scaleFactor,
    heightMm: (mesh?.metrics.heightMm ?? 0) * scaleFactor,
  };
  const chosenMaterial = materials.find((material) => material.id === materialId);
  const bed = settings?.buildVolume;
  const tooLargeForBed =
    bed !== undefined && (dims.widthMm > bed.xMm || dims.depthMm > bed.yMm || dims.heightMm > bed.zMm);

  return (
    <div className="flex min-h-dvh flex-col bg-[#08090b] text-zinc-100">
      <header className="z-20 flex h-16 shrink-0 items-center justify-between border-b border-white/5 px-5 sm:px-8">
        <div className="flex items-center gap-3">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-white/10 text-[15px] font-semibold tracking-tight text-white">
            n
          </span>
          <div className="leading-none">
            <p className="text-[15px] font-semibold tracking-tight text-white">
              notydesign<span className="text-zinc-500"> / print lab</span>
            </p>
            <p className="mt-1 text-[11px] uppercase tracking-[0.18em] text-zinc-500">3D print quoting</p>
          </div>
        </div>
        <div className="flex items-center gap-4">
          <p className="hidden text-xs text-zinc-500 sm:block">Instant estimate · no account needed</p>
          <Link
            to="/settings"
            className="rounded-full border border-white/15 px-3.5 py-1.5 text-xs text-zinc-300 transition hover:bg-white/10"
          >
            Settings
          </Link>
        </div>
      </header>

      <main className="grid flex-1 lg:h-[calc(100dvh_-_4rem)] lg:flex-none lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_400px] lg:grid-rows-[minmax(0,1fr)] lg:overflow-hidden">
        {/* Stage */}
        <section
          className="relative min-h-[58vh] overflow-hidden lg:min-h-0 lg:h-full"
          onDragEnter={(event) => {
            event.preventDefault();
            dragDepth.current += 1;
            setDragging(true);
          }}
          onDragOver={(event) => event.preventDefault()}
          onDragLeave={() => {
            dragDepth.current -= 1;
            if (dragDepth.current <= 0) {
              dragDepth.current = 0;
              setDragging(false);
            }
          }}
          onDrop={onDrop}
        >
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_35%,rgba(120,140,170,0.10),transparent_65%)]" />

          {mesh ? (
            <div className="absolute inset-0">
              <ModelViewer positions={mesh.positions} modelKey={mesh.name} />
            </div>
          ) : (
            <div className="absolute inset-0 grid place-items-center px-5">
              <label
                htmlFor="model-upload"
                className={`flex w-full max-w-lg cursor-pointer flex-col items-center gap-4 rounded-2xl border border-dashed px-8 py-14 text-center transition-colors ${
                  dragging ? "border-white/40 bg-white/[0.06]" : "border-white/10 bg-white/[0.02] hover:border-white/25 hover:bg-white/[0.04]"
                }`}
              >
                <CubeIcon />
                <div>
                  <p className="text-base font-medium text-white">
                    {parsing ? "Reading your model…" : "Drop your model here"}
                  </p>
                  <p className="mt-1 text-sm text-zinc-400">STL, OBJ or 3MF · up to 100 MB</p>
                </div>
                <span className="rounded-full border border-white/15 bg-white/5 px-4 py-1.5 text-xs font-medium text-zinc-200">
                  Choose a file
                </span>
              </label>
            </div>
          )}

          {/* Model info + model switching */}
          <div className="absolute inset-x-0 bottom-0 flex flex-col gap-3 bg-gradient-to-t from-[#08090b] via-[#08090b]/70 to-transparent p-4 sm:p-5">
            {mesh && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-400">
                <span className="max-w-[22rem] truncate font-medium text-zinc-200">{mesh.name}</span>
                <span className="text-zinc-600">·</span>
                <span>
                  {mm(dims.widthMm)} × {mm(dims.depthMm)} × {mm(dims.heightMm)} mm
                </span>
                <span className="text-zinc-600">·</span>
                <span>{dec((mesh.metrics.volumeMm3 * scaleFactor ** 3) / 1000)} cm³</span>
                {tooLargeForBed && (
                  <>
                    <span className="text-zinc-600">·</span>
                    <span className="text-amber-300">
                      larger than the {bed?.xMm} × {bed?.yMm} × {bed?.zMm} mm build volume
                    </span>
                  </>
                )}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="model-upload"
                className="cursor-pointer rounded-full border border-white/15 bg-white/10 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-white/15"
              >
                {mesh ? "Upload another" : "Upload a model"}
              </label>
              <span className="text-[11px] uppercase tracking-[0.14em] text-zinc-500">Samples</span>
              {samples.map((sample) => {
                const active = mesh?.name === sample.mesh.name;
                return (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => showModel(sample.mesh)}
                    className={`rounded-full border px-3.5 py-1.5 text-xs transition ${
                      active
                        ? "border-white/30 bg-white text-zinc-900"
                        : "border-white/10 bg-white/[0.04] text-zinc-300 hover:border-white/25 hover:text-white"
                    }`}
                  >
                    {sample.name}
                  </button>
                );
              })}
            </div>
          </div>

          <input
            id="model-upload"
            type="file"
            accept=".stl,.obj,.3mf"
            className="sr-only"
            onChange={(event) => {
              if (event.target.files) void handleFiles(event.target.files);
              event.target.value = "";
            }}
          />

          {dragging && (
            <div className="pointer-events-none absolute inset-3 rounded-2xl border-2 border-dashed border-white/40" />
          )}
        </section>

        {/* Material, scale and quote */}
        <aside className="flex min-h-0 flex-col border-t border-white/5 bg-[#0c0e11] lg:h-full lg:border-l lg:border-t-0 lg:overflow-y-auto">
          <div className="flex items-center justify-between px-6 pt-6">
            <h2 className="text-sm font-semibold tracking-tight text-white">Instant quote</h2>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-[0.14em] ${
                loadingQuote
                  ? "border-sky-400/25 bg-sky-400/10 text-sky-300"
                  : quote?.method === "slicer"
                    ? "border-sky-400/25 bg-sky-400/10 text-sky-300"
                    : quote?.method === "estimate"
                      ? "border-amber-400/25 bg-amber-400/10 text-amber-300"
                      : "border-white/10 bg-white/[0.04] text-zinc-400"
              }`}
            >
              {loadingQuote
                ? "Slicing…"
                : quote?.method === "slicer"
                  ? "Sliced"
                  : quote?.method === "estimate"
                    ? "Estimate"
                    : mesh
                      ? "No quote yet"
                      : "No model yet"}
            </span>
          </div>

          {error && (
            <p className="mx-6 mt-4 rounded-lg border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-xs leading-relaxed text-rose-200">
              {error}
            </p>
          )}

          {/* Material picker — name and price per kg only */}
          <div className="mt-5 px-6">
            <p className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">Material</p>
            <div className="mt-2 flex flex-col gap-1.5">
              {!settings && <p className="text-xs text-zinc-500">Loading prices…</p>}
              {materials.map((material) => {
                const active = material.id === materialId;
                return (
                  <button
                    key={material.id}
                    type="button"
                    onClick={() => setMaterialId(material.id)}
                    className={`flex items-center justify-between rounded-xl border px-3.5 py-2 text-left text-sm transition ${
                      active
                        ? "border-white/30 bg-white text-zinc-900"
                        : "border-white/10 bg-white/[0.03] text-zinc-200 hover:border-white/25"
                    }`}
                  >
                    <span className="font-medium">{material.name}</span>
                    <span className={`text-xs tabular-nums ${active ? "text-zinc-700" : "text-zinc-400"}`}>
                      {material.pricePerKg} kr/kg
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scale */}
          <div className="mt-5 px-6">
            <div className="flex items-baseline justify-between">
              <p className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">Scale</p>
              <p className="text-xs tabular-nums text-zinc-300">{scalePercent} %</p>
            </div>
            <input
              type="range"
              min={MIN_SCALE}
              max={MAX_SCALE}
              step={5}
              value={scalePercent}
              onChange={(event) => {
                setScaleText(null);
                setScalePercent(Number(event.target.value));
              }}
              className="mt-2 w-full accent-white"
              aria-label="Model scale in percent"
            />
            <div className="mt-2 flex items-center gap-2">
              <input
                type="text"
                inputMode="numeric"
                value={scaleText ?? String(scalePercent)}
                onChange={(event) => setScaleText(event.target.value)}
                onBlur={commitScaleText}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
                className="w-20 rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-sm tabular-nums text-zinc-100 outline-none focus:border-white/30"
                aria-label="Model scale percent"
              />
              <span className="text-[11px] text-zinc-500">
                {mesh ? `${mm(dims.widthMm)} × ${mm(dims.depthMm)} × ${mm(dims.heightMm)} mm` : "no model yet"}
              </span>
            </div>
          </div>

          <div className="mt-6 px-6">
            <p className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">Filament</p>
            <p className={`mt-1 text-3xl font-semibold tracking-tight ${loadingQuote ? "text-zinc-600" : "text-white"}`}>
              {quote ? grams(quote.filamentGrams) : mesh ? "…" : "—"}
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              {quote
                ? `${quote.material.name} · ${quote.material.pricePerKg} kr/kg · ${dec(quote.filamentMetres)} m of filament`
                : chosenMaterial
                  ? `${chosenMaterial.name} · ${chosenMaterial.pricePerKg} kr/kg`
                  : settings
                    ? "—"
                    : "Loading prices…"}
            </p>
          </div>

          <div className="mt-5 px-6">
            <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-3">
              <p className="text-[10px] uppercase tracking-[0.14em] text-zinc-500">Print time</p>
              <p className="mt-1 text-sm font-medium text-zinc-100">{quote ? duration(quote.printSeconds) : "—"}</p>
              <p className="mt-1 text-[11px] text-zinc-500">{quote ? quote.methodLabel : "—"}</p>
            </div>
          </div>

          <div className={`mt-6 border-t border-white/5 px-6 pt-5 transition-opacity ${loadingQuote ? "opacity-50" : ""}`}>
            <Line
              label="Material"
              hint={quote ? `${grams(quote.filamentGrams)} ${quote.material.name}` : chosenMaterial?.name ?? ""}
              value={breakdown ? kr(breakdown.materialSEK) : "—"}
            />
            <Line
              label="Machine time"
              hint={quote ? duration(quote.printSeconds) : ""}
              value={breakdown ? kr(breakdown.machineSEK) : "—"}
            />
            <Line
              label="Minimum charge"
              hint={breakdown && breakdown.minimumChargeSEK > 0 ? "small orders have a minimum" : "not applied"}
              value={breakdown ? kr(breakdown.minimumChargeSEK) : "—"}
            />

            <div className="mt-4 flex items-baseline justify-between border-t border-white/10 pt-4">
              <span className="text-sm text-zinc-400">Total</span>
              <span className="text-2xl font-semibold tracking-tight text-white">
                {breakdown ? kr(breakdown.totalSEK) : "—"}
              </span>
            </div>
          </div>

          {quote && mesh && (
            <QuoteRequestForm modelName={mesh.name} quote={quote} updating={loadingQuote} />
          )}

          <div className="mt-auto px-6 pb-6 pt-6">
            <p className="text-[11px] leading-relaxed text-zinc-500">
              {loadingQuote
                ? "Slicing in your browser — the quote updates when it finishes, and the request form unlocks then."
                : quote?.method === "slicer"
                  ? "Sliced in your browser with the OrcaSlicer engine and this site's print settings — the grams and the print time come from the slice itself. Your model never left this page. Final price is confirmed when the order is placed."
                  : quote?.method === "estimate"
                    ? `Estimated from your model's geometry, its size and the material you picked, because ${quote.methodLabel.replace("Geometry estimate — ", "")}. Final price is confirmed after slicing.`
                    : "Upload a model or pick a sample to get an instant quote. Slicing happens in your browser — your model never leaves this page."}
            </p>
          </div>
        </aside>
      </main>
    </div>
  );
}

function Line({ label, hint, value }: { label: string; hint?: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <div className="min-w-0">
        <p className="text-sm text-zinc-300">{label}</p>
        {hint ? <p className="truncate text-[11px] text-zinc-500">{hint}</p> : null}
      </div>
      <p className="shrink-0 text-sm tabular-nums text-zinc-100">{value}</p>
    </div>
  );
}

function CubeIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.2} strokeLinejoin="round" className="h-10 w-10 text-zinc-400">
      <path d="M12 2.8 21 7.6v8.8L12 21.2 3 16.4V7.6l9-4.8Z" />
      <path d="M3 7.6 12 12.4l9-4.8M12 12.4v8.8" />
    </svg>
  );
}

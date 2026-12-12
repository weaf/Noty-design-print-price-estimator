import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { buildQuote } from "~/lib/estimate";
import { sampleModels, toBinaryStl } from "~/lib/mesh";
import type { BrowserSlice } from "~/lib/slicer.browser";
import { loadPrices, pricesFetchedAt } from "~/lib/prices";
import {
  PRICES_CACHE_MINUTES,
  PRICES_JSON_URL,
  PRICES_JSON_VERSION,
  defaultSettings,
  normaliseSettings,
  pricesJson,
  type Material,
  type Settings,
} from "~/lib/pricing.config";

export const Route = createFileRoute("/settings")({
  component: SettingsPage,
});

/** Wait this long after the last keystroke before slicing the sample again. */
const SLICE_DEBOUNCE_MS = 600;

const kr = (value: number) => `${value.toFixed(2).replace(".", ",")} kr`;
const grams = (value: number) => `${value.toFixed(1).replace(".", ",")} g`;

function duration(seconds: number) {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

type Field = {
  path: string;
  label: string;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
};

const PRINT_FIELDS: Field[] = [
  { path: "print.infillPercent", label: "Infill", unit: "%", step: 1, min: 0, max: 100 },
  { path: "print.wallCount", label: "Walls", step: 1, min: 1, max: 20 },
  { path: "machine.layerHeightMm", label: "Layer height", unit: "mm", step: 0.01, min: 0.02, max: 2 },
  { path: "print.extrusionWidthMm", label: "Extrusion width", unit: "mm", step: 0.01, min: 0.1, max: 2 },
  { path: "machine.printSpeedMmS", label: "Print speed", unit: "mm/s", step: 1, min: 1, max: 1000 },
  { path: "machine.firstLayerSpeedMmS", label: "First layer speed", unit: "mm/s", step: 1, min: 0.1, max: 1000 },
  { path: "machine.travelSpeedMmS", label: "Travel speed", unit: "mm/s", step: 1, min: 1, max: 1000 },
  { path: "print.supportOverhangDeg", label: "Support overhang", unit: "°", step: 1, min: 0, max: 90 },
  { path: "buildVolume.xMm", label: "Build volume X", unit: "mm", step: 1, min: 10, max: 2000 },
  { path: "buildVolume.yMm", label: "Build volume Y", unit: "mm", step: 1, min: 10, max: 2000 },
  { path: "buildVolume.zMm", label: "Build volume Z", unit: "mm", step: 1, min: 10, max: 2000 },
];

const PRICE_FIELDS: Field[] = [
  { path: "machine.hourlyRate", label: "Machine rate", unit: "kr/h", step: 1, min: 0, max: 5000 },
  { path: "minimumOrder", label: "Minimum order", unit: "kr", step: 1, min: 0, max: 100000 },
];

function readNumber(source: Settings, path: string): number {
  const value = path
    .split(".")
    .reduce<unknown>((acc, key) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[key] : undefined), source);
  return typeof value === "number" ? value : NaN;
}

function writeValue(source: Settings, path: string, value: unknown): Settings {
  const next = structuredClone(source) as unknown as Record<string, unknown>;
  const keys = path.split(".");
  let cursor = next;
  for (const key of keys.slice(0, -1)) cursor = cursor[key] as Record<string, unknown>;
  cursor[keys[keys.length - 1]] = value;
  return next as unknown as Settings;
}

function SettingsPage() {
  /** What the live site is using: the published prices.json (or the defaults). */
  const [live, setLive] = useState<Settings>(defaultSettings);
  const [draft, setDraft] = useState<Settings>(defaultSettings);
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void loadPrices().then((prices) => {
      if (cancelled) return;
      setLive(prices);
      setDraft(structuredClone(prices));
      setFetchedAt(pricesFetchedAt());
      setLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const [sample] = useState(() => sampleModels()[1] ?? sampleModels()[0]);
  const materialId = draft.materials[0]?.id ?? "";

  // The live sample quote is the real slice, in this browser, of the built-in
  // sample model — the same model, scale and engine the quote tool uses — so the
  // grams and print time here are the numbers a customer sees for the same
  // settings. The slice is debounced while the owner types; the geometry
  // estimate stays only as a labelled fallback for a browser that cannot slice.
  const [slice, setSlice] = useState<BrowserSlice | null>(null);
  const [slicing, setSlicing] = useState(true);
  const sliceToken = useRef(0);
  const slicedKey = useRef<string | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  /** The settings a slice actually depends on — a price-only edit needs no re-slice. */
  const sliceKey = useMemo(
    () =>
      JSON.stringify({
        materialId,
        print: draft.print,
        layerHeight: draft.machine.layerHeightMm,
        printSpeed: draft.machine.printSpeedMmS,
        firstLayerSpeed: draft.machine.firstLayerSpeedMmS,
        travelSpeed: draft.machine.travelSpeedMmS,
        buildVolume: draft.buildVolume,
        filamentDiameter: draft.filamentDiameterMm,
        densities: draft.materials.map((material) => [material.id, material.densityGcm3]),
      }),
    [draft, materialId],
  );

  useEffect(() => {
    if (!sample) return;
    if (slicedKey.current === sliceKey) return;
    const token = ++sliceToken.current;
    setSlicing(true);
    const timer = setTimeout(() => {
      void (async () => {
        const stl = toBinaryStl(sample.mesh.positions, 1);
        let result: BrowserSlice | null = null;
        try {
          const { sliceInBrowser } = await import("~/lib/slicer.browser");
          result = await sliceInBrowser(stl, draftRef.current, materialId);
        } catch {
          result = null;
        }
        if (token !== sliceToken.current) return;
        slicedKey.current = sliceKey;
        setSlice(result);
        setSlicing(false);
      })();
    }, SLICE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [sliceKey, sample, materialId]);

  // Priced from the sliced grams and seconds; while a fresh slice is running the
  // last one stays on screen (dimmed) so the page never blanks as you type.
  const quote = useMemo(() => {
    if (!sample) return null;
    return buildQuote({ metrics: sample.mesh.metrics, settings: draft, materialId, scalePercent: 100, sliced: slice });
  }, [draft, materialId, sample, slice]);

  const slicedMethod = !slicing && quote?.method === "slicer";

  const edited = useMemo(
    () => JSON.stringify(normaliseSettings(draft)) !== JSON.stringify(normaliseSettings(live)),
    [draft, live],
  );

  const json = useMemo(() => pricesJson(draft), [draft]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(json);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const download = () => {
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "prices.json";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const updateMaterial = (index: number, patch: Partial<Material>) => {
    setDraft((current) => ({
      ...current,
      materials: current.materials.map((material, i) => (i === index ? { ...material, ...patch } : material)),
    }));
  };

  const addMaterial = () => {
    setDraft((current) => {
      const index = current.materials.length + 1;
      return {
        ...current,
        materials: [
          ...current.materials,
          { id: `material-${index}`, name: `Material ${index}`, pricePerKg: 250, densityGcm3: 1.24 },
        ],
      };
    });
  };

  return (
    <div className="min-h-dvh bg-[#08090b] px-5 py-10 text-zinc-100 sm:px-8">
      <div className="mx-auto w-full max-w-6xl">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-white/10 text-[15px] font-semibold text-white">n</span>
            <div className="leading-none">
              <p className="text-[15px] font-semibold tracking-tight text-white">
                notydesign<span className="text-zinc-500"> / print lab</span>
              </p>
              <p className="mt-1 text-[11px] uppercase tracking-[0.18em] text-zinc-500">Settings</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setDraft(structuredClone(live))}
              disabled={!edited}
              className="rounded-full border border-white/15 px-3.5 py-1.5 text-xs text-zinc-300 transition hover:bg-white/10 disabled:opacity-40"
            >
              Reset to live values
            </button>
            <Link
              to="/"
              className="rounded-full bg-white px-3.5 py-1.5 text-xs font-medium text-zinc-900 transition hover:bg-zinc-200"
            >
              Open the quote tool
            </Link>
          </div>
        </header>

        <p className="mt-6 max-w-3xl text-sm leading-relaxed text-zinc-400">
          Everything the quote uses: the filaments, their prices, and the print settings the model is sliced with. Play with
          the numbers — the sample quote on the right updates as you type. When you are happy, copy or download{" "}
          <code className="rounded bg-white/10 px-1 py-0.5 text-[12px] text-zinc-200">prices.json</code> and commit it to the
          repository: that is what changes the live site, not this page.
        </p>

        <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="flex flex-col gap-6">
            {/* Filaments */}
            <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">Filaments</h2>
                <button
                  type="button"
                  onClick={addMaterial}
                  className="rounded-full border border-white/15 px-3 py-1 text-xs text-zinc-300 transition hover:bg-white/10"
                >
                  Add filament
                </button>
              </div>

              <div className="mt-4 flex flex-col gap-3">
                {draft.materials.map((material, index) => (
                  <div
                    key={index}
                    className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
                  >
                    <Field label="Name">
                      <input
                        value={material.name}
                        onChange={(event) => updateMaterial(index, { name: event.target.value })}
                        className={inputClass}
                      />
                    </Field>
                    <Field label="Price / kg">
                      <input
                        type="number"
                        step={1}
                        min={0}
                        value={Number.isFinite(material.pricePerKg) ? material.pricePerKg : ""}
                        onChange={(event) => updateMaterial(index, { pricePerKg: Number(event.target.value) })}
                        className={`${inputClass} tabular-nums`}
                      />
                    </Field>
                    <Field label="Density g/cm³">
                      <input
                        type="number"
                        step={0.01}
                        min={0.1}
                        value={Number.isFinite(material.densityGcm3) ? material.densityGcm3 : ""}
                        onChange={(event) => updateMaterial(index, { densityGcm3: Number(event.target.value) })}
                        className={`${inputClass} tabular-nums`}
                      />
                    </Field>
                    <button
                      type="button"
                      onClick={() =>
                        setDraft((current) => ({
                          ...current,
                          materials: current.materials.filter((_, i) => i !== index),
                        }))
                      }
                      disabled={draft.materials.length <= 1}
                      className="rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-zinc-400 transition hover:border-rose-400/40 hover:text-rose-300 disabled:opacity-30"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-[11px] text-zinc-500">
                Customers see the name and the price per kg. Density is only used to turn a sliced volume into grams.
              </p>
            </section>

            {/* Printing */}
            <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
              <h2 className="text-sm font-semibold text-white">Printing</h2>
              <p className="mt-1 text-[11px] text-zinc-500">
                These are written over the slicer preset, so the print time on a quote is the time these settings really take.
              </p>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {PRINT_FIELDS.map((field) => (
                  <NumberField key={field.path} draft={draft} field={field} onChange={setDraft} />
                ))}
                <label className="flex items-center gap-2 pt-4">
                  <input
                    type="checkbox"
                    checked={draft.print.supports}
                    onChange={(event) => setDraft(writeValue(draft, "print.supports", event.target.checked))}
                    className="h-4 w-4 accent-white"
                  />
                  <span className="text-[11px] uppercase tracking-[0.12em] text-zinc-400">Supports</span>
                </label>
              </div>
            </section>

            {/* Pricing */}
            <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
              <h2 className="text-sm font-semibold text-white">Pricing</h2>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
                {PRICE_FIELDS.map((field) => (
                  <NumberField key={field.path} draft={draft} field={field} onChange={setDraft} />
                ))}
              </div>
            </section>

            {/* JSON */}
            <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-white">prices.json</h2>
                  <p className="mt-1 text-[11px] text-zinc-500">
                    Version {PRICES_JSON_VERSION} · exactly what the quote reads from{" "}
                    <code className="text-zinc-400">{PRICES_JSON_URL}</code>
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void copy()}
                    className="rounded-lg border border-white/15 px-3.5 py-1.5 text-xs text-zinc-200 transition hover:bg-white/10"
                  >
                    {copied ? "Copied" : "Copy"}
                  </button>
                  <button
                    type="button"
                    onClick={download}
                    className="rounded-lg bg-white px-3.5 py-1.5 text-xs font-medium text-zinc-900 transition hover:bg-zinc-200"
                  >
                    Download prices.json
                  </button>
                </div>
              </div>
              <pre className="mt-4 max-h-80 overflow-auto rounded-xl border border-white/10 bg-black/40 p-4 text-[11px] leading-relaxed text-zinc-300">
                {json}
              </pre>
              <p className="mt-3 text-[11px] leading-relaxed text-zinc-500">
                Commit this file as <code className="text-zinc-400">public/prices.json</code>. The site refetches it every{" "}
                {PRICES_CACHE_MINUTES} minutes, so a committed change shows up on the quote tool within half an hour.
              </p>
            </section>
          </div>

          {/* Live sample quote */}
          <aside className="lg:sticky lg:top-10 lg:self-start">
            <div className="rounded-2xl border border-white/10 bg-[#0c0e11] p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">Live sample quote</h2>
                <div className="flex items-center gap-1.5">
                  {slicing && (
                    <span className="flex items-center gap-1.5 rounded-full border border-sky-400/30 bg-sky-400/10 px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-[0.14em] text-sky-300">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-300" />
                      Slicing…
                    </span>
                  )}
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-[0.14em] ${
                      edited
                        ? "border-amber-400/30 bg-amber-400/10 text-amber-300"
                        : "border-emerald-400/25 bg-emerald-400/10 text-emerald-300"
                    }`}
                  >
                    {edited ? "Edited" : "Live"}
                  </span>
                </div>
              </div>
              <p className="mt-1 text-[11px] text-zinc-500">
                {sample?.name} · {sample?.note} · 100 % · {quote?.material.name}
              </p>

              <div className={`mt-4 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-3 transition-opacity ${slicing ? "opacity-50" : ""}`}>
                <p className="text-[10px] uppercase tracking-[0.14em] text-zinc-500">Filament</p>
                <p className="mt-1 text-2xl font-semibold tracking-tight text-white">
                  {quote ? grams(quote.filamentGrams) : slicing ? "…" : "—"}
                </p>
                <p className="mt-1 text-[11px] text-zinc-500">
                  {quote ? `${quote.filamentMetres.toFixed(1).replace(".", ",")} m · ${quote.material.pricePerKg} kr/kg` : "—"}
                </p>
              </div>

              <div className={`mt-3 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-3 transition-opacity ${slicing ? "opacity-50" : ""}`}>
                <p className="text-[10px] uppercase tracking-[0.14em] text-zinc-500">Print time</p>
                <p className="mt-1 text-sm font-medium text-zinc-100">{quote ? duration(quote.printSeconds) : "—"}</p>
                <p className="mt-1 text-[11px] text-zinc-500">
                  {slicing ? "slicing the sample…" : quote ? quote.methodLabel : "—"}
                </p>
              </div>

              <div className="mt-4">
                <Line label="Material" value={quote ? kr(quote.breakdown.materialSEK) : "—"} />
                <Line label="Machine time" value={quote ? kr(quote.breakdown.machineSEK) : "—"} />
                <Line label="Minimum charge" value={quote ? kr(quote.breakdown.minimumChargeSEK) : "—"} />
                <div className="mt-3 flex items-baseline justify-between border-t border-white/10 pt-3">
                  <span className="text-sm text-zinc-400">Total</span>
                  <span className="text-2xl font-semibold tracking-tight text-white">
                    {quote ? kr(quote.breakdown.totalSEK) : "—"}
                  </span>
                </div>
              </div>

              <p className="mt-4 text-[11px] leading-relaxed text-zinc-500">
                {slicing
                  ? "Slicing the sample in your browser with these settings — the numbers above are the previous slice and update the moment it finishes."
                  : slicedMethod
                    ? "Sliced in your browser with the OrcaSlicer engine and exactly these settings. Same model, same scale, same engine as the quote tool, so these grams and this print time are what a customer sees."
                    : "The slicer could not run in this browser, so this is the labelled geometry estimate. A customer with a working slicer gets the real sliced numbers."}
              </p>
              {loaded && (
                <p className="mt-2 text-[11px] text-zinc-600">
                  Live values loaded{fetchedAt ? ` ${new Date(fetchedAt).toLocaleTimeString("sv-SE")}` : ""} · cached for{" "}
                  {PRICES_CACHE_MINUTES} min
                </p>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

const inputClass =
  "w-full rounded-lg border border-white/10 bg-white/[0.04] px-2.5 py-1.5 text-sm text-zinc-100 outline-none focus:border-white/30";

function NumberField({
  draft,
  field,
  onChange,
}: {
  draft: Settings;
  field: Field;
  onChange: (next: Settings) => void;
}) {
  const value = readNumber(draft, field.path);
  return (
    <Field label={field.unit ? `${field.label} (${field.unit})` : field.label}>
      <input
        type="number"
        step={field.step ?? 1}
        min={field.min}
        max={field.max}
        value={Number.isFinite(value) ? value : ""}
        onChange={(event) => onChange(writeValue(draft, field.path, Number(event.target.value)))}
        className={`${inputClass} tabular-nums`}
      />
    </Field>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[10px] uppercase tracking-[0.12em] text-zinc-500">{label}</span>
      <span className="mt-1 block">{children}</span>
    </label>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <p className="text-sm text-zinc-300">{label}</p>
      <p className="shrink-0 text-sm tabular-nums text-zinc-100">{value}</p>
    </div>
  );
}

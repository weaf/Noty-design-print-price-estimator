import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { buildQuote } from "~/lib/estimate";
import { sampleModels, toBinaryStl } from "~/lib/mesh";
import type { BrowserSlice } from "~/lib/slicer.browser";
import { cachedPrices, loadPrices, pricesFetchedAt } from "~/lib/prices";
import { PRICES_CACHE_MINUTES, normaliseSettings, type Settings } from "~/lib/pricing.config";
import { dec, durationText, failureText, gramsText, kr, methodText, rateText, type MessageKey } from "~/lib/i18n";
import { LanguageSwitcher, useLanguage } from "~/components/language";
import { SliceProgress } from "~/components/SliceProgress";
import type { SliceProgressState } from "~/lib/slice-progress";

export const Route = createFileRoute("/settings")({
  component: SettingsPage,
});

/** Wait this long after the last keystroke before slicing the sample again. */
const SLICE_DEBOUNCE_MS = 600;

type Field = {
  path: string;
  labelKey: MessageKey;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
};

const PRINT_FIELDS: Field[] = [
  { path: "print.infillPercent", labelKey: "field.infill", unit: "%", step: 1, min: 0, max: 100 },
  { path: "print.wallCount", labelKey: "field.walls", step: 1, min: 1, max: 20 },
  { path: "machine.layerHeightMm", labelKey: "field.layerHeight", unit: "mm", step: 0.01, min: 0.02, max: 2 },
  { path: "print.extrusionWidthMm", labelKey: "field.extrusionWidth", unit: "mm", step: 0.01, min: 0.1, max: 2 },
  { path: "machine.printSpeedMmS", labelKey: "field.printSpeed", unit: "mm/s", step: 1, min: 1, max: 1000 },
  { path: "machine.firstLayerSpeedMmS", labelKey: "field.firstLayerSpeed", unit: "mm/s", step: 1, min: 0.1, max: 1000 },
  { path: "machine.travelSpeedMmS", labelKey: "field.travelSpeed", unit: "mm/s", step: 1, min: 1, max: 1000 },
  { path: "print.supportOverhangDeg", labelKey: "field.supportOverhang", unit: "°", step: 1, min: 0, max: 90 },
  { path: "buildVolume.xMm", labelKey: "field.buildVolumeX", unit: "mm", step: 1, min: 10, max: 2000 },
  { path: "buildVolume.yMm", labelKey: "field.buildVolumeY", unit: "mm", step: 1, min: 10, max: 2000 },
  { path: "buildVolume.zMm", labelKey: "field.buildVolumeZ", unit: "mm", step: 1, min: 10, max: 2000 },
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
  const { lang, t } = useLanguage();
  /** What the live site is using: the published prices.json. Null until it
   * (or a fresh cache of it) has loaded — defaults are never shown as live. */
  const [live, setLive] = useState<Settings | null>(() => cachedPrices());
  const [draft, setDraft] = useState<Settings | null>(() => cachedPrices());
  const [fetchedAt, setFetchedAt] = useState<number | null>(null);
  const [loaded, setLoaded] = useState(false);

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
  const materialId = draft?.materials[0]?.id ?? "";

  // The live sample quote is the real slice, in this browser, of the built-in
  // sample model — the same model, scale and engine the quote tool uses — so the
  // grams and print time here are the numbers a customer sees for the same
  // settings. The slice is debounced while the owner types; the geometry
  // estimate stays only as a labelled fallback for a browser that cannot slice.
  const [slice, setSlice] = useState<BrowserSlice | null>(null);
  const [sliceFailure, setSliceFailure] = useState<string | null>(null);
  /** True once a slice attempt has finished — before that, no numbers show. */
  const [sliceResolved, setSliceResolved] = useState(false);
  const [slicing, setSlicing] = useState(true);
  /** Live slice progress for the sample quote card. */
  const [sliceProgress, setSliceProgress] = useState<SliceProgressState | null>(null);
  const sliceToken = useRef(0);
  const slicedKey = useRef<string | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;

  /** The settings a slice actually depends on — a price-only edit needs no re-slice. */
  const sliceKey = useMemo(
    () =>
      draft
        ? JSON.stringify({
            materialId,
            print: draft.print,
            layerHeight: draft.machine.layerHeightMm,
            printSpeed: draft.machine.printSpeedMmS,
            firstLayerSpeed: draft.machine.firstLayerSpeedMmS,
            travelSpeed: draft.machine.travelSpeedMmS,
            buildVolume: draft.buildVolume,
            filamentDiameter: draft.filamentDiameterMm,
            densities: draft.materials.map((material) => [material.id, material.densityGcm3]),
          })
        : "",
    [draft, materialId],
  );

  useEffect(() => {
    if (!sample || !draftRef.current) return;
    if (slicedKey.current === sliceKey) return;
    const token = ++sliceToken.current;
    setSlicing(true);
    const timer = setTimeout(() => {
      void (async () => {
        const stl = toBinaryStl(sample.mesh.positions, 1);
        let result: BrowserSlice | null = null;
        let failure: string | null = null;
        try {
          const { sliceInBrowser } = await import("~/lib/slicer.browser");
          const startedAt = Date.now();
          if (token === sliceToken.current)
            setSliceProgress({ phase: "preparing", fraction: null, startedAt });
          const outcome = await sliceInBrowser(
            stl,
            draftRef.current as Settings,
            materialId,
            null,
            (progress) => {
              if (token === sliceToken.current) setSliceProgress({ ...progress, startedAt });
            },
          );
          result = outcome.slice;
          if (outcome.failure)
            failure = outcome.failure.detail
              ? `${outcome.failure.reason}:${outcome.failure.detail}`
              : outcome.failure.reason;
        } catch {
          failure = "unavailable";
        }
        if (token !== sliceToken.current) return;
        slicedKey.current = sliceKey;
        setSlice(result);
        setSliceFailure(failure);
        setSliceResolved(true);
        setSlicing(false);
        setSliceProgress(null);
      })();
    }, SLICE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [sliceKey, sample, materialId]);

  // Priced from the sliced grams and seconds; while a fresh slice is running the
  // last one stays on screen (dimmed) so the page never blanks as you type.
  const quote = useMemo(() => {
    if (!sample || !draft || !sliceResolved) return null;
    return buildQuote({
      metrics: sample.mesh.metrics,
      settings: draft,
      materialId,
      scalePercent: 100,
      sliced: slice,
      estimateReason: sliceFailure,
    });
  }, [draft, materialId, sample, slice, sliceFailure, sliceResolved]);

  const slicedMethod = !slicing && quote?.method === "slicer";

  const edited = useMemo(
    () =>
      draft !== null &&
      live !== null &&
      JSON.stringify(normaliseSettings(draft)) !== JSON.stringify(normaliseSettings(live)),
    [draft, live],
  );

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
              <p className="mt-1 text-[11px] uppercase tracking-[0.18em] text-zinc-500">{t("header.settingsTagline")}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <LanguageSwitcher />
            <button
              type="button"
              onClick={() => live && setDraft(structuredClone(live))}
              disabled={!edited}
              className="rounded-full border border-white/15 px-3.5 py-1.5 text-xs text-zinc-300 transition hover:bg-white/10 disabled:opacity-40"
            >
              {t("settings.reset")}
            </button>
            <Link
              to="/"
              className="rounded-full bg-white px-3.5 py-1.5 text-xs font-medium text-zinc-900 transition hover:bg-zinc-200"
            >
              {t("settings.openTool")}
            </Link>
          </div>
        </header>

        <p className="mt-6 max-w-3xl text-sm leading-relaxed text-zinc-400">
          {t("settings.intro", { file: "prices.json" })}
        </p>

        {!draft ? (
          <p className="mt-8 text-sm text-zinc-400">{t("settings.loadingLive")}</p>
        ) : (
        <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="flex flex-col gap-6">
            {/* Printing */}
            <section className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
              <h2 className="text-sm font-semibold text-white">{t("settings.printing")}</h2>
              <p className="mt-1 text-[11px] text-zinc-500">
                {t("settings.printingHint")}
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
                  <span className="text-[11px] uppercase tracking-[0.12em] text-zinc-400">{t("settings.supports")}</span>
                </label>
              </div>
            </section>
          </div>

          {/* Live sample quote */}
          <aside className="lg:sticky lg:top-10 lg:self-start">
            <div className="rounded-2xl border border-white/10 bg-[#0c0e11] p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white">{t("sampleQuote.title")}</h2>
                <div className="flex items-center gap-1.5">
                  {slicing && (
                    <span className="flex items-center gap-1.5 rounded-full border border-sky-400/30 bg-sky-400/10 px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-[0.14em] text-sky-300">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-300" />
                      {t("sampleQuote.slicing")}
                    </span>
                  )}
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-[0.14em] ${
                      edited
                        ? "border-amber-400/30 bg-amber-400/10 text-amber-300"
                        : "border-emerald-400/25 bg-emerald-400/10 text-emerald-300"
                    }`}
                  >
                    {loaded ? (edited ? t("sampleQuote.edited") : t("sampleQuote.live")) : t("sampleQuote.loading")}
                  </span>
                </div>
              </div>
              <p className="mt-1 text-[11px] text-zinc-500">
                {sample ? t(`sample.${sample.id}` as MessageKey) : ""} · {sample?.note} · 100 % · {quote?.material.name ?? draft.materials[0]?.name}
              </p>

              {sliceProgress && (
                <div className="mt-3">
                  <SliceProgress progress={sliceProgress} />
                </div>
              )}

              <div className={`mt-4 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-3 transition-opacity ${slicing ? "opacity-50" : ""}`}>
                <p className="text-[10px] uppercase tracking-[0.14em] text-zinc-500">{t("filament.title")}</p>
                <p className="mt-1 text-2xl font-semibold tracking-tight text-white">
                  {quote ? gramsText(lang, quote.filamentGrams) : slicing ? "…" : "—"}
                </p>
                <p className="mt-1 text-[11px] text-zinc-500">
                  {quote ? `${dec(lang, quote.filamentMetres)} m · ${quote.material.pricePerKg} kr/kg` : "—"}
                </p>
              </div>

              <div className={`mt-3 rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-3 transition-opacity ${slicing ? "opacity-50" : ""}`}>
                <p className="text-[10px] uppercase tracking-[0.14em] text-zinc-500">{t("printTime.title")}</p>
                <p className="mt-1 text-sm font-medium text-zinc-100">{quote ? durationText(quote.printSeconds) : "—"}</p>
                <p className="mt-1 text-[11px] text-zinc-500">
                  {slicing ? t("sampleQuote.slicingSample") : quote ? methodText(lang, quote) : "—"}
                </p>
              </div>

              <div className="mt-4">
                <Line
                  label={t("line.material")}
                  hint={quote ? `${gramsText(lang, quote.filamentGrams)} × ${rateText(lang, quote.material.pricePerKg)} kr/kg` : ""}
                  value={quote ? kr(lang, quote.breakdown.materialSEK) : "—"}
                />
                <Line
                  label={t("line.machineTime")}
                  hint={quote ? `${durationText(quote.printSeconds)} × ${rateText(lang, quote.breakdown.machineHourlyRate)} kr/h` : ""}
                  value={quote ? kr(lang, quote.breakdown.machineSEK) : "—"}
                />
                <div className="mt-3 flex items-baseline justify-between border-t border-white/10 pt-3">
                  <span className="text-sm text-zinc-400">{t("line.total")}</span>
                  <span className="text-2xl font-semibold tracking-tight text-white">
                    {quote ? kr(lang, quote.breakdown.totalSEK) : "—"}
                  </span>
                </div>
              </div>

              <p className="mt-4 text-[11px] leading-relaxed text-zinc-500">
                {slicing
                  ? sliceResolved
                    ? t("sampleQuote.footerSlicingStale")
                    : t("sampleQuote.footerSlicing")
                  : slicedMethod
                    ? t("sampleQuote.footerSliced")
                    : t("sampleQuote.footerEstimate", { reason: failureText(lang, sliceFailure) })}
              </p>
              {loaded && (
                <p className="mt-2 text-[11px] text-zinc-600">
                  {t("sampleQuote.loaded", {
                    time: fetchedAt
                      ? ` ${new Date(fetchedAt).toLocaleTimeString(lang === "sv" ? "sv-SE" : "en-GB")}`
                      : "",
                    minutes: PRICES_CACHE_MINUTES,
                  })}
                </p>
              )}
            </div>
          </aside>
        </div>
        )}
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
  const { t } = useLanguage();
  const value = readNumber(draft, field.path);
  const label = t(field.labelKey);
  return (
    <Field label={field.unit ? `${label} (${field.unit})` : label}>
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

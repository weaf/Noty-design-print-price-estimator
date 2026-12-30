import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { ModelViewer } from "~/components/ModelViewer";
import { QuoteRequestForm } from "~/components/QuoteRequestForm";
import { SliceProgress } from "~/components/SliceProgress";
import type { SliceProgressState } from "~/lib/slice-progress";
import { buildQuote, type Quote } from "~/lib/estimate";
import { cachedPrices, loadPrices } from "~/lib/prices";
import type { Settings } from "~/lib/pricing.config";
import { MeshParseError, parseMeshFile, sampleModels, toBinaryStl, type ParsedMesh } from "~/lib/mesh";
import { dec, durationText, failureText, gramsText, kr, methodText, rateText, type MessageKey } from "~/lib/i18n";
import { LanguageSwitcher, useLanguage } from "~/components/language";
import { installHandoffListener, type HandoffModel } from "~/lib/handoff";
import {
  buildPreSlicedQuote,
  printEstimateApplies,
  printEstimateMatchesModel,
  type PrintEstimate,
} from "~/lib/print-estimate";

export const Route = createFileRoute("/")({
  component: Home,
});

const ACCEPTED = ["stl", "obj", "3mf"];
const MAX_BYTES = 100 * 1024 * 1024;
const MIN_SCALE = 25;
const MAX_SCALE = 300;


function Home() {
  const { lang, t } = useLanguage();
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
  /** Live slice progress for the quote card; null when no slice is running. */
  const [sliceProgress, setSliceProgress] = useState<SliceProgressState | null>(null);
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  /** Set when the current model arrived via a brepia_viewer handoff. */
  const [handoffNotice, setHandoffNotice] = useState<{ modelName?: string } | null>(null);
  const [handoffModelName, setHandoffModelName] = useState<string | null>(null);
  /** Validated pre-sliced metadata for the current model, when handed over. */
  const [preEstimate, setPreEstimate] = useState<PrintEstimate | null>(null);
  const settingsRef = useRef<Settings | null>(null);
  /** Profile material from metadata, applied once prices have loaded. */
  const pendingMaterial = useRef<string | null>(null);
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
      settingsRef.current = loaded;
      const pending = pendingMaterial.current;
      pendingMaterial.current = null;
      setMaterialId((current) => {
        const wanted = pending
          ? loaded.materials.find((material) => material.id.toUpperCase() === pending)
          : undefined;
        if (wanted) return wanted.id;
        return loaded.materials.some((material) => material.id === current)
          ? current
          : (loaded.materials[0]?.id ?? "");
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const requestQuote = useCallback(
    async (target: ParsedMesh, chosenMaterial: string, scale: number) => {
      if (!settings) return;
      const token = ++sliceToken.current;
      // Pre-sliced metadata on an exact match: price instantly, no slice.
      // Another material or scale falls through to a real slice below, so
      // the metadata can never silently price something it does not describe.
      if (
        preEstimate &&
        printEstimateApplies(preEstimate, chosenMaterial, scale) &&
        printEstimateMatchesModel(preEstimate, target.metrics)
      ) {
        setLoadingQuote(false);
        setSliceProgress(null);
        setQuote(buildPreSlicedQuote(preEstimate, settings, target.metrics));
        return;
      }
      setLoadingQuote(true);
      // The model goes to the slicer as a binary STL at the chosen scale.
      const stl = toBinaryStl(target.positions, scale / 100);

      try {
        // Slice it here, in the visitor's browser (OrcaSlicer compiled to WASM),
        // with the print settings from prices.json. Nothing is uploaded, and the
        // grams and the print time come out of the G-code. There is no server to
        // fall back on: this is the whole slicer.
        let estimateReason: string | null = null;
        const colors = target.colors
          ? target.colors.palette.map((hex, i) => ({ hex, share: target.colors!.areaShare[i] ?? 0 }))
          : null;
        try {
          const { sliceInBrowser, exceedsBuildVolume } = await import("~/lib/slicer.browser");
          // A plate larger than the build volume cannot be printed as one
          // piece, and slicing it only burns minutes before the timeout —
          // go straight to the labelled estimate with the reason named.
          const scaledDims = {
            widthMm: target.metrics.widthMm * (scale / 100),
            depthMm: target.metrics.depthMm * (scale / 100),
            heightMm: target.metrics.heightMm * (scale / 100),
          };
          if (exceedsBuildVolume(scaledDims, settings.buildVolume)) {
            estimateReason = "too-large";
          } else {
            const startedAt = Date.now();
            setSliceProgress({ phase: "preparing", fraction: null, startedAt });
            const outcome = await sliceInBrowser(
              stl,
              settings,
              chosenMaterial,
              target.colors?.paint,
              (progress) => {
                if (token === sliceToken.current) setSliceProgress({ ...progress, startedAt });
              },
            );
            if (token !== sliceToken.current) return;
            if (outcome.slice) {
              setQuote(
                buildQuote({
                  metrics: target.metrics,
                  settings,
                  materialId: chosenMaterial,
                  scalePercent: scale,
                  sliced: outcome.slice,
                  colors,
                }),
              );
              return;
            }
            if (outcome.failure)
              estimateReason = outcome.failure.detail
                ? `${outcome.failure.reason}:${outcome.failure.detail}`
                : outcome.failure.reason;
          }
        } catch {
          estimateReason = "unavailable";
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
            colors,
          }),
        );
      } finally {
        if (token === sliceToken.current) {
          setLoadingQuote(false);
          setSliceProgress(null);
        }
      }
    },
    [settings, preEstimate],
  );

  // Re-quote whenever the model, the material, the scale or the settings change.
  useEffect(() => {
    if (!mesh || !materialId || !settings) return;
    const timer = setTimeout(() => void requestQuote(mesh, materialId, scalePercent), 200);
    return () => clearTimeout(timer);
  }, [mesh, materialId, scalePercent, settings, requestQuote]);

  const showModel = useCallback((parsed: ParsedMesh, handoff?: HandoffModel) => {
    setError(null);
    setMesh(parsed);
    setQuote(null);
    setHandoffNotice(handoff ? { modelName: handoff.modelName } : null);
    setHandoffModelName(handoff?.modelName ?? null);
    // Metadata belongs to this model only; an upload or sample clears it.
    const estimate = handoff?.printEstimate ?? null;
    setPreEstimate(estimate);
    if (estimate) {
      // The material picker mirrors the pre-sliced profile.
      const match = settingsRef.current?.materials.find(
        (material) => material.id.toUpperCase() === estimate.profile.material,
      );
      if (match) setMaterialId(match.id);
      else pendingMaterial.current = estimate.profile.material;
      setScalePercent(100);
      setScaleText(null);
    }
  }, []);

  /** Parse a model buffer and show it; false (with the error shown) on failure. */
  const loadModelBuffer = useCallback(
    (fileName: string, buffer: ArrayBuffer, handoff?: HandoffModel): boolean => {
      try {
        showModel(parseMeshFile(fileName, buffer), handoff);
        return true;
      } catch (err) {
        setError(err instanceof MeshParseError ? (`meshError.${err.code}` as MessageKey) : "error.readFile");
        return false;
      }
    },
    [showModel],
  );

  // Model handoff from brepia_viewer (protocol v1, see src/lib/handoff.ts):
  // announce readiness to the opener and load a handed-over model exactly
  // like an upload. Only the allowlisted origin is accepted.
  useEffect(
    () =>
      installHandoffListener(window, (handoff) =>
        loadModelBuffer(handoff.fileName, handoff.data, handoff),
      ),
    [loadModelBuffer],
  );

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
        setError("error.fileType");
        return;
      }
      if (file.size > MAX_BYTES) {
        setError("error.fileTooLarge");
        return;
      }
      setParsing(true);
      setError(null);
      try {
        const buffer = await file.arrayBuffer();
        // Let the dropzone repaint before the (synchronous) parse takes over.
        await new Promise((resolve) => setTimeout(resolve, 0));
        loadModelBuffer(file.name, buffer);
      } catch {
        setError("error.readFile");
      } finally {
        setParsing(false);
      }
    },
    [loadModelBuffer],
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
            <p className="mt-1 text-[11px] uppercase tracking-[0.18em] text-zinc-500">{t("header.tagline")}</p>
          </div>
        </div>
        <div className="flex items-center gap-3 sm:gap-4">
          <LanguageSwitcher />
          <p className="hidden text-xs text-zinc-500 sm:block">{t("header.instant")}</p>
          <Link
            to="/settings"
            className="rounded-full border border-white/15 px-3.5 py-1.5 text-xs text-zinc-300 transition hover:bg-white/10"
          >
            {t("header.settings")}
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
              <ModelViewer positions={mesh.positions} vertexColors={mesh.colors?.vertexColors ?? null} modelKey={mesh.name} />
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
                    {parsing ? t("drop.reading") : t("drop.title")}
                  </p>
                  <p className="mt-1 text-sm text-zinc-400">{t("drop.hint")}</p>
                </div>
                <span className="rounded-full border border-white/15 bg-white/5 px-4 py-1.5 text-xs font-medium text-zinc-200">
                  {t("drop.choose")}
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
                  {dec(lang, dims.widthMm)} × {dec(lang, dims.depthMm)} × {dec(lang, dims.heightMm)} mm
                </span>
                <span className="text-zinc-600">·</span>
                <span>{dec(lang, (mesh.metrics.volumeMm3 * scaleFactor ** 3) / 1000)} cm³</span>
                {tooLargeForBed && (
                  <>
                    <span className="text-zinc-600">·</span>
                    <span className="text-amber-300">
                      {t("model.tooLarge", { x: bed?.xMm ?? 0, y: bed?.yMm ?? 0, z: bed?.zMm ?? 0 })}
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
                {mesh ? t("model.uploadAnother") : t("model.upload")}
              </label>
              <span className="text-[11px] uppercase tracking-[0.14em] text-zinc-500">{t("model.samples")}</span>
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
                    {t(`sample.${sample.id}` as MessageKey)}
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
            <h2 className="text-sm font-semibold tracking-tight text-white">{t("quote.title")}</h2>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[10px] font-medium uppercase tracking-[0.14em] ${
                loadingQuote
                  ? "border-sky-400/25 bg-sky-400/10 text-sky-300"
                  : quote?.method === "slicer" || quote?.method === "pre-sliced"
                    ? "border-sky-400/25 bg-sky-400/10 text-sky-300"
                    : quote?.method === "estimate"
                      ? "border-amber-400/25 bg-amber-400/10 text-amber-300"
                      : "border-white/10 bg-white/[0.04] text-zinc-400"
              }`}
            >
              {loadingQuote
                ? t("badge.slicing")
                : quote?.method === "pre-sliced"
                  ? t("badge.preSliced")
                  : quote?.method === "slicer"
                    ? t("badge.sliced")
                  : quote?.method === "estimate"
                    ? t("badge.estimate")
                    : mesh
                      ? t("badge.noQuote")
                      : t("badge.noModel")}
            </span>
          </div>

          {sliceProgress && (
            <div className="px-6 pt-4">
              <SliceProgress progress={sliceProgress} />
            </div>
          )}

          {error && (
            <p className="mx-6 mt-4 rounded-lg border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-xs leading-relaxed text-rose-200">
              {t(error)}
            </p>
          )}

          {handoffNotice && (
            <div className="mx-6 mt-4 flex items-start justify-between gap-3 rounded-lg border border-sky-400/25 bg-sky-400/10 px-3 py-2 text-xs leading-relaxed text-sky-200">
              <p>
                {handoffNotice.modelName
                  ? t("handoff.received", { model: handoffNotice.modelName })
                  : t("handoff.receivedNoName")}
              </p>
              <button
                type="button"
                onClick={() => setHandoffNotice(null)}
                aria-label={t("handoff.dismiss")}
                className="shrink-0 text-sky-300 transition hover:text-white"
              >
                ×
              </button>
            </div>
          )}

          {/* Material picker — name and price per kg only */}
          <div className="mt-5 px-6">
            <p className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">{t("material.title")}</p>
            <div className="mt-2 flex flex-col gap-1.5">
              {!settings && <p className="text-xs text-zinc-500">{t("prices.loading")}</p>}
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
              <p className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">{t("scale.title")}</p>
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
              aria-label={t("scale.ariaSlider")}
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
                aria-label={t("scale.ariaField")}
              />
              <span className="text-[11px] text-zinc-500">
                {mesh ? `${dec(lang, dims.widthMm)} × ${dec(lang, dims.depthMm)} × ${dec(lang, dims.heightMm)} mm` : t("scale.noModel")}
              </span>
            </div>
          </div>

          <div className="mt-6 px-6">
            <p className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">{t("filament.title")}</p>
            <p className={`mt-1 text-3xl font-semibold tracking-tight ${loadingQuote ? "text-zinc-600" : "text-white"}`}>
              {quote ? gramsText(lang, quote.filamentGrams) : mesh ? "…" : "—"}
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              {quote
                ? `${quote.material.name} · ${quote.material.pricePerKg} kr/kg · ${t("filament.metres", { metres: dec(lang, quote.filamentMetres) })}`
                : chosenMaterial
                  ? `${chosenMaterial.name} · ${chosenMaterial.pricePerKg} kr/kg`
                  : settings
                    ? "—"
                    : t("prices.loading")}
            </p>
          </div>

          <div className="mt-5 px-6">
            <div className="rounded-xl border border-white/10 bg-white/[0.03] px-3.5 py-3">
              <p className="text-[10px] uppercase tracking-[0.14em] text-zinc-500">{t("printTime.title")}</p>
              <p className="mt-1 text-sm font-medium text-zinc-100">{quote ? durationText(quote.printSeconds) : "—"}</p>
              <p className="mt-1 text-[11px] text-zinc-500">{quote ? methodText(lang, quote) : "—"}</p>
            </div>
          </div>

          <div className={`mt-6 border-t border-white/5 px-6 pt-5 transition-opacity ${loadingQuote ? "opacity-50" : ""}`}>
            <Line
              label={t("line.material")}
              hint={
                quote
                  ? `${gramsText(lang, quote.filamentGrams)} ${quote.material.name} × ${rateText(lang, quote.material.pricePerKg)} kr/kg`
                  : chosenMaterial?.name ?? ""
              }
              value={breakdown ? kr(lang, breakdown.materialSEK) : "—"}
            />
            {quote && quote.filaments.length > 1 && (
              <div className="pb-1">
                {quote.filaments.map((filament, i) => (
                  <div key={i} className="flex items-baseline justify-between gap-4 py-0.5 pl-3">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden
                        className="h-2.5 w-2.5 shrink-0 rounded-full border border-white/70 shadow-[0_0_0_1px_rgba(0,0,0,0.65)]"
                        style={{ backgroundColor: filament.hex ?? "#71717a" }}
                      />
                      <p className="truncate text-xs text-zinc-400">
                        {filament.hex ?? t("filament.otherColours")} · {gramsText(lang, filament.grams)} ·{" "}
                        {dec(lang, filament.metres)} m
                      </p>
                    </div>
                    <p className="shrink-0 text-xs tabular-nums text-zinc-300">{kr(lang, filament.materialSEK)}</p>
                  </div>
                ))}
                {quote.purgeGrams > 0 && (
                  <p className="pl-3 pt-1 text-[11px] text-zinc-500">
                    {t("filament.purgeNote", { grams: gramsText(lang, quote.purgeGrams) })}
                  </p>
                )}
                {quote.filamentSplitEstimated && (
                  <p className="pl-3 pt-1 text-[11px] text-zinc-500">{t("filament.splitEstimated")}</p>
                )}
              </div>
            )}
            <Line
              label={t("line.machineTime")}
              hint={
                quote && breakdown
                  ? `${durationText(quote.printSeconds)} × ${rateText(lang, breakdown.machineHourlyRate)} kr/h`
                  : ""
              }
              value={breakdown ? kr(lang, breakdown.machineSEK) : "—"}
            />

            <div className="mt-4 flex items-baseline justify-between border-t border-white/10 pt-4">
              <span className="text-sm text-zinc-400">{t("line.total")}</span>
              <span className="text-2xl font-semibold tracking-tight text-white">
                {breakdown ? kr(lang, breakdown.totalSEK) : "—"}
              </span>
            </div>
          </div>

          {quote && mesh && (
            <QuoteRequestForm modelName={handoffModelName ?? mesh.name} quote={quote} updating={loadingQuote} />
          )}

          <div className="mt-auto px-6 pb-6 pt-6">
            <p className="text-[11px] leading-relaxed text-zinc-500">
              {loadingQuote
                ? t("footer.slicing")
                : quote?.method === "pre-sliced"
                  ? t("footer.preSliced")
                  : quote?.method === "slicer"
                    ? t("footer.sliced")
                  : quote?.method === "estimate"
                    ? t("footer.estimate", { reason: failureText(lang, quote.estimateReason) })
                    : t("footer.empty")}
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

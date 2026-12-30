import { useEffect, useState } from "react";
import { useLanguage } from "~/components/language";
import {
  elapsedSeconds,
  phaseMessageKey,
  progressPercent,
  showSlowHint,
  type SliceProgressState,
} from "~/lib/slice-progress";

/**
 * The prominent "something is happening" indicator on the quote card while a
 * slice runs: spinner, the current step in words, elapsed seconds, and a
 * progress bar — determinate with the kernel's real fraction once it
 * reports one, indeterminate before that. Gone the moment the quote lands.
 */
export function SliceProgress({ progress }: { progress: SliceProgressState }) {
  const { t } = useLanguage();
  const [now, setNow] = useState(() => Date.now());

  // Tick the elapsed readout; a quarter second keeps it visibly moving.
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [progress.startedAt]);

  const percent = progressPercent(progress.fraction);
  const step = t(phaseMessageKey(progress.phase));

  return (
    <div className="rounded-xl border border-sky-400/25 bg-sky-400/10 px-4 py-3.5">
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="h-5 w-5 shrink-0 rounded-full border-2 border-sky-300/30 border-t-sky-300 motion-safe:animate-spin"
        />
        <p role="status" aria-live="polite" className="min-w-0 flex-1 text-sm font-medium text-sky-100">
          {step}
        </p>
        <p aria-hidden className="shrink-0 text-sm tabular-nums text-sky-200">
          {percent !== null && <span className="font-semibold">{t("progress.percent", { percent })}</span>}
          <span className={percent !== null ? "ml-2 text-sky-300/80" : "text-sky-300/80"}>
            {t("progress.elapsed", { seconds: elapsedSeconds(progress.startedAt, now) })}
          </span>
        </p>
      </div>
      <div
        role="progressbar"
        aria-label={t("progress.ariaLabel")}
        aria-valuemin={0}
        aria-valuemax={100}
        {...(percent !== null ? { "aria-valuenow": percent } : {})}
        className="mt-3 h-2 overflow-hidden rounded-full bg-white/10"
      >
        {percent !== null ? (
          <div
            className="h-full rounded-full bg-sky-400 transition-[width] duration-200 ease-out"
            style={{ width: `${percent}%` }}
          />
        ) : (
          <div aria-hidden className="slice-progress-indeterminate h-full w-1/3 rounded-full bg-sky-400/80" />
        )}
      </div>
      {showSlowHint(progress.startedAt, now) && (
        <p className="mt-2.5 text-xs leading-relaxed text-sky-200/80">{t("progress.slowHint")}</p>
      )}
    </div>
  );
}

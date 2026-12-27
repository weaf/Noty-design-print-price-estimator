import { useState, type FormEvent } from "react";
import type { Quote } from "~/lib/estimate";
import {
  QUOTE_REQUEST_CC_EMAIL,
  QUOTE_REQUEST_EMAIL,
  quoteRequestBody,
  quoteRequestMailto,
  quoteRequestSubject,
} from "~/lib/quoteRequest";
import { methodText, t as translate } from "~/lib/i18n";
import { useLanguage } from "~/components/language";

/**
 * Sends a quote request through the customer's own mail client.
 *
 * There is no server, so nothing is sent from this page: pressing the button
 * opens a pre-filled `mailto:` in the customer's mail app, where they attach the
 * model file and press send. The details are always shown underneath as a
 * fallback with a copy button, and the wording never says the request arrived.
 */
export function QuoteRequestForm({
  modelName,
  quote,
  updating = false,
}: {
  modelName: string;
  quote: Quote;
  /** A re-slice is running: the quote on screen is stale, so lock the form. */
  updating?: boolean;
}) {
  const { lang, t } = useLanguage();
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<"form.errorMissing" | "form.errorEmail" | null>(null);
  const [opened, setOpened] = useState(false);
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");

  const input = {
    modelName,
    customerName: customerName.trim(),
    customerEmail: customerEmail.trim(),
    message,
    details: {
      materialName: quote.material.name,
      pricePerKg: quote.material.pricePerKg,
      scalePercent: quote.scalePercent,
      dimensionsMm: quote.dimensionsMm,
      filamentGrams: quote.filamentGrams,
      filamentMetres: quote.filamentMetres,
      printSeconds: quote.printSeconds,
      breakdown: quote.breakdown,
      filaments: quote.filaments,
      filamentSplitEstimated: quote.filamentSplitEstimated,
      purgeGrams: quote.purgeGrams,
      methodLabel: methodText(lang, quote),
    },
  };

  const clipboardText = `${translate(lang, "clipboard.to", { email: QUOTE_REQUEST_EMAIL })}\n${translate(lang, "clipboard.cc", { email: QUOTE_REQUEST_CC_EMAIL })}\n${translate(lang, "clipboard.subject", { subject: quoteRequestSubject(input, lang) })}\n\n${quoteRequestBody(input, lang)}`;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!customerName.trim() || !customerEmail.trim()) {
      setError("form.errorMissing");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())) {
      setError("form.errorEmail");
      return;
    }
    setError(null);
    setCopied("idle");
    setOpened(true);
    // Hand the request to the customer's mail client. Nothing is sent from here.
    const link = document.createElement("a");
    link.href = quoteRequestMailto(input, lang);
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const copy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(clipboardText);
      } else {
        const area = document.createElement("textarea");
        area.value = clipboardText;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        area.remove();
      }
      setCopied("copied");
    } catch {
      setCopied("failed");
    }
  };

  const field =
    "w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-zinc-100 outline-none placeholder:text-zinc-600 focus:border-white/30";

  return (
    <div className="mt-6 border-t border-white/5 px-6 pt-5">
      <p className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">{t("form.title")}</p>
      <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-500">
        {updating ? t("form.introUpdating") : t("form.intro")}
      </p>

      <form className="mt-3 flex flex-col gap-2" onSubmit={submit}>
        <fieldset disabled={updating} className="flex flex-col gap-2 disabled:opacity-50">
        <input
          type="text"
          value={customerName}
          onChange={(event) => setCustomerName(event.target.value)}
          placeholder={t("form.name")}
          aria-label={t("form.name")}
          className={field}
        />
        <input
          type="email"
          value={customerEmail}
          onChange={(event) => setCustomerEmail(event.target.value)}
          placeholder={t("form.email")}
          aria-label={t("form.email")}
          className={field}
        />
        <textarea
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          placeholder={t("form.message")}
          aria-label={t("form.message")}
          rows={3}
          className={`${field} resize-none`}
        />
        {error && (
          <p className="rounded-lg border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-xs leading-relaxed text-rose-200">
            {t(error)}
          </p>
        )}
        <button
          type="submit"
          className="mt-1 rounded-full bg-white px-4 py-2 text-sm font-medium text-zinc-900 transition hover:bg-zinc-200"
        >
          {updating ? t("form.updating") : t("form.submit")}
        </button>
        </fieldset>
      </form>

      {opened && (
        <div className="mt-3 rounded-xl border border-amber-300/25 bg-amber-400/5 px-3.5 py-3">
          <p className="text-xs font-medium text-amber-200">{t("form.fallbackTitle")}</p>
          <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
            {t("form.fallbackBody", { email: QUOTE_REQUEST_EMAIL, cc: QUOTE_REQUEST_CC_EMAIL, model: modelName })}
          </p>
          <button
            type="button"
            disabled={updating}
            onClick={() => void copy()}
            className="mt-2 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:bg-white/10"
          >
            {t("form.copy")}
          </button>
          {copied === "copied" && (
            <p className="mt-2 text-[11px] text-emerald-300">{t("form.copied")}</p>
          )}
          {copied === "failed" && (
            <p className="mt-2 text-[11px] text-rose-300">
              {t("form.copyFailed")}
            </p>
          )}
          {copied !== "idle" && (
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-white/10 bg-black/40 p-2 text-[10px] leading-relaxed text-zinc-400">
              {clipboardText}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

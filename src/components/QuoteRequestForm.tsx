import { useState, type FormEvent } from "react";
import type { Quote } from "~/lib/estimate";
import {
  QUOTE_REQUEST_CC_EMAIL,
  QUOTE_REQUEST_EMAIL,
  quoteRequestBody,
  quoteRequestMailto,
  quoteRequestSubject,
} from "~/lib/quoteRequest";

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
  const [customerName, setCustomerName] = useState("");
  const [customerEmail, setCustomerEmail] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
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
      methodLabel: quote.methodLabel,
    },
  };

  const clipboardText = `To: ${QUOTE_REQUEST_EMAIL}\nCc: ${QUOTE_REQUEST_CC_EMAIL}\nSubject: ${quoteRequestSubject(input)}\n\n${quoteRequestBody(input)}`;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!customerName.trim() || !customerEmail.trim()) {
      setError("Add your name and email so the owner can reply.");
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())) {
      setError("That email address doesn't look right.");
      return;
    }
    setError(null);
    setCopied("idle");
    setOpened(true);
    // Hand the request to the customer's mail client. Nothing is sent from here.
    const link = document.createElement("a");
    link.href = quoteRequestMailto(input);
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
      <p className="text-[11px] uppercase tracking-[0.16em] text-zinc-500">Request this print</p>
      <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-500">
        {updating
          ? "Updating the quote — the form unlocks when slicing finishes, so a request can never carry stale numbers."
          : "This opens your own email app with the quote filled in. Attach the model file there and press send — the request only reaches us when you send it."}
      </p>

      <form className="mt-3 flex flex-col gap-2" onSubmit={submit}>
        <fieldset disabled={updating} className="flex flex-col gap-2 disabled:opacity-50">
        <input
          type="text"
          value={customerName}
          onChange={(event) => setCustomerName(event.target.value)}
          placeholder="Your name"
          aria-label="Your name"
          className={field}
        />
        <input
          type="email"
          value={customerEmail}
          onChange={(event) => setCustomerEmail(event.target.value)}
          placeholder="Your email"
          aria-label="Your email"
          className={field}
        />
        <textarea
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          placeholder="Anything we should know? Colour, quantity, deadline…"
          aria-label="Your message"
          rows={3}
          className={`${field} resize-none`}
        />
        {error && (
          <p className="rounded-lg border border-rose-400/25 bg-rose-500/10 px-3 py-2 text-xs leading-relaxed text-rose-200">
            {error}
          </p>
        )}
        <button
          type="submit"
          className="mt-1 rounded-full bg-white px-4 py-2 text-sm font-medium text-zinc-900 transition hover:bg-zinc-200"
        >
          {updating ? "Updating quote…" : "Open email with this quote"}
        </button>
        </fieldset>
      </form>

      {opened && (
        <div className="mt-3 rounded-xl border border-amber-300/25 bg-amber-400/5 px-3.5 py-3">
          <p className="text-xs font-medium text-amber-200">If your mail app did not open</p>
          <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
            Copy the request and send it to{" "}
            <span className="font-medium text-zinc-200">{QUOTE_REQUEST_EMAIL}</span> (cc{" "}
            <span className="font-medium text-zinc-200">{QUOTE_REQUEST_CC_EMAIL}</span>) from any email app, attaching{" "}
            <span className="text-zinc-300">{modelName}</span>. Nothing has been sent yet.
          </p>
          <button
            type="button"
            disabled={updating}
            onClick={() => void copy()}
            className="mt-2 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:bg-white/10"
          >
            Copy the request
          </button>
          {copied === "copied" && (
            <p className="mt-2 text-[11px] text-emerald-300">Copied — paste it into an email and send it.</p>
          )}
          {copied === "failed" && (
            <p className="mt-2 text-[11px] text-rose-300">
              Could not copy automatically — select the text below and copy it.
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

/**
 * Where quote requests go.
 *
 * There is no server and no email service: a request leaves through the
 * customer's own mail client as a `mailto:` link. The owner is the recipient;
 * the assistant's mailbox is CC'd (owner decision 2026-12-27) so it can help
 * analyse requests. The customer sees both addresses in their mail client.
 */
import { dec, durationText, gramsText, kr, rateText, t, type Lang } from "./i18n";

export const QUOTE_REQUEST_EMAIL = "sakrofag@gmail.com";

/** CC on every quote request: the assistant\'s mailbox, for analysis help. */
export const QUOTE_REQUEST_CC_EMAIL = "tonyjadi@muse.ai";

/** What a customer fills in, plus the quote they are asking about. */
export type QuoteRequestInput = {
  modelName: string;
  customerName: string;
  customerEmail: string;
  message: string;
  details: QuoteRequestDetails;
};

/** The quote, already formatted the way the customer sees it on the page. */
export type QuoteRequestDetails = {
  materialName: string;
  pricePerKg: number;
  scalePercent: number;
  dimensionsMm: { widthMm: number; depthMm: number; heightMm: number };
  filamentGrams: number;
  filamentMetres: number;
  printSeconds: number;
  breakdown: { materialSEK: number; machineSEK: number; totalSEK: number; machineHourlyRate: number };
  /** per-colour split when the model is coloured; hex null = other colours */
  filaments?: { hex: string | null; grams: number; metres: number; materialSEK: number }[];
  filamentSplitEstimated?: boolean;
  purgeGrams?: number;
  methodLabel: string;
};

export function quoteRequestSubject(input: QuoteRequestInput, lang: Lang = "en"): string {
  return t(lang, "email.subject", {
    model: input.modelName,
    material: input.details.materialName,
    scale: input.details.scalePercent,
  });
}

/** The plain-text request: the model's numbers, the customer's words, their contact. */
export function quoteRequestBody(input: QuoteRequestInput, lang: Lang = "en"): string {
  const d = input.details;
  const lines = [
    t(lang, "email.greeting"),
    "",
    t(lang, "email.intro"),
    "",
    t(lang, "email.model", { model: input.modelName }),
    t(lang, "email.material", { material: d.materialName, price: d.pricePerKg }),
    t(lang, "email.scale", { scale: d.scalePercent }),
    t(lang, "email.size", {
      width: dec(lang, d.dimensionsMm.widthMm),
      depth: dec(lang, d.dimensionsMm.depthMm),
      height: dec(lang, d.dimensionsMm.heightMm),
    }),
    t(lang, "email.filament", { grams: gramsText(lang, d.filamentGrams), metres: dec(lang, d.filamentMetres) }),
    t(lang, "email.printTime", { duration: durationText(d.printSeconds) }),
    t(lang, "email.price", { price: kr(lang, d.breakdown.totalSEK) }),
    t(lang, "email.breakdown", {
      material: kr(lang, d.breakdown.materialSEK),
      machine: kr(lang, d.breakdown.machineSEK),
      rate: rateText(lang, d.breakdown.machineHourlyRate),
    }),
    ...((d.filaments?.length ?? 0) > 1
      ? [
          ...d.filaments!.map((f) =>
            t(lang, "email.filamentColour", {
              colour: f.hex ?? t(lang, "filament.otherColours"),
              grams: gramsText(lang, f.grams),
              metres: dec(lang, f.metres),
              price: kr(lang, f.materialSEK),
            }),
          ),
          ...(d.purgeGrams && d.purgeGrams > 0
            ? [t(lang, "email.purge", { grams: gramsText(lang, d.purgeGrams) })]
            : []),
          ...(d.filamentSplitEstimated ? [t(lang, "email.splitEstimated")] : []),
        ]
      : []),
    t(lang, "email.method", { method: d.methodLabel }),
    "",
    t(lang, "email.attach", { model: input.modelName }),
    "",
    t(lang, "email.message"),
    input.message.trim() || t(lang, "email.noMessage"),
    "",
    t(lang, "email.name", { name: input.customerName }),
    t(lang, "email.email", { email: input.customerEmail }),
  ];
  return lines.join("\n");
}

/** The `mailto:` the customer's mail client opens, pre-filled with everything above. */
export function quoteRequestMailto(
  input: QuoteRequestInput,
  lang: Lang = "en",
  to = QUOTE_REQUEST_EMAIL,
  cc = QUOTE_REQUEST_CC_EMAIL,
): string {
  const subject = encodeURIComponent(quoteRequestSubject(input, lang));
  const body = encodeURIComponent(quoteRequestBody(input, lang));
  return `mailto:${to}?cc=${encodeURIComponent(cc)}&subject=${subject}&body=${body}`;
}

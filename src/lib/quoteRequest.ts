/**
 * Where quote requests go.
 *
 * There is no server and no email service: a request leaves through the
 * customer's own mail client as a `mailto:` link. The owner is the recipient;
 * the assistant's mailbox is CC'd (owner decision 2026-12-27) so it can help
 * analyse requests. The customer sees both addresses in their mail client.
 */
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
  breakdown: { materialSEK: number; machineSEK: number; totalSEK: number };
  methodLabel: string;
};

const kr = (value: number) => `${value.toFixed(2).replace(".", ",")} kr`;
const grams = (value: number) => `${value.toFixed(1).replace(".", ",")} g`;
const mm = (value: number) => value.toFixed(1).replace(".", ",");

function duration(seconds: number) {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function quoteRequestSubject(input: QuoteRequestInput): string {
  return `Quote request: ${input.modelName} — ${input.details.materialName}, ${input.details.scalePercent} %`;
}

/** The plain-text request: the model's numbers, the customer's words, their contact. */
export function quoteRequestBody(input: QuoteRequestInput): string {
  const d = input.details;
  const lines = [
    "Hi notydesign,",
    "",
    "I'd like a quote for this model.",
    "",
    `Model: ${input.modelName}`,
    `Material: ${d.materialName} (${d.pricePerKg} kr/kg)`,
    `Scale: ${d.scalePercent} %`,
    `Size: ${mm(d.dimensionsMm.widthMm)} × ${mm(d.dimensionsMm.depthMm)} × ${mm(d.dimensionsMm.heightMm)} mm`,
    `Filament: ${grams(d.filamentGrams)} (${d.filamentMetres.toFixed(1).replace(".", ",")} m)`,
    `Print time: ${duration(d.printSeconds)}`,
    `Price shown on the site: ${kr(d.breakdown.totalSEK)}`,
    `  material ${kr(d.breakdown.materialSEK)} + machine time ${kr(d.breakdown.machineSEK)}`,
    `How the numbers were made: ${d.methodLabel}`,
    "",
    `Please attach the model file (${input.modelName}) to this email.`,
    "",
    "My message:",
    input.message.trim() || "(no message)",
    "",
    `Name: ${input.customerName}`,
    `Email: ${input.customerEmail}`,
  ];
  return lines.join("\n");
}

/** The `mailto:` the customer's mail client opens, pre-filled with everything above. */
export function quoteRequestMailto(
  input: QuoteRequestInput,
  to = QUOTE_REQUEST_EMAIL,
  cc = QUOTE_REQUEST_CC_EMAIL,
): string {
  const subject = encodeURIComponent(quoteRequestSubject(input));
  const body = encodeURIComponent(quoteRequestBody(input));
  return `mailto:${to}?cc=${encodeURIComponent(cc)}&subject=${subject}&body=${body}`;
}

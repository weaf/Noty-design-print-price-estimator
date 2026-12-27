import { describe, expect, test } from "bun:test";
import {
  QUOTE_REQUEST_CC_EMAIL,
  QUOTE_REQUEST_EMAIL,
  quoteRequestBody,
  quoteRequestMailto,
  quoteRequestSubject,
  type QuoteRequestInput,
} from "./quoteRequest";

const input: QuoteRequestInput = {
  modelName: "cylinder.stl",
  customerName: "Test Kund",
  customerEmail: "kund@example.se",
  message: "Blå, tack.",
  details: {
    materialName: "PLA",
    pricePerKg: 100,
    scalePercent: 100,
    dimensionsMm: { widthMm: 60, depthMm: 60, heightMm: 40 },
    filamentGrams: 17.8,
    filamentMetres: 6.0,
    printSeconds: 4020,
    breakdown: { materialSEK: 1.78, machineSEK: 16.75, totalSEK: 18.53 },
    methodLabel: "OrcaSlicer slice",
  },
};

describe("quote request mailto", () => {
  test("owner is recipient, assistant mailbox is CC'd (owner decision 2026-12-27)", () => {
    expect(QUOTE_REQUEST_CC_EMAIL).toBe("tonyjadi@muse.ai");
    const url = quoteRequestMailto(input);
    expect(url.startsWith(`mailto:${QUOTE_REQUEST_EMAIL}?`)).toBe(true);
    expect(url).toContain(`cc=${encodeURIComponent("tonyjadi@muse.ai")}`);
  });

  test("subject and body are unchanged apart from the cc parameter", () => {
    const url = quoteRequestMailto(input);
    const params = new URLSearchParams(url.slice(url.indexOf("?") + 1));
    expect(params.get("cc")).toBe("tonyjadi@muse.ai");
    expect(params.get("subject")).toBe(quoteRequestSubject(input));
    expect(params.get("body")).toBe(quoteRequestBody(input));
    expect(params.get("body")).toContain("Price shown on the site: 18,53 kr");
    expect(params.get("body")).not.toContain("minimum");
  });
});

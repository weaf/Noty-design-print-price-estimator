import { describe, expect, test } from "bun:test";
import { dec, failureText, kr, messages, methodText, resolveLang, t } from "./i18n";
import { quoteRequestBody, quoteRequestMailto, quoteRequestSubject, type QuoteRequestInput } from "./quoteRequest";

describe("dictionaries", () => {
  test("Swedish and English have identical keys, none empty", () => {
    expect(Object.keys(messages.sv).sort()).toEqual(Object.keys(messages.en).sort());
    for (const lang of ["sv", "en"] as const) {
      for (const value of Object.values(messages[lang])) expect(value.trim()).not.toBe("");
    }
  });

  test("placeholders match between languages", () => {
    const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const key of Object.keys(messages.en) as (keyof typeof messages.en)[]) {
      expect(placeholders(messages.sv[key])).toEqual(placeholders(messages.en[key]));
    }
  });
});

describe("language choice", () => {
  test("saved choice wins over the browser", () => {
    expect(resolveLang("en", "sv-SE")).toBe("en");
    expect(resolveLang("sv", "en-US")).toBe("sv");
  });

  test("Swedish browser gets Swedish, everything else English", () => {
    expect(resolveLang(null, "sv-SE")).toBe("sv");
    expect(resolveLang(null, "sv")).toBe("sv");
    expect(resolveLang(null, "en-GB")).toBe("en");
    expect(resolveLang(null, "de-DE")).toBe("en");
    expect(resolveLang("junk", undefined)).toBe("en");
  });
});

describe("number format follows the language", () => {
  test("Swedish decimal comma, English decimal point", () => {
    expect(dec("sv", 17.8)).toBe("17,8");
    expect(dec("en", 17.8)).toBe("17.8");
    expect(kr("sv", 18.53)).toBe("18,53 kr");
    expect(kr("en", 18.53)).toBe("18.53 kr");
  });
});

describe("method and failure labels", () => {
  test("localised in both languages", () => {
    expect(methodText("sv", { method: "slicer", slicerName: "OrcaSlicer (WASM)" })).toBe(
      "Slicad med OrcaSlicer (WASM)",
    );
    expect(methodText("en", { method: "slicer", slicerName: "OrcaSlicer (WASM)" })).toBe(
      "OrcaSlicer (WASM) slice",
    );
    expect(methodText("sv", { method: "estimate", estimateReason: "timeout" })).toContain("tog för lång tid");
    expect(failureText("en", "slicer-error:boom")).toBe("the slicer reported an error (boom)");
    expect(failureText("sv", "unavailable")).toContain("kunde inte starta");
    expect(failureText("sv", "too-large")).toContain("ryms inte i byggvolymen");
    expect(failureText("en", "too-large")).toContain("does not fit the build volume");
  });
});

const input: QuoteRequestInput = {
  modelName: "cylinder.stl",
  customerName: "Test Kund",
  customerEmail: "kund@example.se",
  message: "",
  details: {
    materialName: "PLA",
    pricePerKg: 120,
    scalePercent: 100,
    dimensionsMm: { widthMm: 60, depthMm: 60, heightMm: 40 },
    filamentGrams: 17.8,
    filamentMetres: 6.0,
    printSeconds: 4020,
    breakdown: { materialSEK: 2.14, machineSEK: 16.75, totalSEK: 18.89, machineHourlyRate: 15 },
    methodLabel: "Slicad med OrcaSlicer (WASM)",
  },
};

describe("quote email language", () => {
  test("Swedish subject, body and decimal comma", () => {
    expect(quoteRequestSubject(input, "sv")).toStartWith("Prisförfrågan:");
    const body = quoteRequestBody(input, "sv");
    expect(body).toContain("Pris som visades på sajten: 18,89 kr");
    expect(body).toContain("material 2,14 kr + maskintid 16,75 kr (15 kr/h)");
    expect(body).toContain("Filament: 17,8 g (6,0 m)");
    expect(body).toContain("Utskriftstid: 1 h 7 min");
    const params = new URLSearchParams(quoteRequestMailto(input, "sv").split("?")[1]);
    expect(params.get("cc")).toBe("tonyjadi@muse.ai");
    expect(params.get("subject")).toStartWith("Prisförfrågan:");
  });

  test("English subject, body and decimal point", () => {
    expect(quoteRequestSubject(input, "en")).toStartWith("Quote request:");
    const body = quoteRequestBody(input, "en");
    expect(body).toContain("Price shown on the site: 18.89 kr");
    expect(body).toContain("material 2.14 kr + machine time 16.75 kr (15 kr/h)");
    expect(t("en", "badge.sliced")).toBe("Sliced");
    expect(t("sv", "badge.sliced")).toBe("Slicad");
  });
});

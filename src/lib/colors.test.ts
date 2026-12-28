import { describe, expect, test } from "bun:test";
import { zipSync, strToU8 } from "fflate";
import { decodePaintShares, dominantPaintState, paintCodeForSlot } from "./colors";
import { parseMeshFile } from "./mesh";
import { buildQuote } from "./estimate";
import { sampleModels } from "./mesh";
import { quoteRequestBody, quoteRequestMailto, type QuoteRequestInput } from "./quoteRequest";

describe("paint code decoding", () => {
  test("whole-facet codes map to their filament state", () => {
    expect(decodePaintShares("4")?.get(1)).toBe(1);
    expect(decodePaintShares("8")?.get(2)).toBe(1);
    expect(decodePaintShares("0C")?.get(3)).toBe(1);
    expect(decodePaintShares("DC")?.get(16)).toBe(1);
    expect(paintCodeForSlot(0)).toBe("4");
    expect(paintCodeForSlot(1)).toBe("8");
    expect(paintCodeForSlot(2)).toBe("0C");
    expect(paintCodeForSlot(15)).toBe("DC");
  });

  test("split trees weight leaves by area", () => {
    // Split once (side 0): children state 2 and state 1, half the facet each.
    const shares = decodePaintShares("841");
    expect(shares?.get(2)).toBeCloseTo(0.5);
    expect(shares?.get(1)).toBeCloseTo(0.5);
    expect(dominantPaintState("8")).toBe(2);
  });

  test("malformed codes are refused, not guessed", () => {
    expect(decodePaintShares("")).toBeNull();
    expect(decodePaintShares("ZZ")).toBeNull();
    expect(decodePaintShares("44")).toBeNull(); // trailing nibble unconsumed
  });
});

/** Two 20 mm cubes side by side, red and blue, brepia Orca Color style. */
function twoCube3mf({ paint = true, projectSettings = true } = {}): ArrayBuffer {
  const cube = (ox: number) => {
    const c = [
      [0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0],
      [0, 0, 20], [20, 0, 20], [20, 20, 20], [0, 20, 20],
    ].map(([x, y, z]) => [x + ox, y, z]);
    const q = (a: number, b: number, cc: number, d: number) => [[a, b, cc], [a, cc, d]];
    const tris = [
      ...q(0, 1, 2, 3), ...q(4, 5, 6, 7), ...q(0, 1, 5, 4),
      ...q(1, 2, 6, 5), ...q(2, 3, 7, 6), ...q(3, 0, 4, 7),
    ];
    return { c, tris };
  };
  const a = cube(0);
  const b = cube(20);
  const vertices = [...a.c, ...b.c]
    .map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`)
    .join("");
  const tri = (t: number[], offset: number, slot: number) =>
    `<triangle v1="${t[0] + offset}" v2="${t[1] + offset}" v3="${t[2] + offset}" pid="2" p1="${slot}" p2="${slot}" p3="${slot}"${
      paint ? ` paint_color="${paintCodeForSlot(slot)}"` : ""
    }/>`;
  const triangles =
    a.tris.map((t) => tri(t, 0, 0)).join("") + b.tris.map((t) => tri(t, 8, 1)).join("");
  const model = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02" requiredextensions="m">
<resources><m:colorgroup id="2"><m:color color="#FF0000FF"/><m:color color="#0000FFFF"/></m:colorgroup>
<object id="1" type="model" name="buddies"><mesh><vertices>${vertices}</vertices><triangles>${triangles}</triangles></mesh></object></resources>
<build><item objectid="1"/></build></model>`;
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8("<Types/>"),
    "3D/3dmodel.model": strToU8(model),
  };
  if (projectSettings) {
    files["Metadata/project_settings.config"] = strToU8(
      JSON.stringify({ filament_colour: ["#FF0000", "#0000FF"], filament_type: ["PLA", "PLA"] }),
    );
    files["Metadata/model_settings.config"] = strToU8(
      '<config><object id="1"><metadata key="extruder" value="1"/></object></config>',
    );
  }
  const zipped = zipSync(files);
  return zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
}

describe("coloured 3MF parsing", () => {
  test("Orca Color: palette, slots, vertex colours, area shares, paint", () => {
    const mesh = parseMeshFile("buddies.3mf", twoCube3mf());
    expect(mesh.colors).not.toBeNull();
    const colors = mesh.colors!;
    expect(colors.palette).toEqual(["#FF0000", "#0000FF"]);
    expect([...colors.triangleSlot.slice(0, 12)]).toEqual(Array(12).fill(0));
    expect([...colors.triangleSlot.slice(12)]).toEqual(Array(12).fill(1));
    expect(colors.areaShare[0]).toBeCloseTo(0.5, 5);
    expect(colors.areaShare[1]).toBeCloseTo(0.5, 5);
    // Vertex colours: first vertex red (linear 1,0,0), first blue vertex (0,0,1).
    expect(colors.vertexColors[0]).toBeCloseTo(1);
    expect(colors.vertexColors[1]).toBeCloseTo(0);
    const blueVertex = 12 * 9;
    expect(colors.vertexColors[blueVertex + 2]).toBeCloseTo(1);
    // Paint for the slicer: every facet, brepia's own codes.
    expect(colors.paint?.extruderCount).toBe(2);
    expect(colors.paint?.facets.length).toBe(24);
    expect(colors.paint?.hex.split("\n").slice(0, 2)).toEqual(["4", "4"]);
    expect(colors.paint?.hex.split("\n").slice(12, 14)).toEqual(["8", "8"]);
  });

  test("standard colour data only: paint is synthesised from slots", () => {
    const mesh = parseMeshFile("buddies.3mf", twoCube3mf({ paint: false, projectSettings: false }));
    const colors = mesh.colors!;
    expect(colors.palette).toEqual(["#FF0000", "#0000FF"]);
    // Only the non-default slot needs marks; slot 0 is the default tool.
    expect(colors.paint?.facets.length).toBe(12);
    expect(colors.paint?.hex.split("\n").every((c) => c === "8")).toBe(true);
  });

  test("uncoloured 3MF and STL stay colourless", () => {
    const mesh = parseMeshFile("buddies.3mf", twoCube3mf({ paint: false, projectSettings: false }));
    expect(mesh.colors).not.toBeNull(); // standard colours still count
    const sample = sampleModels()[0].mesh;
    expect(sample.colors).toBeNull();
  });

  test("coloured OBJ vertex colours become a palette", () => {
    const obj = [
      "v 0 0 0 1 0 0", "v 20 0 0 1 0 0", "v 20 20 0 1 0 0", "v 0 20 0 1 0 0",
      "v 0 0 20 0 0 1", "v 20 0 20 0 0 1", "v 20 20 20 0 0 1", "v 0 20 20 0 0 1",
      "f 1 2 3", "f 1 3 4", "f 5 6 7", "f 5 7 8",
      "f 1 2 6", "f 1 6 5", "f 2 3 7", "f 2 7 6",
      "f 3 4 8", "f 3 8 7", "f 4 1 5", "f 4 5 8",
    ].join("\n");
    const mesh = parseMeshFile("cube.obj", new TextEncoder().encode(obj).buffer as ArrayBuffer);
    expect(mesh.colors?.palette).toEqual(["#FF0000", "#0000FF"]);
    expect(mesh.colors?.paint?.extruderCount).toBe(2);
  });
});

describe("per-filament pricing", () => {
  const metrics = sampleModels()[0].mesh.metrics;
  const colors = [
    { hex: "#FF0000", share: 0.75 },
    { hex: "#0000FF", share: 0.25 },
  ];

  test("slicer per-tool grams split the material price, summing to the total", () => {
    const quote = buildQuote({
      metrics,
      materialId: "pla",
      colors,
      sliced: {
        grams: 40, metres: 13.4, seconds: 3600, slicer: "Test",
        filaments: [
          { grams: 30, metres: 10 },
          { grams: 10, metres: 3.4 },
        ],
        purgeGrams: 2.5,
      },
    });
    expect(quote.filaments).toEqual([
      { hex: "#FF0000", grams: 30, metres: 10, materialSEK: 3.6 },
      { hex: "#0000FF", grams: 10, metres: 3.4, materialSEK: 1.2 },
    ]);
    expect(quote.filaments.reduce((s, f) => s + f.materialSEK, 0)).toBe(quote.breakdown.materialSEK);
    expect(quote.filamentSplitEstimated).toBe(false);
    expect(quote.purgeGrams).toBe(2.5);
    expect(quote.breakdown.totalSEK).toBe(19.8); // 4,80 material at 120 kr/kg + 15 machine
  });

  test("without per-tool grams the split is area-distributed and labelled", () => {
    const quote = buildQuote({ metrics, materialId: "pla", colors, estimateReason: "timeout" });
    expect(quote.method).toBe("estimate");
    expect(quote.filaments.length).toBe(2);
    expect(quote.filamentSplitEstimated).toBe(true);
    expect(quote.filaments[0].grams / quote.filamentGrams).toBeCloseTo(0.75, 1);
    expect(quote.filaments.reduce((s, f) => s + f.materialSEK, 0)).toBeCloseTo(quote.breakdown.materialSEK, 2);
  });

  test("uncoloured quote is unchanged: no filament rows", () => {
    const quote = buildQuote({
      metrics,
      materialId: "pla",
      sliced: { grams: 17.8, metres: 6, seconds: 4020, slicer: "Test" },
    });
    expect(quote.filaments).toEqual([]);
    expect(quote.breakdown.totalSEK).toBe(18.89);
  });
});

describe("quote email colour split", () => {
  const input: QuoteRequestInput = {
    modelName: "buddies.3mf",
    customerName: "Test Kund",
    customerEmail: "kund@example.se",
    message: "",
    details: {
      materialName: "PLA",
      pricePerKg: 120,
      scalePercent: 100,
      dimensionsMm: { widthMm: 40, depthMm: 20, heightMm: 20 },
      filamentGrams: 40,
      filamentMetres: 13.4,
      printSeconds: 3600,
      breakdown: { materialSEK: 4.8, machineSEK: 15, totalSEK: 19.8, machineHourlyRate: 15 },
      filaments: [
        { hex: "#FF0000", grams: 30, metres: 10, materialSEK: 3.6 },
        { hex: "#0000FF", grams: 10, metres: 3.4, materialSEK: 1.2 },
      ],
      purgeGrams: 2.5,
      methodLabel: "OrcaSlicer slice",
    },
  };

  test("Swedish body lists colour, grams and price per colour, CC kept", () => {
    const body = quoteRequestBody(input, "sv");
    expect(body).toContain("#FF0000: 30,0 g (10,0 m) — 3,60 kr");
    expect(body).toContain("#0000FF: 10,0 g (3,4 m) — 1,20 kr");
    expect(body).toContain("varav prime tower / purge: 2,5 g");
    expect(quoteRequestMailto(input, "sv")).toContain(`cc=${encodeURIComponent("tonyjadi@muse.ai")}`);
  });

  test("English body lists the split too", () => {
    const body = quoteRequestBody(input, "en");
    expect(body).toContain("#FF0000: 30.0 g (10.0 m) — 3.60 kr");
    expect(body).toContain("of which prime tower / purge: 2.5 g");
  });
});

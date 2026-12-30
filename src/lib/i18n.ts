/**
 * Swedish/English UI text, no library. The English dictionary defines the
 * keys; the Swedish one is typed against it, so a missing translation is a
 * type error. `{name}` placeholders are filled by `t`.
 */

export type Lang = "sv" | "en";

export const LANG_STORAGE_KEY = "noty-print-lab-lang";

/** Saved choice wins; otherwise Swedish browsers get Swedish, the rest English. */
export function resolveLang(stored: string | null, navigatorLanguage: string | null | undefined): Lang {
  if (stored === "sv" || stored === "en") return stored;
  return navigatorLanguage?.toLowerCase().startsWith("sv") ? "sv" : "en";
}

const en = {
  "meta.title": "Noty Print Lab — instant 3D print quotes",
  "meta.description":
    "Upload an STL, OBJ or 3MF and get an instant 3D printing quote: filament, print time and price in SEK.",
  "header.tagline": "3D print quoting",
  "header.instant": "Instant estimate · no account needed",
  "header.settings": "Settings",
  "header.settingsTagline": "Settings",
  "lang.switchTo": "Switch language",
  "notFound": "Page not found",
  "drop.title": "Drop your model here",
  "drop.reading": "Reading your model…",
  "drop.hint": "STL, OBJ or 3MF · up to 100 MB",
  "drop.choose": "Choose a file",
  "model.upload": "Upload a model",
  "model.uploadAnother": "Upload another",
  "model.samples": "Samples",
  "model.tooLarge": "larger than the {x} × {y} × {z} mm build volume",
  "handoff.received": "Model received from brepia_viewer: {model}",
  "handoff.receivedNoName": "Model received from brepia_viewer",
  "handoff.dismiss": "Dismiss",
  "sample.cube": "Calibration cube",
  "sample.cylinder": "Cylinder",
  "sample.torus": "Torus",
  "error.fileType": "That file type isn't supported — upload an STL, OBJ or 3MF.",
  "error.fileTooLarge": "That file is larger than 100 MB.",
  "error.readFile": "Could not read that file.",
  "meshError.noTriangles": "That file contains no triangles.",
  "meshError.noCoordinates": "The model has no valid coordinates.",
  "meshError.stlNoTriangles": "Could not read any triangles from that STL.",
  "meshError.stlDamaged": "That STL file looks empty or damaged.",
  "meshError.objNoFaces": "Could not read any faces from that OBJ.",
  "meshError.threeMfNeedsBrowser": "3MF needs a browser to read.",
  "meshError.threeMfNoModel": "That 3MF has no model inside it.",
  "meshError.threeMfUnreadable": "That 3MF model file could not be read.",
  "meshError.threeMfNoGeometry": "That 3MF model has no printable geometry.",
  "meshError.unsupported": "Upload an STL, OBJ or 3MF file.",
  "quote.title": "Instant quote",
  "badge.slicing": "Slicing…",
  "badge.sliced": "Sliced",
  "badge.estimate": "Estimate",
  "badge.preSliced": "Pre-calculated",
  "badge.noQuote": "No quote yet",
  "badge.noModel": "No model yet",
  "progress.preparing": "Preparing the model…",
  "progress.slicing": "Slicing with OrcaSlicer…",
  "progress.pricing": "Calculating the price…",
  "progress.percent": "{percent} %",
  "progress.elapsed": "{seconds} s",
  "progress.slowHint":
    "Large or multi-colour models can take up to a minute or two — this is happening in your browser, and the price appears here as soon as it is done.",
  "progress.ariaLabel": "Slicing progress",
  "material.title": "Material",
  "prices.loading": "Loading prices…",
  "scale.title": "Scale",
  "scale.ariaSlider": "Model scale in percent",
  "scale.ariaField": "Model scale percent",
  "scale.noModel": "no model yet",
  "filament.title": "Filament",
  "filament.metres": "{metres} m of filament",
  "printTime.title": "Print time",
  "line.material": "Material",
  "filament.otherColours": "Other colours",
  "filament.purgeNote": "of which {grams} prime tower / purge for colour changes",
  "filament.splitEstimated": "Colour split estimated from coloured surface area",
  "line.machineTime": "Machine time",
  "line.total": "Total",
  "method.sliced": "{slicer} slice",
  "method.estimate": "Geometry estimate",
  "method.preSliced": "Pre-calculated from a pre-sliced profile",
  "method.estimateReason": "Geometry estimate — {reason}",
  "failure.tooLarge": "the model does not fit the build volume in this orientation",
  "failure.timeout": "the slicer timed out",
  "failure.slicerError": "the slicer reported an error",
  "failure.slicerErrorDetail": "the slicer reported an error ({detail})",
  "failure.noPreset": "no slicer preset matches this material",
  "failure.emptyResult": "the slicer returned no filament or time for this model",
  "failure.unavailable": "the slicer could not start in this browser",
  "failure.superseded": "a newer quote replaced this one",
  "footer.slicing":
    "Slicing in your browser — the quote updates when it finishes, and the request form unlocks then.",
  "footer.sliced":
    "Sliced in your browser with the OrcaSlicer engine and this site's print settings — the grams and the print time come from the slice itself. Your model never left this page. Final price is confirmed when the order is placed.",
  "footer.estimate":
    "Estimated from your model's geometry, its size and the material you picked, because {reason}. Final price is confirmed after slicing.",
  "footer.preSliced":
    "Pre-calculated: this model was sliced in advance with the standard settings, so the price is shown right away. Change the material or scale and it is sliced here instead. Final price is confirmed when the order is placed.",
  "footer.empty":
    "Upload a model or pick a sample to get an instant quote. Slicing happens in your browser — your model never leaves this page.",
  "form.title": "Request this print",
  "form.intro":
    "This opens your own email app with the quote filled in. Attach the model file there and press send — the request only reaches us when you send it.",
  "form.introUpdating":
    "Updating the quote — the form unlocks when slicing finishes, so a request can never carry stale numbers.",
  "form.name": "Your name",
  "form.email": "Your email",
  "form.message": "Anything we should know? Colour, quantity, deadline…",
  "form.errorMissing": "Add your name and email so the owner can reply.",
  "form.errorEmail": "That email address doesn't look right.",
  "form.submit": "Open email with this quote",
  "form.updating": "Updating quote…",
  "form.fallbackTitle": "If your mail app did not open",
  "form.fallbackBody": "Copy the request and send it to {email} (cc {cc}) from any email app, attaching {model}. Nothing has been sent yet.",
  "form.copy": "Copy the request",
  "form.copied": "Copied — paste it into an email and send it.",
  "form.copyFailed": "Could not copy automatically — select the text below and copy it.",
  "settings.reset": "Reset to live values",
  "settings.openTool": "Open the quote tool",
  "settings.intro":
    "The print settings the model is sliced with — infill, walls, layer height, supports, speeds and build volume. Play with the numbers and the sample quote on the right updates as you type. Nothing here is saved: materials, prices and these settings go live only when {file} is edited by hand in the repository.",
  "settings.loadingLive": "Loading live values…",
  "settings.printing": "Printing",
  "settings.printingHint":
    "These are written over the slicer preset, so the print time on a quote is the time these settings really take.",
  "settings.supports": "Supports",
  "field.infill": "Infill",
  "field.walls": "Walls",
  "field.layerHeight": "Layer height",
  "field.extrusionWidth": "Extrusion width",
  "field.printSpeed": "Print speed",
  "field.firstLayerSpeed": "First layer speed",
  "field.travelSpeed": "Travel speed",
  "field.supportOverhang": "Support overhang",
  "field.buildVolumeX": "Build volume X",
  "field.buildVolumeY": "Build volume Y",
  "field.buildVolumeZ": "Build volume Z",
  "sampleQuote.title": "Live sample quote",
  "sampleQuote.slicing": "Slicing…",
  "sampleQuote.edited": "Edited",
  "sampleQuote.live": "Live",
  "sampleQuote.loading": "Loading",
  "sampleQuote.slicingSample": "slicing the sample…",
  "sampleQuote.footerSlicingStale":
    "Slicing the sample in your browser with these settings — the numbers above are the previous slice and update the moment it finishes.",
  "sampleQuote.footerSlicing": "Slicing the sample in your browser with these settings…",
  "sampleQuote.footerSliced":
    "Sliced in your browser with the OrcaSlicer engine and exactly these settings. Same model, same scale, same engine as the quote tool, so these grams and this print time are what a customer sees.",
  "sampleQuote.footerEstimate":
    "This is the labelled geometry estimate, because {reason}. A customer whose browser slices gets the real sliced numbers.",
  "sampleQuote.noNumbers": "the slicer did not produce numbers",
  "sampleQuote.loaded": "Live values loaded{time} · cached for {minutes} min",
  "email.subject": "Quote request: {model} — {material}, {scale} %",
  "email.greeting": "Hi notydesign,",
  "email.intro": "I'd like a quote for this model.",
  "email.model": "Model: {model}",
  "email.material": "Material: {material} ({price} kr/kg)",
  "email.scale": "Scale: {scale} %",
  "email.size": "Size: {width} × {depth} × {height} mm",
  "email.filament": "Filament: {grams} ({metres} m)",
  "email.printTime": "Print time: {duration}",
  "email.price": "Price shown on the site: {price}",
  "email.breakdown": "  material {material} + machine time {machine} ({rate} kr/h)",
  "email.filamentColour": "  {colour}: {grams} ({metres} m) — {price}",
  "email.purge": "  of which prime tower / purge: {grams}",
  "email.splitEstimated": "  (colour split estimated from coloured surface area)",
  "email.method": "How the numbers were made: {method}",
  "email.attach": "Please attach the model file ({model}) to this email.",
  "email.message": "My message:",
  "email.noMessage": "(no message)",
  "email.name": "Name: {name}",
  "email.email": "Email: {email}",
  "clipboard.to": "To: {email}",
  "clipboard.cc": "Cc: {email}",
  "clipboard.subject": "Subject: {subject}",
} as const;

export type MessageKey = keyof typeof en;

const sv: Record<MessageKey, string> = {
  "meta.title": "Noty Print Lab — direktpris på 3D-utskrift",
  "meta.description":
    "Ladda upp en STL, OBJ eller 3MF och få ett direktpris på 3D-utskrift: filament, utskriftstid och pris i kronor.",
  "header.tagline": "Pris på 3D-utskrift",
  "header.instant": "Direktpris · inget konto behövs",
  "header.settings": "Inställningar",
  "header.settingsTagline": "Inställningar",
  "lang.switchTo": "Byt språk",
  "notFound": "Sidan hittades inte",
  "drop.title": "Släpp din modell här",
  "drop.reading": "Läser in modellen…",
  "drop.hint": "STL, OBJ eller 3MF · max 100 MB",
  "drop.choose": "Välj en fil",
  "model.upload": "Ladda upp en modell",
  "model.uploadAnother": "Ladda upp en annan",
  "model.samples": "Exempel",
  "model.tooLarge": "större än byggvolymen {x} × {y} × {z} mm",
  "handoff.received": "Modell mottagen från brepia_viewer: {model}",
  "handoff.receivedNoName": "Modell mottagen från brepia_viewer",
  "handoff.dismiss": "Stäng",
  "sample.cube": "Kalibreringskub",
  "sample.cylinder": "Cylinder",
  "sample.torus": "Torus",
  "error.fileType": "Den filtypen stöds inte — ladda upp en STL, OBJ eller 3MF.",
  "error.fileTooLarge": "Filen är större än 100 MB.",
  "error.readFile": "Kunde inte läsa filen.",
  "meshError.noTriangles": "Filen innehåller inga trianglar.",
  "meshError.noCoordinates": "Modellen har inga giltiga koordinater.",
  "meshError.stlNoTriangles": "Kunde inte läsa några trianglar ur den STL-filen.",
  "meshError.stlDamaged": "STL-filen verkar tom eller skadad.",
  "meshError.objNoFaces": "Kunde inte läsa några ytor ur den OBJ-filen.",
  "meshError.threeMfNeedsBrowser": "3MF behöver en webbläsare för att läsas.",
  "meshError.threeMfNoModel": "Den 3MF-filen innehåller ingen modell.",
  "meshError.threeMfUnreadable": "Modellfilen i 3MF-filen kunde inte läsas.",
  "meshError.threeMfNoGeometry": "Modellen i 3MF-filen har ingen utskrivbar geometri.",
  "meshError.unsupported": "Ladda upp en STL-, OBJ- eller 3MF-fil.",
  "quote.title": "Direktpris",
  "badge.slicing": "Slicar…",
  "badge.sliced": "Slicad",
  "badge.estimate": "Uppskattning",
  "badge.preSliced": "Förberäknad",
  "badge.noQuote": "Inget pris än",
  "badge.noModel": "Ingen modell än",
  "progress.preparing": "Förbereder modellen…",
  "progress.slicing": "Slicar med OrcaSlicer…",
  "progress.pricing": "Räknar pris…",
  "progress.percent": "{percent} %",
  "progress.elapsed": "{seconds} s",
  "progress.slowHint":
    "Stora eller flerfärgade modeller kan ta upp till en minut eller två — det här sker i din webbläsare, och priset dyker upp här så fort det är klart.",
  "progress.ariaLabel": "Slicningens förlopp",
  "material.title": "Material",
  "prices.loading": "Laddar priser…",
  "scale.title": "Skala",
  "scale.ariaSlider": "Modellens skala i procent",
  "scale.ariaField": "Modellens skala i procent",
  "scale.noModel": "ingen modell än",
  "filament.title": "Filament",
  "filament.metres": "{metres} m filament",
  "printTime.title": "Utskriftstid",
  "line.material": "Material",
  "filament.otherColours": "Övriga färger",
  "filament.purgeNote": "varav {grams} prime tower / purge vid färgbyten",
  "filament.splitEstimated": "Färgfördelningen är uppskattad från färgad yta",
  "line.machineTime": "Maskintid",
  "line.total": "Totalt",
  "method.sliced": "Slicad med {slicer}",
  "method.estimate": "Geometriuppskattning",
  "method.preSliced": "Förberäknat från en förslicad profil",
  "method.estimateReason": "Geometriuppskattning — {reason}",
  "failure.tooLarge": "modellen ryms inte i byggvolymen i den här orienteringen",
  "failure.timeout": "slicern tog för lång tid",
  "failure.slicerError": "slicern rapporterade ett fel",
  "failure.slicerErrorDetail": "slicern rapporterade ett fel ({detail})",
  "failure.noPreset": "ingen slicerprofil matchar materialet",
  "failure.emptyResult": "slicern gav varken filament eller tid för modellen",
  "failure.unavailable": "slicern kunde inte starta i den här webbläsaren",
  "failure.superseded": "ett nyare pris ersatte det här",
  "footer.slicing":
    "Slicar i din webbläsare — priset uppdateras när det är klart, och formuläret låses upp då.",
  "footer.sliced":
    "Slicad i din webbläsare med OrcaSlicer och sajtens utskriftsinställningar — gram och utskriftstid kommer från själva slicen. Modellen lämnade aldrig sidan. Slutpriset bekräftas när beställningen läggs.",
  "footer.estimate":
    "Uppskattat från modellens geometri, storlek och materialet du valt, eftersom {reason}. Slutpriset bekräftas efter slicning.",
  "footer.preSliced":
    "Förberäknat: modellen slicades i förväg med standardinställningarna, så priset visas direkt. Ändrar du material eller skala slicas den här i stället. Slutpriset bekräftas när beställningen läggs.",
  "footer.empty":
    "Ladda upp en modell eller välj ett exempel för att få ett direktpris. Slicningen sker i din webbläsare — modellen lämnar aldrig sidan.",
  "form.title": "Beställ utskriften",
  "form.intro":
    "Det här öppnar ditt eget mejlprogram med priset ifyllt. Bifoga modellfilen där och tryck på skicka — förfrågan når oss först när du skickar den.",
  "form.introUpdating":
    "Priset uppdateras — formuläret låses upp när slicningen är klar, så en förfrågan aldrig kan innehålla gamla siffror.",
  "form.name": "Ditt namn",
  "form.email": "Din mejladress",
  "form.message": "Något vi bör veta? Färg, antal, deadline…",
  "form.errorMissing": "Fyll i namn och mejladress så att ägaren kan svara.",
  "form.errorEmail": "Mejladressen ser inte rätt ut.",
  "form.submit": "Öppna mejl med priset",
  "form.updating": "Uppdaterar priset…",
  "form.fallbackTitle": "Om mejlprogrammet inte öppnades",
  "form.fallbackBody":
    "Kopiera förfrågan och skicka den till {email} (cc {cc}) från valfritt mejlprogram, med {model} bifogad. Inget har skickats än.",
  "form.copy": "Kopiera förfrågan",
  "form.copied": "Kopierat — klistra in i ett mejl och skicka det.",
  "form.copyFailed": "Kunde inte kopiera automatiskt — markera texten nedan och kopiera den.",
  "settings.reset": "Återställ till livevärden",
  "settings.openTool": "Öppna prisverktyget",
  "settings.intro":
    "Utskriftsinställningarna modellen slicas med — infill, väggar, lagerhöjd, support, hastigheter och byggvolym. Ändra siffrorna så uppdateras exempelpriset till höger direkt. Inget sparas här: material, priser och inställningar går live först när {file} ändras för hand i repot.",
  "settings.loadingLive": "Laddar livevärden…",
  "settings.printing": "Utskrift",
  "settings.printingHint":
    "Värdena skrivs över slicerprofilen, så utskriftstiden i priset är den tid inställningarna faktiskt tar.",
  "settings.supports": "Support",
  "field.infill": "Infill",
  "field.walls": "Väggar",
  "field.layerHeight": "Lagerhöjd",
  "field.extrusionWidth": "Extrusionsbredd",
  "field.printSpeed": "Utskriftshastighet",
  "field.firstLayerSpeed": "Första lagrets hastighet",
  "field.travelSpeed": "Förflyttningshastighet",
  "field.supportOverhang": "Supportöverhäng",
  "field.buildVolumeX": "Byggvolym X",
  "field.buildVolumeY": "Byggvolym Y",
  "field.buildVolumeZ": "Byggvolym Z",
  "sampleQuote.title": "Exempelpris live",
  "sampleQuote.slicing": "Slicar…",
  "sampleQuote.edited": "Ändrat",
  "sampleQuote.live": "Live",
  "sampleQuote.loading": "Laddar",
  "sampleQuote.slicingSample": "slicar exemplet…",
  "sampleQuote.footerSlicingStale":
    "Slicar exemplet i din webbläsare med de här inställningarna — siffrorna ovan är förra slicen och uppdateras så fort den nya är klar.",
  "sampleQuote.footerSlicing": "Slicar exemplet i din webbläsare med de här inställningarna…",
  "sampleQuote.footerSliced":
    "Slicad i din webbläsare med OrcaSlicer och exakt de här inställningarna. Samma modell, skala och motor som prisverktyget, så gram och utskriftstid är det en kund ser.",
  "sampleQuote.footerEstimate":
    "Det här är den märkta geometriuppskattningen, eftersom {reason}. En kund vars webbläsare slicar får de riktiga siffrorna.",
  "sampleQuote.noNumbers": "slicern gav inga siffror",
  "sampleQuote.loaded": "Livevärden laddade{time} · cachas i {minutes} min",
  "email.subject": "Prisförfrågan: {model} — {material}, {scale} %",
  "email.greeting": "Hej notydesign,",
  "email.intro": "Jag vill ha ett pris på den här modellen.",
  "email.model": "Modell: {model}",
  "email.material": "Material: {material} ({price} kr/kg)",
  "email.scale": "Skala: {scale} %",
  "email.size": "Storlek: {width} × {depth} × {height} mm",
  "email.filament": "Filament: {grams} ({metres} m)",
  "email.printTime": "Utskriftstid: {duration}",
  "email.price": "Pris som visades på sajten: {price}",
  "email.breakdown": "  material {material} + maskintid {machine} ({rate} kr/h)",
  "email.filamentColour": "  {colour}: {grams} ({metres} m) — {price}",
  "email.purge": "  varav prime tower / purge: {grams}",
  "email.splitEstimated": "  (färgfördelningen är uppskattad från färgad yta)",
  "email.method": "Så togs siffrorna fram: {method}",
  "email.attach": "Bifoga modellfilen ({model}) i mejlet.",
  "email.message": "Mitt meddelande:",
  "email.noMessage": "(inget meddelande)",
  "email.name": "Namn: {name}",
  "email.email": "Mejladress: {email}",
  "clipboard.to": "Till: {email}",
  "clipboard.cc": "Kopia: {email}",
  "clipboard.subject": "Ämne: {subject}",
};

export const messages: Record<Lang, Record<MessageKey, string>> = { en, sv };

export function t(lang: Lang, key: MessageKey, params?: Record<string, string | number>): string {
  let text = messages[lang][key];
  for (const [name, value] of Object.entries(params ?? {})) {
    text = text.replaceAll(`{${name}}`, String(value));
  }
  return text;
}

/** Localised reason a slice did not happen; reason is a code, optionally `code:detail`. */
export function failureText(lang: Lang, reason: string | null | undefined): string {
  if (!reason) return t(lang, "sampleQuote.noNumbers");
  const [code, ...rest] = reason.split(":");
  const detail = rest.join(":");
  switch (code) {
    case "too-large":
      return t(lang, "failure.tooLarge");
    case "timeout":
      return t(lang, "failure.timeout");
    case "slicer-error":
      return detail ? t(lang, "failure.slicerErrorDetail", { detail }) : t(lang, "failure.slicerError");
    case "no-preset":
      return t(lang, "failure.noPreset");
    case "empty-result":
      return t(lang, "failure.emptyResult");
    case "unavailable":
      return t(lang, "failure.unavailable");
    case "superseded":
      return t(lang, "failure.superseded");
    default:
      return reason;
  }
}

/** Localised "how the numbers were made" label for a quote. */
export function methodText(
  lang: Lang,
  quote: { method: "slicer" | "estimate" | "pre-sliced"; slicerName?: string | null; estimateReason?: string | null },
): string {
  if (quote.method === "pre-sliced") return t(lang, "method.preSliced");
  if (quote.method === "slicer") return t(lang, "method.sliced", { slicer: quote.slicerName ?? "OrcaSlicer" });
  return quote.estimateReason
    ? t(lang, "method.estimateReason", { reason: failureText(lang, quote.estimateReason) })
    : t(lang, "method.estimate");
}

/* ------------------------------------------------------------ number format */

const locale = (lang: Lang) => (lang === "sv" ? "sv-SE" : "en-GB");

/** Decimal number in the language's format (comma for Swedish, point for English). */
export function dec(lang: Lang, value: number, digits = 1): string {
  return new Intl.NumberFormat(locale(lang), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

export function kr(lang: Lang, value: number): string {
  return `${dec(lang, value, 2)} kr`;
}

/** A rate like 15 or 12,5 — no trailing zeros. */
export function rateText(lang: Lang, value: number): string {
  return new Intl.NumberFormat(locale(lang), {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);
}

export function gramsText(lang: Lang, value: number): string {
  return `${dec(lang, value)} g`;
}

export function durationText(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

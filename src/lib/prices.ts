/**
 * Loading `prices.json` in the browser.
 *
 * One URL (PRICES_JSON_URL), cached in localStorage for 30 minutes, falling back
 * to the shipped defaults when the file is missing or unreadable — so the quote
 * tool always comes up with numbers, even offline.
 */
import {
  PRICES_CACHE_MINUTES,
  PRICES_JSON_URL,
  defaultSettings,
  normaliseSettings,
  type Settings,
} from "./pricing.config";

// v2: the material list and prices changed (TPU removed, 120 kr/kg,
// 2026-12-28) — a v1 cache must not keep serving the old list for 30 minutes.
const STORAGE_KEY = "noty.printlab.prices.v2";
const CACHE_MS = PRICES_CACHE_MINUTES * 60 * 1000;

type Cached = { at: number; settings: Settings };

function read(): Cached | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Cached;
    if (typeof parsed?.at !== "number" || typeof parsed.settings !== "object") return null;
    return { at: parsed.at, settings: normaliseSettings(parsed.settings) };
  } catch {
    return null;
  }
}

function write(settings: Settings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ at: Date.now(), settings }));
  } catch {
    // A full or blocked storage just means the next load refetches.
  }
}

/** The cached copy, if it is younger than the cache window. */
export function cachedPrices(): Settings | null {
  const cached = read();
  if (!cached) return null;
  return Date.now() - cached.at < CACHE_MS ? cached.settings : null;
}

/** When the copy in hand was fetched (ms since epoch), for the page to show. */
export function pricesFetchedAt(): number | null {
  return read()?.at ?? null;
}

/** Force the next load to refetch, ignoring the 30-minute window. */
export function invalidatePrices() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // nothing to do
  }
}

/**
 * The live settings: the cached copy while it is fresh, otherwise the file at
 * PRICES_JSON_URL, otherwise the shipped defaults.
 */
export async function loadPrices(): Promise<Settings> {
  const fresh = cachedPrices();
  if (fresh) return fresh;

  try {
    const response = await fetch(PRICES_JSON_URL, { headers: { accept: "application/json" } });
    if (!response.ok) throw new Error(`prices.json: ${String(response.status)}`);
    const settings = normaliseSettings(await response.json());
    write(settings);
    return settings;
  } catch {
    return normaliseSettings(defaultSettings);
  }
}

export type { Settings };

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { LANG_STORAGE_KEY, resolveLang, t, type Lang, type MessageKey } from "~/lib/i18n";

type Language = {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (key: MessageKey, params?: Record<string, string | number>) => string;
};

const LanguageContext = createContext<Language>({
  lang: "en",
  setLang: () => {},
  t: (key, params) => t("en", key, params),
});

export function useLanguage(): Language {
  return useContext(LanguageContext);
}

/**
 * Active language: saved choice wins, otherwise Swedish browsers get Swedish
 * and everyone else English. The choice is saved, `<html lang>` follows it
 * (so browser translation and screen readers see the right language), and the
 * document title/meta description switch with it.
 */
export function LanguageProvider({ children }: { children: ReactNode }) {
  // Start in English (what the static shell declares) and resolve on mount,
  // so hydration never disagrees with the served HTML.
  const [lang, setLangState] = useState<Lang>("en");

  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(LANG_STORAGE_KEY);
    } catch {
      // Storage can be unavailable (private mode); fall through to the browser.
    }
    setLangState(resolveLang(stored, navigator.language));
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = t(lang, "meta.title");
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute("content", t(lang, "meta.description"));
  }, [lang]);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {
      // The switch still applies for this visit.
    }
  }, []);

  const translate = useCallback(
    (key: MessageKey, params?: Record<string, string | number>) => t(lang, key, params),
    [lang],
  );

  return (
    <LanguageContext.Provider value={{ lang, setLang, t: translate }}>{children}</LanguageContext.Provider>
  );
}

/** SV/EN toggle for the page headers. */
export function LanguageSwitcher() {
  const { lang, setLang, t: translate } = useLanguage();
  return (
    <div
      className="flex overflow-hidden rounded-full border border-white/15 text-xs"
      role="group"
      aria-label={translate("lang.switchTo")}
    >
      {(["sv", "en"] as const).map((option) => (
        <button
          key={option}
          type="button"
          onClick={() => setLang(option)}
          aria-pressed={lang === option}
          className={`px-2.5 py-1.5 font-medium uppercase transition ${
            lang === option ? "bg-white text-zinc-900" : "text-zinc-300 hover:bg-white/10"
          }`}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

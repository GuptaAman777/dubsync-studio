import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { en, type I18nKey, type TranslationDict } from "./en";

export type UiLang =
  | "en"
  | "hi"
  | "hinglish"
  | "as"
  | "bn"
  | "brx"
  | "doi"
  | "gu"
  | "kn"
  | "ks"
  | "kok"
  | "mai"
  | "ml"
  | "mni"
  | "mr"
  | "ne"
  | "or"
  | "pa"
  | "sa"
  | "sat"
  | "sd"
  | "ta"
  | "te"
  | "ur";

export interface UiLanguageOption {
  code: UiLang;
  short: string;
  label: string;
  nativeLabel: string;
  hint: string;
  htmlLang: string;
  dir?: "ltr" | "rtl";
}

export const UI_LANGUAGES: UiLanguageOption[] = [
  { code: "en", short: "EN", label: "English", nativeLabel: "English", hint: "Natural Indian English", htmlLang: "en-IN" },
  { code: "hi", short: "HI", label: "Hindi", nativeLabel: "हिन्दी (आसान)", hint: "रोज़मर्रा वाली आसान हिन्दी", htmlLang: "hi-IN" },
  { code: "hinglish", short: "HG", label: "Hinglish", nativeLabel: "Hinglish", hint: "Everyday Roman Hinglish", htmlLang: "en-IN" },
  { code: "as", short: "AS", label: "Assamese", nativeLabel: "অসমীয়া", hint: "Assamese (natural)", htmlLang: "as-IN" },
  { code: "bn", short: "BN", label: "Bengali", nativeLabel: "বাংলা", hint: "Bengali (natural)", htmlLang: "bn-IN" },
  { code: "brx", short: "BRX", label: "Bodo", nativeLabel: "बर'", hint: "Bodo (natural)", htmlLang: "brx-IN" },
  { code: "doi", short: "DOI", label: "Dogri", nativeLabel: "डोगरी", hint: "Dogri (natural)", htmlLang: "doi-IN" },
  { code: "gu", short: "GU", label: "Gujarati", nativeLabel: "ગુજરાતી", hint: "Gujarati (natural)", htmlLang: "gu-IN" },
  { code: "kn", short: "KN", label: "Kannada", nativeLabel: "ಕನ್ನಡ", hint: "Kannada (natural)", htmlLang: "kn-IN" },
  { code: "ks", short: "KS", label: "Kashmiri", nativeLabel: "کٲشُر", hint: "Kashmiri (RTL, natural)", htmlLang: "ks-IN", dir: "rtl" },
  { code: "kok", short: "KOK", label: "Konkani", nativeLabel: "कोंकणी", hint: "Konkani (natural)", htmlLang: "kok-IN" },
  { code: "mai", short: "MAI", label: "Maithili", nativeLabel: "मैथिली", hint: "Maithili (natural)", htmlLang: "mai-IN" },
  { code: "ml", short: "ML", label: "Malayalam", nativeLabel: "മലയാളം", hint: "Malayalam (natural)", htmlLang: "ml-IN" },
  { code: "mni", short: "MNI", label: "Manipuri", nativeLabel: "ꯃꯩꯇꯩꯂꯣꯟ", hint: "Manipuri / Meitei (natural)", htmlLang: "mni-IN" },
  { code: "mr", short: "MR", label: "Marathi", nativeLabel: "मराठी", hint: "Marathi (natural)", htmlLang: "mr-IN" },
  { code: "ne", short: "NE", label: "Nepali", nativeLabel: "नेपाली", hint: "Nepali (natural)", htmlLang: "ne-IN" },
  { code: "or", short: "OR", label: "Odia", nativeLabel: "ଓଡ଼ିଆ", hint: "Odia (natural)", htmlLang: "or-IN" },
  { code: "pa", short: "PA", label: "Punjabi", nativeLabel: "ਪੰਜਾਬੀ", hint: "Punjabi (natural)", htmlLang: "pa-IN" },
  { code: "sa", short: "SA", label: "Sanskrit", nativeLabel: "संस्कृतम्", hint: "Sanskrit (simple)", htmlLang: "sa-IN" },
  { code: "sat", short: "SAT", label: "Santali", nativeLabel: "ᱥᱟᱱᱛᱟᱲᱤ", hint: "Santali / Ol Chiki", htmlLang: "sat-IN" },
  { code: "sd", short: "SD", label: "Sindhi", nativeLabel: "سنڌي", hint: "Sindhi (RTL, natural)", htmlLang: "sd-IN", dir: "rtl" },
  { code: "ta", short: "TA", label: "Tamil", nativeLabel: "தமிழ்", hint: "Tamil (natural)", htmlLang: "ta-IN" },
  { code: "te", short: "TE", label: "Telugu", nativeLabel: "తెలుగు", hint: "Telugu (natural)", htmlLang: "te-IN" },
  { code: "ur", short: "UR", label: "Urdu", nativeLabel: "اردو", hint: "Urdu (RTL, natural)", htmlLang: "ur-IN", dir: "rtl" },
];

// Lazy-load non-English locale files so initial JS stays fast & small
const LOADERS: Record<Exclude<UiLang, "en">, () => Promise<Partial<TranslationDict>>> = {
  hi: () => import("./hi").then((m) => m.hi),
  hinglish: () => import("./hinglish").then((m) => m.hinglish),
  as: () => import("./as").then((m) => m.as),
  bn: () => import("./bn").then((m) => m.bn),
  brx: () => import("./brx").then((m) => m.brx),
  doi: () => import("./doi").then((m) => m.doi),
  gu: () => import("./gu").then((m) => m.gu),
  kn: () => import("./kn").then((m) => m.kn),
  ks: () => import("./ks").then((m) => m.ks),
  kok: () => import("./kok").then((m) => m.kok),
  mai: () => import("./mai").then((m) => m.mai),
  ml: () => import("./ml").then((m) => m.ml),
  mni: () => import("./mni").then((m) => m.mni),
  mr: () => import("./mr").then((m) => m.mr),
  ne: () => import("./ne").then((m) => m.ne),
  or: () => import("./or").then((m) => m.or),
  pa: () => import("./pa").then((m) => m.pa),
  sa: () => import("./sa").then((m) => m.sa),
  sat: () => import("./sat").then((m) => m.sat),
  sd: () => import("./sd").then((m) => m.sd),
  ta: () => import("./ta").then((m) => m.ta),
  te: () => import("./te").then((m) => m.te),
  ur: () => import("./ur").then((m) => m.ur),
};

const LOADED_DICTS: Partial<Record<UiLang, Partial<TranslationDict>>> = { en };
const VALID_CODES = new Set<string>(UI_LANGUAGES.map((l) => l.code));
const STORAGE_KEY = "dubsync_ui_lang_v1";

function readInitialLang(): UiLang {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved && VALID_CODES.has(saved)) return saved as UiLang;
  } catch {
    // ignore storage errors
  }
  return "en";
}

interface I18nContextValue {
  lang: UiLang;
  setLang: (next: UiLang) => void;
  t: (key: I18nKey, params?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: "en",
  setLang: () => {},
  t: (key, params) => interpolate(en[key] ?? key, params),
});

function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    params[name] !== undefined ? String(params[name]) : match
  );
}

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<UiLang>(readInitialLang);
  const [activeDict, setActiveDict] = useState<Partial<TranslationDict>>(
    () => LOADED_DICTS[readInitialLang()] ?? en
  );

  const setLang = useCallback((next: UiLang) => {
    setLangState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const meta = UI_LANGUAGES.find((l) => l.code === lang);
    document.documentElement.lang = meta?.htmlLang ?? "en-IN";
    document.documentElement.dir = meta?.dir ?? "ltr";

    if (lang === "en") {
      setActiveDict(en);
      return;
    }
    const cached = LOADED_DICTS[lang];
    if (cached) {
      setActiveDict(cached);
      return;
    }
    void LOADERS[lang]()
      .then((dict) => {
        LOADED_DICTS[lang] = dict;
        if (!cancelled) setActiveDict(dict);
      })
      .catch(() => {
        if (!cancelled) setActiveDict(en);
      });
    return () => {
      cancelled = true;
    };
  }, [lang]);

  const t = useCallback(
    (key: I18nKey, params?: Record<string, string | number>) => {
      const raw = activeDict[key] ?? en[key] ?? key;
      return interpolate(raw, params);
    },
    [activeDict]
  );

  const value = useMemo(() => ({ lang, setLang, t }), [lang, setLang, t]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}

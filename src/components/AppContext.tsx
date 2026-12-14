"use client";

import React, { createContext, useContext, useEffect, useState } from "react";
import { LanguageCode, TRANSLATIONS, TranslationBundle } from "@/lib/i18n";

export type ThemeMode = "light" | "dark";

interface AppContextValue {
  lang: LanguageCode;
  setLang: (lang: LanguageCode) => void;
  theme: ThemeMode;
  toggleTheme: () => void;
  t: TranslationBundle;
  takeOverContext: string | null;
  openTakeOver: (contextLabel: string) => void;
  closeTakeOver: () => void;
  walkthroughOpen: boolean;
  openWalkthrough: () => void;
  closeWalkthrough: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<LanguageCode>("en");
  const [theme, setThemeState] = useState<ThemeMode>("light");
  const [takeOverContext, setTakeOverContext] = useState<string | null>(null);
  const [walkthroughOpen, setWalkthroughOpen] = useState(false);

  useEffect(() => {
    const savedTheme = window.localStorage.getItem("vetodesk_theme") as ThemeMode | null;
    const savedLang = window.localStorage.getItem("vetodesk_lang") as LanguageCode | null;
    if (savedTheme === "dark" || savedTheme === "light") {
      setThemeState(savedTheme);
      document.documentElement.setAttribute("data-theme", savedTheme);
    } else {
      document.documentElement.setAttribute("data-theme", "light");
    }
    if (savedLang === "en" || savedLang === "id" || savedLang === "ja") {
      setLangState(savedLang);
      document.documentElement.setAttribute("lang", savedLang);
    } else {
      document.documentElement.setAttribute("lang", "en");
    }
  }, []);

  const setLang = (next: LanguageCode) => {
    setLangState(next);
    window.localStorage.setItem("vetodesk_lang", next);
    document.documentElement.setAttribute("lang", next);
  };

  const toggleTheme = () => {
    const next: ThemeMode = theme === "light" ? "dark" : "light";
    setThemeState(next);
    window.localStorage.setItem("vetodesk_theme", next);
    document.documentElement.setAttribute("data-theme", next);
  };

  const value: AppContextValue = {
    lang,
    setLang,
    theme,
    toggleTheme,
    t: TRANSLATIONS[lang],
    takeOverContext,
    openTakeOver: (ctx) => setTakeOverContext(ctx),
    closeTakeOver: () => setTakeOverContext(null),
    walkthroughOpen,
    openWalkthrough: () => setWalkthroughOpen(true),
    closeWalkthrough: () => setWalkthroughOpen(false),
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useAppContext(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error("useAppContext must be used inside AppProvider");
  }
  return ctx;
}

"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api-client";
import { LanguageCode, TRANSLATIONS, TranslationBundle } from "@/lib/i18n";

export type ThemeMode = "light" | "dark";

export interface OperatorUser {
  id: string;
  username: string;
  displayName: string;
  role: string;
  lastLoginAt: string | null;
}

export interface NeonHealthState {
  neonConnected: boolean;
  dbName: string | null;
  latencyMs: number | null;
  tables: {
    users: number;
    exchangeBindings: number;
    botDeployments: number;
    auditEvents: number;
  } | null;
}

const SESSION_STORAGE_KEY = "vetodesk_session_token";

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
  user: OperatorUser | null;
  token: string | null;
  authLoading: boolean;
  loginModalOpen: boolean;
  openLoginModal: () => void;
  closeLoginModal: () => void;
  neonHealth: NeonHealthState;
  refreshNeonHealth: () => Promise<void>;
  login: (username: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  logout: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = useState<LanguageCode>("en");
  const [theme, setThemeState] = useState<ThemeMode>("dark");
  const [takeOverContext, setTakeOverContext] = useState<string | null>(null);
  const [walkthroughOpen, setWalkthroughOpen] = useState(false);

  const [user, setUser] = useState<OperatorUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [loginModalOpen, setLoginModalOpen] = useState(false);
  const [neonHealth, setNeonHealth] = useState<NeonHealthState>({
    neonConnected: false,
    dbName: null,
    latencyMs: null,
    tables: null,
  });

  const refreshNeonHealth = useCallback(async () => {
    try {
      const res = await apiFetch<{
        neonConnected?: boolean;
        dbName?: string;
        latencyMs?: number;
        tables?: NeonHealthState["tables"];
      }>("/api/db/health");
      if (res.ok && res.data?.neonConnected) {
        setNeonHealth({
          neonConnected: true,
          dbName: res.data.dbName ?? "neondb",
          latencyMs: res.data.latencyMs ?? null,
          tables: res.data.tables ?? null,
        });
      } else {
        setNeonHealth((prev) => ({ ...prev, neonConnected: false }));
      }
    } catch {
      setNeonHealth((prev) => ({ ...prev, neonConnected: false }));
    }
  }, []);

  useEffect(() => {
    const savedTheme = window.localStorage.getItem("vetodesk_theme") as ThemeMode | null;
    const savedLang = window.localStorage.getItem("vetodesk_lang") as LanguageCode | null;
    if (savedTheme === "dark" || savedTheme === "light") {
      setThemeState(savedTheme);
      document.documentElement.setAttribute("data-theme", savedTheme);
    } else {
      document.documentElement.setAttribute("data-theme", "dark");
    }
    if (savedLang === "en" || savedLang === "id" || savedLang === "ja") {
      setLangState(savedLang);
      document.documentElement.setAttribute("lang", savedLang);
    } else {
      document.documentElement.setAttribute("lang", "en");
    }

    refreshNeonHealth();

    const savedToken = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (!savedToken) {
      setAuthLoading(false);
      return;
    }

    (async () => {
      try {
        const res = await apiFetch<{ authenticated?: boolean; user?: OperatorUser }>(
          "/api/auth/me",
          { method: "GET" },
          savedToken
        );
        if (res.ok && res.data?.authenticated && res.data.user) {
          setToken(savedToken);
          setUser(res.data.user);
        } else {
          window.localStorage.removeItem(SESSION_STORAGE_KEY);
          setToken(null);
          setUser(null);
        }
      } catch {
        setToken(null);
        setUser(null);
      } finally {
        setAuthLoading(false);
      }
    })();
  }, [refreshNeonHealth]);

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

  const login = useCallback(
    async (username: string, password: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await apiFetch<{
          token?: string;
          user?: OperatorUser;
          error?: string;
        }>("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({ username, password }),
        });
        if (!res.ok || !res.data?.token || !res.data?.user) {
          return {
            ok: false,
            error: res.data?.error || "Authentication failed. Check username and password.",
          };
        }
        window.localStorage.setItem(SESSION_STORAGE_KEY, res.data.token);
        setToken(res.data.token);
        setUser(res.data.user);
        setLoginModalOpen(false);
        refreshNeonHealth();
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : "Network error during sign-in.",
        };
      }
    },
    [refreshNeonHealth]
  );

  const logout = useCallback(async () => {
    const currentToken = token;
    window.localStorage.removeItem(SESSION_STORAGE_KEY);
    setToken(null);
    setUser(null);
    if (currentToken) {
      try {
        await apiFetch("/api/auth/logout", { method: "POST" }, currentToken);
      } catch {
        // local session cleared even if network logout fails
      }
    }
  }, [token]);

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
    user,
    token,
    authLoading,
    loginModalOpen,
    openLoginModal: () => setLoginModalOpen(true),
    closeLoginModal: () => setLoginModalOpen(false),
    neonHealth,
    refreshNeonHealth,
    login,
    logout,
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

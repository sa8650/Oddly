import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSiteSettings } from "./settings";

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

const STORAGE_KEY = "oddly-theme";

function storedPreference(): ThemePreference | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return v === "light" || v === "dark" || v === "system" ? v : null;
  } catch {
    return null;
  }
}

function systemTheme(): ResolvedTheme {
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

function resolve(pref: ThemePreference): ResolvedTheme {
  return pref === "system" ? systemTheme() : pref;
}

function hexToRgbTriplet(hex: string): string | null {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

interface ThemeState {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference: (p: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeState>({ preference: "system", resolved: "dark", setPreference: () => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const { settings } = useSiteSettings();
  const [preference, setPreferenceState] = useState<ThemePreference>(() => storedPreference() ?? "system");
  const [resolved, setResolved] = useState<ResolvedTheme>(() => resolve(storedPreference() ?? "system"));
  const userChosen = useRef(storedPreference() !== null);

  const apply = useCallback((pref: ThemePreference) => {
    const r = resolve(pref);
    document.documentElement.dataset.theme = r;
    setResolved(r);
  }, []);

  // Initial paint (the inline script in index.html already set data-theme).
  useEffect(() => {
    apply(preference);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Follow the operating system while preference is "system".
  useEffect(() => {
    if (preference !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const onChange = () => apply("system");
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, [preference, apply]);

  // Administrator default theme applies only until the user makes their own choice.
  useEffect(() => {
    const def = settings?.defaultTheme;
    if (!def || userChosen.current) return;
    if (def === "light" || def === "dark" || def === "system") {
      setPreferenceState(def);
      apply(def);
    }
  }, [settings?.defaultTheme, apply]);

  // Administrator brand accent color.
  useEffect(() => {
    const hex = settings?.brandAccentColor;
    if (!hex) return;
    const rgb = hexToRgbTriplet(hex);
    if (rgb) document.documentElement.style.setProperty("--color-accent", rgb);
  }, [settings?.brandAccentColor]);

  const setPreference = useCallback(
    (p: ThemePreference) => {
      userChosen.current = true;
      setPreferenceState(p);
      try {
        localStorage.setItem(STORAGE_KEY, p);
      } catch {
        /* private mode: keep in-memory only */
      }
      apply(p);
    },
    [apply]
  );

  const value = useMemo(() => ({ preference, resolved, setPreference }), [preference, resolved, setPreference]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

export type Theme = "dark" | "light";

const THEME_STORAGE_KEY = "dubsync_theme_v1";

interface ThemeContextValue {
  theme: Theme;
  setTheme: (next: Theme, origin?: HTMLElement | { clientX: number; clientY: number } | null) => void;
  toggleTheme: (origin?: HTMLElement | { clientX: number; clientY: number } | null) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function readInitialTheme(): Theme {
  if (typeof document !== "undefined") {
    const attr = document.documentElement.dataset.theme;
    if (attr === "light" || attr === "dark") return attr;
  }
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // ignore storage errors
  }
  return "dark";
}

function resolveOriginPoint(
  origin?: HTMLElement | { clientX: number; clientY: number } | null
): { x: number; y: number } {
  if (origin && "getBoundingClientRect" in origin) {
    const rect = origin.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }
  if (origin && typeof origin.clientX === "number" && typeof origin.clientY === "number") {
    if (origin.clientX > 0 || origin.clientY > 0) {
      return { x: origin.clientX, y: origin.clientY };
    }
  }
  return { x: window.innerWidth - 52, y: 28 };
}

function applyThemeDom(next: Theme): void {
  const root = document.documentElement;
  root.dataset.theme = next;
  root.style.colorScheme = next;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    // ignore storage errors
  }
}

type ViewTransitionLike = {
  ready: Promise<void>;
  finished: Promise<void>;
};

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(readInitialTheme);
  const fallbackTimerRef = useRef<number | null>(null);
  const transitionActiveRef = useRef(false);

  useEffect(() => {
    applyThemeDom(theme);
    return () => {
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
      }
    };
  }, [theme]);

  const setTheme = useCallback(
    (next: Theme, origin?: HTMLElement | { clientX: number; clientY: number } | null) => {
      if (next === theme) return;

      const prefersReduced =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

      const doc = document as Document & {
        startViewTransition?: (cb: () => void) => ViewTransitionLike;
      };

      if (prefersReduced || typeof doc.startViewTransition !== "function" || transitionActiveRef.current) {
        if (!prefersReduced) {
          const root = document.documentElement;
          root.classList.add("theme-switching");
          if (fallbackTimerRef.current !== null) window.clearTimeout(fallbackTimerRef.current);
          fallbackTimerRef.current = window.setTimeout(() => {
            root.classList.remove("theme-switching");
            fallbackTimerRef.current = null;
          }, 420);
        }
        applyThemeDom(next);
        setThemeState(next);
        return;
      }

      const { x, y } = resolveOriginPoint(origin);
      const endRadius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y)
      );

      transitionActiveRef.current = true;
      document.documentElement.dataset.themeTransition = "ripple";

      try {
        const vt = doc.startViewTransition(() => {
          applyThemeDom(next);
          flushSync(() => {
            setThemeState(next);
          });
        });

        vt.ready
          .then(() => {
            document.documentElement.animate(
              {
                clipPath: [
                  `circle(0px at ${x}px ${y}px)`,
                  `circle(${endRadius}px at ${x}px ${y}px)`,
                ],
              },
              {
                duration: 580,
                easing: "cubic-bezier(0.16, 1, 0.3, 1)",
                pseudoElement: "::view-transition-new(root)",
              }
            );
            document.documentElement.animate(
              {
                opacity: [1, 0.9],
                transform: ["scale(1)", "scale(0.992)"],
              },
              {
                duration: 580,
                easing: "cubic-bezier(0.16, 1, 0.3, 1)",
                pseudoElement: "::view-transition-old(root)",
              }
            );
          })
          .catch(() => {
            // ignore interrupted transition animation
          });

        vt.finished
          .catch(() => {
            // ignore
          })
          .finally(() => {
            delete document.documentElement.dataset.themeTransition;
            transitionActiveRef.current = false;
          });
      } catch {
        delete document.documentElement.dataset.themeTransition;
        transitionActiveRef.current = false;
        applyThemeDom(next);
        setThemeState(next);
      }
    },
    [theme]
  );

  const toggleTheme = useCallback(
    (origin?: HTMLElement | { clientX: number; clientY: number } | null) => {
      setTheme(theme === "dark" ? "light" : "dark", origin);
    },
    [setTheme, theme]
  );

  const value = useMemo<ThemeContextValue>(
    () => ({ theme, setTheme, toggleTheme }),
    [theme, setTheme, toggleTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used inside ThemeProvider");
  }
  return ctx;
}

import { useId } from "react";
import { useTheme } from "../theme";

export function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  const isLight = theme === "light";
  const maskId = `theme-moon-mask-${useId().replace(/:/g, "")}`;

  return (
    <button
      type="button"
      onClick={(e) => toggleTheme(e.currentTarget)}
      aria-label={isLight ? "Switch to dark mode" : "Switch to light mode"}
      aria-pressed={isLight}
      title={isLight ? "Switch to dark mode" : "Switch to light mode"}
      data-theme-state={theme}
      className="theme-toggle-btn studio-btn studio-btn-secondary relative h-9 w-9 shrink-0 overflow-hidden p-0 active:scale-90 sm:h-8 sm:w-8"
    >
      <svg
        viewBox="0 0 24 24"
        width="16"
        height="16"
        fill="none"
        aria-hidden="true"
        className="theme-toggle-svg overflow-visible"
      >
        <mask id={maskId}>
          <rect x="0" y="0" width="24" height="24" fill="white" />
          <circle
            cx="17.5"
            cy="7"
            r="6.2"
            fill="black"
            className="theme-toggle-cutout"
          />
        </mask>

        {/* Sun rays (expand & rotate in light mode, retract in dark mode) */}
        <g
          className="theme-toggle-rays"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
        >
          <line x1="12" y1="2.2" x2="12" y2="4.1" />
          <line x1="12" y1="19.9" x2="12" y2="21.8" />
          <line x1="4.8" y1="4.8" x2="6.2" y2="6.2" />
          <line x1="17.8" y1="17.8" x2="19.2" y2="19.2" />
          <line x1="2.2" y1="12" x2="4.1" y2="12" />
          <line x1="19.9" y1="12" x2="21.8" y2="12" />
          <line x1="4.8" y1="19.2" x2="6.2" y2="17.8" />
          <line x1="17.8" y1="6.2" x2="19.2" y2="4.8" />
        </g>

        {/* Core sun/moon body */}
        <circle
          cx="12"
          cy="12"
          r="5"
          fill="currentColor"
          mask={`url(#${maskId})`}
          className="theme-toggle-core"
        />

        {/* Twinkling stars (visible in dark mode only) */}
        <g className="theme-toggle-stars" fill="currentColor">
          <path d="M18.6 3.5l.45 1.15 1.15.45-1.15.45-.45 1.15-.45-1.15-1.15-.45 1.15-.45z" />
          <circle cx="20.4" cy="9.2" r="0.8" />
        </g>
      </svg>
    </button>
  );
}

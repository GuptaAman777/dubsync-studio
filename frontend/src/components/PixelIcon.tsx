import { useId } from "react";

interface PixelIconProps {
  kind: "wave" | "upload" | "film" | "bolt" | "mic" | "spark" | "bug" | "sliders";
  className?: string;
  animated?: boolean;
}

/** Crisp 12x12 pixel-art SVGs matching Sarvam Year-End Hackathon icon language. */
export function PixelIcon({ kind, className = "h-5 w-5", animated = false }: PixelIconProps) {
  const filmClipId = `step-film-clip-${useId().replace(/:/g, "")}`;
  switch (kind) {
    case "wave":
      if (animated) {
        return (
          <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
            <rect className="logo-scan-bar logo-scan-bar-1" x="3.5" y="9" width="2.2" height="6" rx="1.1" fill="#FBFAFA" />
            <rect className="logo-scan-bar logo-scan-bar-2" x="7.3" y="5.5" width="2.2" height="13" rx="1.1" fill="#FBFAFA" />
            <rect className="logo-scan-bar logo-scan-bar-3" x="11.1" y="4" width="2.2" height="16" rx="1.1" fill="#FBFAFA" />
            <rect className="logo-scan-bar logo-scan-bar-4" x="14.9" y="7" width="2.2" height="10" rx="1.1" fill="#FBFAFA" />
            <rect className="logo-scan-bar logo-scan-bar-5" x="18.7" y="9.5" width="2.2" height="5" rx="1.1" fill="#FBFAFA" />
            <rect className="logo-scan-head" x="3.8" y="3" width="1.7" height="18" rx="0.85" fill="#131313" />
          </svg>
        );
      }
      return (
        <svg viewBox="0 0 12 12" shapeRendering="crispEdges" className={className} aria-hidden="true">
          <rect x="1" y="5" width="2" height="2" fill="#131313" />
          <rect x="1" y="4" width="1" height="4" fill="#FBFAFA" />
          <rect x="3" y="2" width="2" height="8" fill="#131313" />
          <rect x="3" y="3" width="1" height="6" fill="#FFB053" />
          <rect x="6" y="1" width="2" height="10" fill="#131313" />
          <rect x="6" y="2" width="1" height="8" fill="#FBFAFA" />
          <rect x="9" y="3" width="2" height="6" fill="#131313" />
          <rect x="9" y="4" width="1" height="4" fill="#FFB053" />
        </svg>
      );
    case "upload":
      if (animated) {
        return (
          <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
            <g className="step-anim-upload-arrow">
              <path d="M12 14.5 V5.5" stroke="#FBFAFA" strokeWidth="2.3" strokeLinecap="round" />
              <path d="M8 9.2 L12 5.2 L16 9.2" stroke="#FBFAFA" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" />
            </g>
            <path d="M4.5 16.5 V18 A2 2 0 0 0 6.5 20 H17.5 A2 2 0 0 0 19.5 18 V16.5" stroke="#FBFAFA" strokeWidth="2.2" strokeLinecap="round" strokeOpacity="0.92" />
          </svg>
        );
      }
      return (
        <svg viewBox="0 0 12 12" shapeRendering="crispEdges" className={className} aria-hidden="true">
          <rect x="5" y="1" width="2" height="6" fill="#131313" />
          <rect x="3" y="3" width="6" height="2" fill="#131313" />
          <rect x="4" y="2" width="4" height="1" fill="#131313" />
          <rect x="5" y="2" width="2" height="4" fill="#FBFAFA" />
          <rect x="4" y="3" width="4" height="1" fill="#FBFAFA" />
          <rect x="1" y="8" width="10" height="3" fill="#131313" />
          <rect x="2" y="9" width="8" height="1" fill="#FBFAFA" />
        </svg>
      );
    case "film":
      if (animated) {
        return (
          <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
            <clipPath id={filmClipId}>
              <rect x="3" y="4" width="18" height="16" rx="2.2" />
            </clipPath>
            <rect x="3" y="4" width="18" height="16" rx="2.2" stroke="#131313" strokeWidth="2.2" fill="#101223" />
            <g clipPath={`url(#${filmClipId})`}>
              <g className="step-anim-film-ticks" fill="#FFB053">
                <rect x="4.8" y="2" width="2" height="2.6" rx="0.5" />
                <rect x="4.8" y="8" width="2" height="2.6" rx="0.5" />
                <rect x="4.8" y="14" width="2" height="2.6" rx="0.5" />
                <rect x="4.8" y="20" width="2" height="2.6" rx="0.5" />
                <rect x="17.2" y="2" width="2" height="2.6" rx="0.5" />
                <rect x="17.2" y="8" width="2" height="2.6" rx="0.5" />
                <rect x="17.2" y="14" width="2" height="2.6" rx="0.5" />
                <rect x="17.2" y="20" width="2" height="2.6" rx="0.5" />
              </g>
            </g>
            <rect className="step-anim-film-bar-1" x="9.5" y="8.5" width="1.9" height="7" rx="0.95" fill="#FBFAFA" />
            <rect className="step-anim-film-bar-2" x="12.6" y="10" width="1.9" height="4" rx="0.95" fill="#FFB053" />
          </svg>
        );
      }
      return (
        <svg viewBox="0 0 12 12" shapeRendering="crispEdges" className={className} aria-hidden="true">
          <rect x="1" y="2" width="10" height="8" fill="#131313" />
          <rect x="2" y="3" width="1" height="1" fill="#FFB053" />
          <rect x="2" y="5" width="1" height="2" fill="#FFB053" />
          <rect x="2" y="8" width="1" height="1" fill="#FFB053" />
          <rect x="9" y="3" width="1" height="1" fill="#FFB053" />
          <rect x="9" y="5" width="1" height="2" fill="#FFB053" />
          <rect x="9" y="8" width="1" height="1" fill="#FFB053" />
          <rect x="4" y="3" width="4" height="6" fill="#8196F8" />
        </svg>
      );
    case "bolt":
      return (
        <svg viewBox="0 0 12 12" shapeRendering="crispEdges" className={className} aria-hidden="true">
          <rect x="5" y="1" width="4" height="2" fill="#131313" />
          <rect x="4" y="3" width="4" height="2" fill="#131313" />
          <rect x="3" y="5" width="6" height="2" fill="#131313" />
          <rect x="4" y="7" width="4" height="2" fill="#131313" />
          <rect x="3" y="9" width="3" height="2" fill="#131313" />
          <rect x="6" y="2" width="2" height="1" fill="#FFB053" />
          <rect x="5" y="3" width="2" height="2" fill="#FFB053" />
          <rect x="4" y="5" width="4" height="1" fill="#FBFAFA" />
          <rect x="5" y="6" width="2" height="2" fill="#FFB053" />
          <rect x="4" y="8" width="1" height="2" fill="#FFB053" />
        </svg>
      );
    case "mic":
      if (animated) {
        return (
          <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
            <rect x="9.5" y="5" width="5" height="9.5" rx="2.5" fill="#131313" />
            <rect className="step-anim-mic-core" x="10.9" y="6.8" width="2.2" height="5.8" rx="1.1" fill="#E96C2F" />
            <line x1="12" y1="15.2" x2="12" y2="19.2" stroke="#131313" strokeWidth="2.2" strokeLinecap="round" />
            <line x1="8.8" y1="19.2" x2="15.2" y2="19.2" stroke="#131313" strokeWidth="2.2" strokeLinecap="round" />
            <path className="step-anim-mic-arc" d="M6.8 7.5 A6.8 6.8 0 0 0 6.8 14" stroke="#131313" strokeWidth="2" strokeLinecap="round" />
            <path className="step-anim-mic-arc" d="M17.2 7.5 A6.8 6.8 0 0 1 17.2 14" stroke="#131313" strokeWidth="2" strokeLinecap="round" />
          </svg>
        );
      }
      return (
        <svg viewBox="0 0 12 12" shapeRendering="crispEdges" className={className} aria-hidden="true">
          <rect x="4" y="1" width="4" height="6" fill="#131313" />
          <rect x="5" y="2" width="2" height="4" fill="#E96C2F" />
          <rect x="2" y="5" width="1" height="3" fill="#131313" />
          <rect x="9" y="5" width="1" height="3" fill="#131313" />
          <rect x="3" y="7" width="6" height="1" fill="#131313" />
          <rect x="5" y="8" width="2" height="2" fill="#131313" />
          <rect x="3" y="10" width="6" height="1" fill="#131313" />
        </svg>
      );
    case "spark":
      return (
        <svg viewBox="0 0 12 12" shapeRendering="crispEdges" className={className} aria-hidden="true">
          <rect x="5" y="1" width="2" height="10" fill="#131313" />
          <rect x="1" y="5" width="10" height="2" fill="#131313" />
          <rect x="3" y="3" width="6" height="6" fill="#FFB053" />
          <rect x="5" y="2" width="2" height="8" fill="#FBFAFA" />
          <rect x="2" y="5" width="8" height="2" fill="#FBFAFA" />
        </svg>
      );
    case "bug":
      return (
        <svg viewBox="0 0 12 12" shapeRendering="crispEdges" className={className} aria-hidden="true">
          <rect x="4" y="2" width="4" height="2" fill="#131313" />
          <rect x="3" y="4" width="6" height="6" fill="#131313" />
          <rect x="4" y="5" width="4" height="4" fill="#E96C2F" />
          <rect x="1" y="5" width="2" height="1" fill="#131313" />
          <rect x="9" y="5" width="2" height="1" fill="#131313" />
          <rect x="1" y="8" width="2" height="1" fill="#131313" />
          <rect x="9" y="8" width="2" height="1" fill="#131313" />
        </svg>
      );
    case "sliders":
      return (
        <svg viewBox="0 0 12 12" shapeRendering="crispEdges" className={className} aria-hidden="true">
          <rect x="1" y="2" width="10" height="2" fill="#131313" />
          <rect x="3" y="1" width="2" height="4" fill="#FFB053" />
          <rect x="1" y="5" width="10" height="2" fill="#131313" />
          <rect x="7" y="4" width="2" height="4" fill="#8196F8" />
          <rect x="1" y="8" width="10" height="2" fill="#131313" />
          <rect x="4" y="7" width="2" height="4" fill="#E96C2F" />
        </svg>
      );
  }
}

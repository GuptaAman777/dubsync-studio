interface PixelIconProps {
  kind: "wave" | "upload" | "film" | "bolt" | "mic" | "spark" | "bug" | "sliders";
  className?: string;
}

/** Crisp 12x12 pixel-art SVGs matching Sarvam Year-End Hackathon icon language. */
export function PixelIcon({ kind, className = "h-5 w-5" }: PixelIconProps) {
  switch (kind) {
    case "wave":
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

import { Component, type ErrorInfo, type ReactNode } from "react";

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || "Unexpected rendering error.",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("DubSync UI crashed:", error, info.componentStack);
  }

  private handleResetTabs = () => {
    try {
      window.localStorage.removeItem("dubsync_tabs_v2");
      window.localStorage.removeItem("dubsync_active_tab_v2");
    } catch {
      // ignore storage errors
    }
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas p-6 text-ink">
        <div className="studio-card max-w-md space-y-4 p-6">
          <div className="font-mono-num text-[11px] uppercase text-sig-no-ink">
            UI ERROR RECOVERY
          </div>
          <h1 className="text-base font-bold text-ink">
            Something went wrong while rendering DubSync Studio.
          </h1>
          <p className="rounded-lg border border-sig-no/60 bg-sig-no/10 px-3 py-2 font-mono text-xs text-sig-no-ink">
            {this.state.message}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="studio-btn studio-btn-primary px-4 py-1.5 text-xs"
            >
              Reload Page
            </button>
            <button
              type="button"
              onClick={this.handleResetTabs}
              className="studio-btn studio-btn-ghost px-4 py-1.5 text-xs"
            >
              Reset Saved Tabs
            </button>
          </div>
        </div>
      </div>
    );
  }
}

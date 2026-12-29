import React, { useEffect, useRef } from "react";

interface ModalProps {
  ariaLabel: string;
  onClose: () => void;
  maxWidthClass?: string;
  children: React.ReactNode;
  allowOverflowVisible?: boolean;
}

// Simple global stack so pressing Escape closes ONLY the topmost open modal,
// and body overflow is captured once (0 -> 1) and restored once (1 -> 0) even if modals close out of order.
const modalStack: symbol[] = [];
let savedBodyOverflow: string | null = null;

export function Modal({
  ariaLabel,
  onClose,
  maxWidthClass = "max-w-lg",
  children,
  allowOverflowVisible = false,
}: ModalProps) {
  const tokenRef = useRef<symbol>(Symbol("modal"));
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const token = tokenRef.current;
    if (modalStack.length === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    modalStack.push(token);
    prevFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const focusTimer = window.setTimeout(() => {
      const container = dialogRef.current;
      if (!container) return;
      if (!container.contains(document.activeElement)) {
        const target = container.querySelector<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        target?.focus({ preventScroll: true });
      }
    }, 10);

    const onKeyDown = (e: KeyboardEvent) => {
      if (modalStack[modalStack.length - 1] !== token) return;
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key === "Tab") {
        const container = dialogRef.current;
        if (!container) return;
        const focusables = Array.from(
          container.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !container.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !container.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      document.removeEventListener("keydown", onKeyDown);
      const idx = modalStack.lastIndexOf(token);
      if (idx >= 0) modalStack.splice(idx, 1);
      if (modalStack.length === 0) {
        document.body.style.overflow = savedBodyOverflow ?? "";
        savedBodyOverflow = null;
      }
      if (prevFocusRef.current?.isConnected) {
        prevFocusRef.current.focus({ preventScroll: true });
      }
    };
  }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCloseRef.current();
      }}
      className="step-backdrop-in fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-scrim/[0.72] p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-[2px] sm:items-center sm:p-4"
    >
      <div
        ref={dialogRef}
        className={`studio-card border-hair/[0.10] shadow-2xl shadow-black/60 step-scale-in flex max-h-[90dvh] w-full flex-col ${maxWidthClass} ${
          allowOverflowVisible ? "overflow-visible" : "overflow-hidden"
        }`}
      >
        {children}
      </div>
    </div>
  );
}

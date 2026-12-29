import React, { useEffect, useRef } from "react";

interface ModalProps {
  ariaLabel: string;
  onClose: () => void;
  maxWidthClass?: string;
  children: React.ReactNode;
  allowOverflowVisible?: boolean;
}

// Shared global dialog stack so pressing Escape closes ONLY the topmost open modal/drawer,
// and body overflow is captured once (0 -> 1) and restored once (1 -> 0) even if closed out of order.
const modalStack: symbol[] = [];
let savedBodyOverflow: string | null = null;

export function useDialogFocusTrap(
  active: boolean,
  containerRef: React.RefObject<HTMLElement | null>,
  onClose: () => void,
  options?: { ignoreArrowInsideInputs?: boolean }
) {
  const tokenRef = useRef<symbol>(Symbol("dialog"));
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const ignoreArrows = options?.ignoreArrowInsideInputs ?? false;

  useEffect(() => {
    if (!active) return;
    const token = tokenRef.current;
    if (modalStack.length === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    modalStack.push(token);
    prevFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const focusTimer = window.setTimeout(() => {
      const container = containerRef.current;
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
      if (ignoreArrows && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) {
          return;
        }
      }
      if (e.key === "Tab") {
        const container = containerRef.current;
        if (!container) return;
        const focusables = Array.from(
          container.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const current = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!current || current === first || !container.contains(current)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!current || current === last || !container.contains(current)) {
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
  }, [active, containerRef, ignoreArrows]);
}

export function Modal({
  ariaLabel,
  onClose,
  maxWidthClass = "max-w-lg",
  children,
  allowOverflowVisible = false,
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useDialogFocusTrap(true, dialogRef, onClose);

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCloseRef.current();
      }}
      className="step-backdrop-in fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-scrim/[0.72] p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur-[2px] sm:items-center sm:p-4"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        className={`studio-card border-hair/[0.10] shadow-[var(--shadow-modal)] step-scale-in flex max-h-[90dvh] w-full flex-col ${maxWidthClass} ${
          allowOverflowVisible ? "overflow-visible" : "overflow-hidden"
        }`}
      >
        {children}
      </div>
    </div>
  );
}

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Search } from "lucide-react";

export type PixelBadgeTone = "lang" | "pro" | "flash" | "v3" | "cross";

export interface PixelSelectBadge {
  text: string;
  tone?: PixelBadgeTone;
  title?: string;
}

export interface PixelSelectOption {
  value: string;
  label: string;
  hint?: string;
  badge?: string;
  badges?: PixelSelectBadge[];
  group?: string;
  disabled?: boolean;
  title?: string;
}

const BADGE_TONE_CLASSES: Record<PixelBadgeTone, string> = {
  lang: "border-hair/[0.09] bg-canvas text-sig-ind-ink",
  pro: "border-sig-or/60 bg-sig-or/[0.12] text-sig-am-ink",
  flash: "border-sig-ind/60 bg-sig-ind/[0.12] text-sig-ind-soft",
  v3: "border-sig-ok/60 bg-sig-ok/10 text-sig-ok-ink",
  cross: "border-sig-ok/50 bg-sig-ok/10 text-sig-ok-ink",
};

interface PixelSelectProps {
  value: string;
  options: PixelSelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  placeholder?: string;
  size?: "sm" | "md";
  accent?: "default" | "coral";
  searchable?: boolean;
  searchPlaceholder?: string;
  align?: "left" | "right";
  menuMinWidth?: number;
  menuMaxHeight?: number;
  disabled?: boolean;
  headerControls?: React.ReactNode;
  headerBanner?: React.ReactNode;
  footer?: React.ReactNode;
  leadingIcon?: React.ReactNode;
  compactMobile?: boolean;
  className?: string;
}

export function PixelSelect({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = "Select...",
  size = "md",
  accent = "default",
  searchable = false,
  searchPlaceholder = "Filter options...",
  align = "left",
  menuMinWidth,
  menuMaxHeight = 340,
  disabled = false,
  headerControls,
  headerBanner,
  footer,
  leadingIcon,
  compactMobile = false,
  className = "",
}: PixelSelectProps) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
    width: number;
    maxH: number;
  } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | null>(null);
  const focusTimer = useRef<number | null>(null);
  const listboxId = useId();

  const selected = useMemo(
    () => options.find((o) => o.value === value) ?? null,
    [options, value]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        o.value.toLowerCase().includes(q) ||
        (o.hint && o.hint.toLowerCase().includes(q)) ||
        (o.badge && o.badge.toLowerCase().includes(q)) ||
        (o.group && o.group.toLowerCase().includes(q)) ||
        (o.badges && o.badges.some((b) => b.text.toLowerCase().includes(q)))
    );
  }, [options, query]);

  const activeOption = open ? filtered[activeIdx] : undefined;
  const activeOptionId =
    open && activeOption && !activeOption.disabled
      ? `${listboxId}-opt-${activeIdx}`
      : undefined;

  const closeMenu = (restoreFocus = false) => {
    if (!open || closing) return;
    if (focusTimer.current) {
      window.clearTimeout(focusTimer.current);
      focusTimer.current = null;
    }
    if (restoreFocus) triggerRef.current?.focus();
    setClosing(true);
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => {
      setOpen(false);
      setClosing(false);
      setQuery("");
    }, 110);
  };

  const computeMenuPos = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 8;
    const desiredW = Math.min(Math.max(rect.width, menuMinWidth ?? 200), vw - pad * 2);
    let left = align === "right" ? rect.right - desiredW : rect.left;
    left = Math.max(pad, Math.min(left, vw - desiredW - pad));
    const spaceBelow = vh - rect.bottom - pad;
    const spaceAbove = rect.top - pad;
    const estH = menuMaxHeight;
    const openUp = spaceBelow < 220 && spaceAbove > spaceBelow;
    const maxH = Math.max(100, Math.min(estH, openUp ? spaceAbove - 8 : spaceBelow - 8));
    const top = openUp ? Math.max(pad, rect.top - Math.min(estH, maxH) - 6) : rect.bottom + 6;
    setMenuPos({ top, left, width: desiredW, maxH });
  };

  const openMenu = () => {
    if (disabled) return;
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    computeMenuPos();
    setClosing(false);
    setOpen(true);
    const idx = Math.max(0, options.findIndex((o) => o.value === value && !o.disabled));
    setActiveIdx(idx);
    if (searchable && !window.matchMedia?.("(pointer: coarse)").matches) {
      if (focusTimer.current) window.clearTimeout(focusTimer.current);
      focusTimer.current = window.setTimeout(() => {
        focusTimer.current = null;
        searchRef.current?.focus();
      }, 30);
    }
  };

  const toggle = () => {
    if (open && !closing) closeMenu();
    else openMenu();
  };

  useEffect(() => {
    return () => {
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
      if (focusTimer.current) window.clearTimeout(focusTimer.current);
    };
  }, []);

  // Keep activeIdx pointing at a valid non-disabled filtered item when query/options change
  useEffect(() => {
    if (!open || filtered.length === 0) return;
    const cur = filtered[activeIdx];
    if (!cur || cur.disabled) {
      const firstEnabled = filtered.findIndex((o) => !o.disabled);
      if (firstEnabled >= 0 && firstEnabled !== activeIdx) {
        setActiveIdx(firstEnabled);
      }
    }
  }, [open, filtered, activeIdx]);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        (!rootRef.current || !rootRef.current.contains(target)) &&
        (!menuRef.current || !menuRef.current.contains(target))
      ) {
        closeMenu();
      }
    };
    const onDocKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeMenu(true);
      }
    };
    const onViewportChange = () => computeMenuPos();
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onDocKey, true);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onDocKey, true);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("scroll", onViewportChange, true);
    };
  }, [open, closing, align, menuMinWidth, menuMaxHeight]);

  const handleSelect = (val: string) => {
    onChange(val);
    closeMenu(true);
  };

  const findNextEnabled = (start: number, step: 1 | -1) => {
    if (!filtered.length) return 0;
    let i = start;
    for (let tried = 0; tried < filtered.length; tried++) {
      i = (i + step + filtered.length) % filtered.length;
      if (!filtered[i]?.disabled) return i;
    }
    return start;
  };

  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(`[data-opt-idx="${activeIdx}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIdx, open]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    if (e.key === "Tab") {
      closeMenu();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => findNextEnabled(i, 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => findNextEnabled(i, -1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = filtered[activeIdx];
      if (item && !item.disabled) handleSelect(item.value);
    }
  };

  const isSm = size === "sm";
  const isCoral = accent === "coral";

  return (
    <div ref={rootRef} className={`relative ${open ? "z-[80]" : ""} ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open && !closing}
        aria-controls={open ? listboxId : undefined}
        onClick={toggle}
        onKeyDown={handleKeyDown}
        title={compactMobile && selected ? `${ariaLabel ? `${ariaLabel}: ` : ""}${selected.label}` : undefined}
        className={`group flex w-full items-center gap-2 rounded-lg border text-start transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind ${
          compactMobile
            ? "studio-btn studio-btn-secondary justify-center p-0 sm:justify-between sm:px-2.5"
            : "justify-between bg-inset"
        } ${
          isSm
            ? compactMobile
              ? "h-9 text-[11px] sm:h-8 sm:min-h-0 sm:w-full"
              : "h-8 px-2.5 text-[11px]"
            : "h-9 px-3 text-xs"
        } ${
          open && !closing
            ? compactMobile
              ? "!border-sig-ind/60 !bg-elevated ring-1 ring-sig-ind/30"
              : "border-sig-ind/60 bg-elevated ring-1 ring-sig-ind/30"
            : compactMobile
              ? ""
              : "border-hair/[0.09] hover:border-hair/[0.16] hover:bg-elevated"
        }`}
      >
        <span className={`flex min-w-0 items-center ${compactMobile ? "sm:gap-1.5" : "gap-1.5"}`}>
          {leadingIcon && <span className="shrink-0">{leadingIcon}</span>}
          <span
            className={`truncate font-semibold ${
              compactMobile ? "hidden sm:inline " : ""
            }${isCoral ? "text-sig-am-ink" : "text-ink"}`}
          >
            {selected ? selected.label : placeholder}
          </span>
          {!isSm && selected?.badges && selected.badges.length > 0 ? (
            <span className="hidden shrink-0 items-center gap-1 xl:flex">
              {selected.badges.slice(0, 3).map((b) => (
                <span
                  key={`${b.text}:${b.tone ?? "lang"}`}
                  title={b.title}
                  className={`font-mono-num rounded border px-1.5 py-0.5 text-[11px] leading-none uppercase ${
                    BADGE_TONE_CLASSES[b.tone ?? "lang"]
                  }`}
                >
                  {b.text}
                </span>
              ))}
            </span>
          ) : (
            selected?.badge &&
            !isSm && (
              <span className="font-mono-num hidden shrink-0 rounded border border-hair/[0.09] bg-elevated px-1.5 py-0.5 text-[11px] leading-none uppercase text-sig-ind-ink xl:inline-block">
                {selected.badge}
              </span>
            )
          )}
        </span>
        <ChevronDown
          className={`shrink-0 transition-transform duration-200 ease-out ${
            compactMobile ? "hidden sm:block " : ""
          }${isSm ? "h-3.5 w-3.5" : "h-4 w-4"} ${
            open && !closing
              ? "rotate-180 text-sig-or-ink"
              : "text-mute group-hover:text-ink"
          }`}
        />
      </button>

      {open &&
        menuPos &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: "fixed",
              top: `${menuPos.top}px`,
              left: `${menuPos.left}px`,
              width: `${menuPos.width}px`,
              maxHeight: `${menuPos.maxH}px`,
              zIndex: 9999,
            }}
            className={`flex flex-col overflow-hidden rounded-xl border border-hair/[0.11] bg-panel shadow-[var(--shadow-menu)] ${
              closing ? "pixel-drop-out" : "pixel-drop-in"
            }`}
          >
          {searchable && (
            <div className="flex items-center gap-2 border-b border-hair/[0.09] bg-canvas px-2.5 py-2 transition-colors focus-within:ring-2 focus-within:ring-inset focus-within:ring-sig-ind">
              <Search className="h-3.5 w-3.5 shrink-0 text-mute" />
              <input
                ref={searchRef}
                role="combobox"
                aria-autocomplete="list"
                aria-expanded={open && !closing}
                aria-controls={listboxId}
                aria-activedescendant={activeOptionId}
                aria-label={searchPlaceholder}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIdx(0);
                }}
                onKeyDown={handleKeyDown}
                placeholder={searchPlaceholder}
                className="w-full bg-transparent text-xs text-ink placeholder:text-mute outline-none focus:outline-none focus-visible:outline-none"
              />
            </div>
          )}

          {headerControls && (
            <div className="border-b border-hair/[0.09] bg-chrome px-2.5 py-2">
              {headerControls}
            </div>
          )}

          {headerBanner && (
            <div className="border-b border-hair/[0.09] bg-inset px-3 py-2 text-[11px] leading-snug text-sig-am-ink">
              {headerBanner}
            </div>
          )}

          <div id={listboxId} ref={listRef} role="listbox" aria-label={ariaLabel} className="min-h-0 flex-1 touch-pan-y overflow-y-auto p-1.5 [-webkit-overflow-scrolling:touch]">
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-mute">
                No matches found
              </div>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === activeIdx && !opt.disabled;
                const prevGroup = idx > 0 ? filtered[idx - 1].group : undefined;
                const showGroupHeader = Boolean(opt.group && opt.group !== prevGroup);
                return (
                  <React.Fragment key={opt.value}>
                    {showGroupHeader && (
                      <div
                        className={`font-mono-num px-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-mute ${
                          idx > 0 ? "mt-2 border-t border-hair/[0.08] pt-2" : "pt-0.5"
                        }`}
                      >
                        {opt.group}
                      </div>
                    )}
                    <button
                      id={`${listboxId}-opt-${idx}`}
                      type="button"
                      role="option"
                      data-opt-idx={idx}
                      aria-selected={isSelected}
                      aria-disabled={opt.disabled || undefined}
                      disabled={opt.disabled}
                      title={opt.title}
                      onMouseEnter={() => {
                        if (!opt.disabled) setActiveIdx(idx);
                      }}
                      onClick={() => {
                        if (!opt.disabled) handleSelect(opt.value);
                      }}
                      className={`relative flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2.5 text-start transition-[color,background-color,border-color] duration-150 sm:py-2 ${
                        opt.disabled
                          ? "cursor-not-allowed border-transparent opacity-55 text-mute"
                          : isSelected
                          ? "border-sig-or bg-inset text-ink"
                          : isHighlighted
                          ? "border-transparent bg-elevated text-ink"
                          : "border-transparent text-mute hover:text-ink"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`truncate font-semibold ${
                              isSm ? "text-[11px]" : "text-xs"
                            } ${isSelected ? "text-sig-am-ink" : "text-ink"}`}
                          >
                            {opt.label}
                          </span>
                          {opt.badges && opt.badges.length > 0
                            ? opt.badges.map((b) => (
                                <span
                                  key={`${b.text}:${b.tone ?? "lang"}`}
                                  title={b.title}
                                  className={`font-mono-num shrink-0 rounded border px-1.5 py-0.5 text-[11px] leading-none uppercase ${
                                    BADGE_TONE_CLASSES[b.tone ?? "lang"]
                                  }`}
                                >
                                  {b.text}
                                </span>
                              ))
                            : opt.badge && (
                                <span className="font-mono-num shrink-0 rounded border border-hair/[0.09] bg-canvas px-1.5 py-0.5 text-[11px] leading-none uppercase text-sig-ind-ink">
                                  {opt.badge}
                                </span>
                              )}
                        </div>
                        {opt.hint && (
                          <div className="mt-0.5 truncate text-[11px] text-mute">
                            {opt.hint}
                          </div>
                        )}
                      </div>

                      {isSelected && (
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded border border-hair/[0.10] bg-sig-or text-sig-on-or">
                          <Check className="h-3 w-3 stroke-[3]" />
                        </span>
                      )}
                    </button>
                  </React.Fragment>
                );
              })
            )}
          </div>

          {footer && (
            <div className="border-t border-hair/[0.09] bg-canvas px-2.5 py-2">
              {footer}
            </div>
          )}
        </div>,
          document.body
        )}
    </div>
  );
}

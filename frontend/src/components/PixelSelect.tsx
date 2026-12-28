import React, { useEffect, useMemo, useRef, useState } from "react";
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
  lang: "border-white/[0.09] bg-[#101223] text-[#8196F8]",
  pro: "border-[#E96C2F]/60 bg-[#E96C2F]/[0.12] text-[#FFB053]",
  flash: "border-[#8196F8]/60 bg-[#8196F8]/[0.12] text-[#A8B8FF]",
  v3: "border-[#6FD39C]/60 bg-[#6FD39C]/10 text-[#6FD39C]",
  cross: "border-[#6FD39C]/50 bg-[#6FD39C]/10 text-[#6FD39C]",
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
  framed?: boolean;
  leadingIcon?: React.ReactNode;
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
  framed = false,
  leadingIcon,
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

  const closeMenu = () => {
    if (!open || closing) return;
    if (focusTimer.current) {
      window.clearTimeout(focusTimer.current);
      focusTimer.current = null;
    }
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
    const maxH = Math.max(180, Math.min(estH, openUp ? spaceAbove - 8 : spaceBelow - 8));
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
        closeMenu();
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
    closeMenu();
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
        onClick={toggle}
        onKeyDown={handleKeyDown}
        className={`group flex w-full items-center justify-between gap-2 rounded-lg border bg-[#1C1F38] text-left transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-55 ${
          isSm ? "h-8 px-2.5 text-[11px]" : "h-9 px-3 text-xs"
        } ${
          open && !closing
            ? "border-[#8196F8]/60 bg-[#232746] ring-1 ring-[#8196F8]/30"
            : framed
            ? "border-white/[0.12] hover:border-white/[0.20] hover:bg-[#232746]"
            : "border-white/[0.09] hover:border-white/[0.16] hover:bg-[#232746]"
        }`}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {leadingIcon && <span className="shrink-0">{leadingIcon}</span>}
          <span
            className={`truncate font-semibold ${
              isCoral ? "text-[#FFB053]" : "text-[#E4E6F2]"
            }`}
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
              <span className="font-mono-num hidden shrink-0 rounded border border-white/[0.09] bg-[#232746] px-1.5 py-0.5 text-[11px] leading-none uppercase text-[#8196F8] xl:inline-block">
                {selected.badge}
              </span>
            )
          )}
        </span>
        <ChevronDown
          className={`shrink-0 transition-transform duration-200 ease-out ${
            isSm ? "h-3.5 w-3.5" : "h-4 w-4"
          } ${
            open && !closing
              ? "rotate-180 text-[#E96C2F]"
              : "text-[#8E93B8] group-hover:text-[#E4E6F2]"
          }`}
        />
      </button>

      {open &&
        menuPos &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={{
              position: "fixed",
              top: `${menuPos.top}px`,
              left: `${menuPos.left}px`,
              width: `${menuPos.width}px`,
              maxHeight: `${menuPos.maxH}px`,
              zIndex: 9999,
            }}
            className={`flex flex-col overflow-hidden rounded-xl border border-white/[0.11] bg-[#16182D] shadow-[0_18px_40px_-10px_rgba(4,5,16,0.85)] ${
              closing ? "pixel-drop-out" : "pixel-drop-in"
            }`}
          >
          {searchable && (
            <div className="flex items-center gap-2 border-b border-white/[0.09] bg-[#101223] px-2.5 py-2 transition-colors focus-within:border-[#8196F8]/60">
              <Search className="h-3.5 w-3.5 shrink-0 text-[#8E93B8]" />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIdx(0);
                }}
                onKeyDown={handleKeyDown}
                placeholder={searchPlaceholder}
                className="w-full bg-transparent text-xs text-[#E4E6F2] placeholder:text-[#8E93B8] outline-none focus:outline-none focus-visible:outline-none"
              />
            </div>
          )}

          {headerControls && (
            <div className="border-b border-white/[0.09] bg-[#121428] px-2.5 py-2">
              {headerControls}
            </div>
          )}

          {headerBanner && (
            <div className="border-b border-white/[0.09] bg-[#1C1F38] px-3 py-2 text-[11px] leading-snug text-[#FFB053]">
              {headerBanner}
            </div>
          )}

          <div ref={listRef} className="min-h-0 flex-1 touch-pan-y overflow-y-auto p-1.5 [-webkit-overflow-scrolling:touch]">
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-[#8E93B8]">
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
                        className={`font-mono-num px-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8E93B8] ${
                          idx > 0 ? "mt-2 border-t border-white/[0.08] pt-2" : "pt-0.5"
                        }`}
                      >
                        {opt.group}
                      </div>
                    )}
                    <button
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
                      className={`relative flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2.5 text-left transition-[color,background-color,border-color] duration-150 sm:py-2 ${
                        opt.disabled
                          ? "cursor-not-allowed border-transparent opacity-55 text-[#8E93B8]"
                          : isSelected
                          ? "border-[#E96C2F] bg-[#1C1F38] text-[#E4E6F2]"
                          : isHighlighted
                          ? "border-transparent bg-[#232746] text-[#E4E6F2]"
                          : "border-transparent text-[#8E93B8] hover:text-[#E4E6F2]"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`truncate font-semibold ${
                              isSm ? "text-[11px]" : "text-xs"
                            } ${isSelected ? "text-[#FFB053]" : "text-[#E4E6F2]"}`}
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
                                <span className="font-mono-num shrink-0 rounded border border-white/[0.09] bg-[#101223] px-1.5 py-0.5 text-[11px] leading-none uppercase text-[#8196F8]">
                                  {opt.badge}
                                </span>
                              )}
                        </div>
                        {opt.hint && (
                          <div className="mt-0.5 truncate text-[11px] text-[#8E93B8]">
                            {opt.hint}
                          </div>
                        )}
                      </div>

                      {isSelected && (
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded border border-white/[0.10] bg-[#E96C2F] text-[#131313]">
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
            <div className="border-t border-white/[0.09] bg-[#101223] px-2.5 py-2">
              {footer}
            </div>
          )}
        </div>,
          document.body
        )}
    </div>
  );
}

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";

export interface PixelSelectOption {
  value: string;
  label: string;
  hint?: string;
  badge?: string;
}

interface PixelSelectProps {
  value: string;
  options: PixelSelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  placeholder?: string;
  size?: "sm" | "md";
  accent?: "default" | "coral";
  searchable?: boolean;
  align?: "left" | "right";
  menuMinWidth?: number;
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
  align = "left",
  menuMinWidth,
  className = "",
}: PixelSelectProps) {
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const closeTimer = useRef<number | null>(null);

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
        (o.badge && o.badge.toLowerCase().includes(q))
    );
  }, [options, query]);

  const closeMenu = () => {
    if (!open || closing) return;
    setClosing(true);
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => {
      setOpen(false);
      setClosing(false);
      setQuery("");
    }, 110);
  };

  const openMenu = () => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    setClosing(false);
    setOpen(true);
    const idx = Math.max(0, options.findIndex((o) => o.value === value));
    setActiveIdx(idx);
    if (searchable) {
      window.setTimeout(() => searchRef.current?.focus(), 30);
    }
  };

  const toggle = () => {
    if (open && !closing) closeMenu();
    else openMenu();
  };

  useEffect(() => {
    return () => {
      if (closeTimer.current) window.clearTimeout(closeTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        closeMenu();
      }
    };
    const onDocKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMenu();
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onDocKey);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onDocKey);
    };
  }, [open, closing]);

  const handleSelect = (val: string) => {
    onChange(val);
    closeMenu();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = filtered[activeIdx];
      if (item) handleSelect(item.value);
    }
  };

  const isSm = size === "sm";
  const isCoral = accent === "coral";

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open && !closing}
        onClick={toggle}
        onKeyDown={handleKeyDown}
        className={`group flex w-full items-center justify-between gap-2 rounded-[6px] border-2 bg-[#0E0F26] text-left transition-all duration-150 ${
          isSm ? "px-2.5 py-1 text-[11px]" : "px-3 py-2 text-xs"
        } ${
          open && !closing
            ? "border-[#F1F1F7] bg-[#181A3A] shadow-[3px_3px_0_#E96C2F]"
            : "border-[#2A2D55] hover:border-[#F1F1F7] hover:bg-[#141634] hover:shadow-[2px_2px_0_#F1F1F7]"
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <span
            className={`truncate font-semibold ${
              isCoral ? "text-[#FFB053]" : "text-[#F1F1F7]"
            }`}
          >
            {selected ? selected.label : placeholder}
          </span>
          {selected?.badge && !isSm && (
            <span className="font-pixel hidden shrink-0 rounded-[3px] border border-[#2A2D55] bg-[#22255A] px-1.5 py-0.5 text-[8px] uppercase text-[#8196F8] xl:inline-block">
              {selected.badge}
            </span>
          )}
        </span>
        <ChevronDown
          className={`shrink-0 transition-transform duration-200 ease-out ${
            isSm ? "h-3.5 w-3.5" : "h-4 w-4"
          } ${
            open && !closing
              ? "rotate-180 text-[#E96C2F]"
              : "text-[#A6A9C8] group-hover:text-[#F1F1F7]"
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          style={menuMinWidth ? { minWidth: `${menuMinWidth}px` } : undefined}
          className={`absolute z-50 mt-2 overflow-hidden rounded-[6px] border-2 border-[#F1F1F7] bg-[#181A3A] shadow-[4px_4px_0_#F1F1F7] ${
            align === "right" ? "right-0" : "left-0"
          } ${menuMinWidth ? "" : "w-full min-w-[200px]"} ${
            closing ? "pixel-drop-out" : "pixel-drop-in"
          }`}
        >
          {searchable && (
            <div className="flex items-center gap-2 border-b-2 border-[#2A2D55] bg-[#0E0F26] px-2.5 py-2 transition-colors focus-within:border-[#E96C2F]">
              <Search className="h-3.5 w-3.5 shrink-0 text-[#A6A9C8]" />
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActiveIdx(0);
                }}
                onKeyDown={handleKeyDown}
                placeholder="Filter voices..."
                className="w-full bg-transparent text-xs text-[#F1F1F7] placeholder:text-[#A6A9C8]/60 outline-none focus:outline-none focus-visible:outline-none"
              />
            </div>
          )}

          <div className="max-h-64 overflow-y-auto p-1.5">
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-[#A6A9C8]">
                No matches found
              </div>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === activeIdx;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => handleSelect(opt.value)}
                    className={`relative flex w-full items-center justify-between gap-2 rounded-[4px] px-2.5 py-2 text-left transition-all duration-100 ${
                      isSelected
                        ? "border border-[#E96C2F] bg-[#211B3F] text-[#F1F1F7]"
                        : isHighlighted
                        ? "translate-x-[2px] bg-[#22255A] text-[#F1F1F7]"
                        : "text-[#A6A9C8] hover:text-[#F1F1F7]"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`truncate font-semibold ${
                            isSm ? "text-[11px]" : "text-xs"
                          } ${isSelected ? "text-[#FFB053]" : "text-[#F1F1F7]"}`}
                        >
                          {opt.label}
                        </span>
                        {opt.badge && (
                          <span className="font-pixel shrink-0 rounded-[3px] border border-[#2A2D55] bg-[#0E0F26] px-1.5 py-0.5 text-[8px] uppercase text-[#8196F8]">
                            {opt.badge}
                          </span>
                        )}
                      </div>
                      {opt.hint && (
                        <div className="mt-0.5 truncate text-[10px] text-[#A6A9C8]">
                          {opt.hint}
                        </div>
                      )}
                    </div>

                    {isSelected && (
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[2px] border border-[#131313] bg-[#E96C2F] text-[#131313]">
                        <Check className="h-3 w-3 stroke-[3]" />
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

import { Activity, Download, ShieldCheck, Sparkles, Radio } from "lucide-react";
import type { ConfigCatalog, HealthInfo } from "../types";

interface TopBarProps {
  catalog: ConfigCatalog | null;
  health: HealthInfo | null;
  targetLang: string;
  dubStyle: string;
  speakerId: string;
  onTargetLangChange: (val: string) => void;
  onDubStyleChange: (val: string) => void;
  onSpeakerChange: (val: string) => void;
  onOpenExport: () => void;
  onToggleXRay: () => void;
  canExport: boolean;
  xrayOpen: boolean;
}

export function TopBar({
  catalog,
  health,
  targetLang,
  dubStyle,
  speakerId,
  onTargetLangChange,
  onDubStyleChange,
  onSpeakerChange,
  onOpenExport,
  onToggleXRay,
  canExport,
  xrayOpen,
}: TopBarProps) {
  const ledger = health?.ledger;
  const isDry = health?.dry_run ?? true;

  return (
    <header className="sticky top-0 z-30 border-b border-[#252D47] bg-[#0A0C14]/95 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-2 overflow-x-auto px-4 py-2.5">
        {/* Brand */}
        <div className="flex shrink-0 items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#FF6B2B] to-[#E14A10] shadow-lg shadow-[#FF6B2B]/25">
            <Radio className="h-4 w-4 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="whitespace-nowrap text-sm font-bold tracking-tight text-white">DubSync Studio</h1>
              <span className="rounded-full border border-[#FF6B2B]/40 bg-[#FF6B2B]/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#FF8A54]">
                bulbul:v4-pro
              </span>
            </div>
            <p className="hidden text-[10px] text-slate-400 2xl:block">
              Saaras · DSP Prosody · Sarvam 105B · Expressive Dubbing
            </p>
          </div>
        </div>

        {/* Selectors */}
        <div className="flex shrink-0 items-center gap-1.5">
          <select
            value={targetLang}
            onChange={(e) => onTargetLangChange(e.target.value)}
            className="rounded-lg border border-[#252D47] bg-[#131726] px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-[#FF6B2B]"
            aria-label="Target Language"
          >
            {(catalog?.languages ?? [{ code: "hi-IN", name: "Hindi" }]).map((l) => (
              <option key={l.code} value={l.code}>
                {l.name} ({l.code})
              </option>
            ))}
          </select>

          <select
            value={dubStyle}
            onChange={(e) => onDubStyleChange(e.target.value)}
            className="rounded-lg border border-[#252D47] bg-[#131726] px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-[#FF6B2B]"
            aria-label="Localization Style"
          >
            {(catalog?.styles ?? [{ id: "hinglish_creator", description: "Hinglish Creator" }]).map(
              (s) => (
                <option key={s.id} value={s.id}>
                  {s.id.replace(/_/g, " ")}
                </option>
              )
            )}
          </select>

          <select
            value={speakerId}
            onChange={(e) => onSpeakerChange(e.target.value)}
            className="max-w-[170px] rounded-lg border border-[#252D47] bg-[#131726] px-2 py-1.5 text-xs text-slate-100 outline-none focus:border-[#FF6B2B]"
            aria-label="Voice Cast"
          >
            {(catalog?.speakers ?? []).map((sp) => (
              <option key={sp.id} value={sp.id}>
                {sp.label}
              </option>
            ))}
          </select>
        </div>

        {/* Status HUD & Actions */}
        <div className="flex shrink-0 items-center gap-1.5">
          <div
            className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium ${
              isDry
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                : "border-[#FF6B2B]/40 bg-[#FF6B2B]/15 text-[#FF8A54]"
            }`}
          >
            {isDry ? <ShieldCheck className="h-3.5 w-3.5 shrink-0" /> : <Sparkles className="h-3.5 w-3.5 shrink-0" />}
            <span>{isDry ? "DRY RUN · 0 Credits" : "LIVE CREDITS"}</span>
          </div>

          {ledger && (
            <div className="hidden shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-[#252D47] bg-[#131726] px-2.5 py-1 text-[11px] text-slate-300 xl:flex">
              <span>
                Live: <strong className="text-white">{ledger.live_calls}</strong>/{ledger.max_live_calls}
              </span>
              <span className="text-slate-600">|</span>
              <span>
                Cache: <strong className="text-emerald-400">{ledger.cache_hits}</strong>
              </span>
            </div>
          )}

          <button
            onClick={onOpenExport}
            disabled={!canExport}
            className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#FF6B2B] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#e55a1f] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            Export
          </button>

          <button
            onClick={onToggleXRay}
            className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
              xrayOpen
                ? "border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]"
                : "border-[#252D47] bg-[#131726] text-slate-200 hover:border-slate-500"
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            Beta X-Ray
          </button>
        </div>
      </div>
    </header>
  );
}

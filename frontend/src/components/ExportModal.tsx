import { useState } from "react";
import { Download, FileAudio, FileText, Film, Loader2, X } from "lucide-react";
import type { Project } from "../types";

interface ExportModalProps {
  project: Project;
  onClose: () => void;
  onRebuild: (duckVolume: number, srtMode: "dub" | "bilingual") => Promise<void>;
}

export function ExportModal({ project, onClose, onRebuild }: ExportModalProps) {
  const [duckVolume, setDuckVolume] = useState(project.original_duck_volume ?? 0.08);
  const [srtMode, setSrtMode] = useState<"dub" | "bilingual">("dub");
  const [building, setBuilding] = useState(false);

  const handleRebuild = async () => {
    setBuilding(true);
    try {
      await onRebuild(duckVolume, srtMode);
    } finally {
      setBuilding(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-2xl border border-[#252D47] bg-[#131726] p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-white">Export Studio</h3>
            <p className="text-xs text-slate-400">
              Re-mixing & exporting uses local FFmpeg (0 Sarvam credits)
            </p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-[#1B2136] hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5">
          <div>
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200">Original Ambient / BGM Ducking</span>
              <span className="font-mono text-[#FF8A54]">{Math.round(duckVolume * 100)}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={0.25}
              step={0.01}
              value={duckVolume}
              onChange={(e) => setDuckVolume(Number(e.target.value))}
              className="studio-range w-full"
            />
            <div className="mt-1 flex justify-between text-[10px] text-slate-500">
              <span>0% (Full replace)</span>
              <span>8% (Subtle bed)</span>
              <span>25% (Ambient mix)</span>
            </div>
          </div>

          <div>
            <div className="mb-2 text-xs font-semibold text-slate-200">Subtitle Track (.SRT) Mode</div>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => setSrtMode("dub")}
                className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                  srtMode === "dub"
                    ? "border-[#FF6B2B] bg-[#FF6B2B]/15 text-[#FF8A54]"
                    : "border-[#252D47] bg-[#0A0C14] text-slate-400"
                }`}
              >
                Localized Only
              </button>
              <button
                onClick={() => setSrtMode("bilingual")}
                className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                  srtMode === "bilingual"
                    ? "border-[#38BDF8] bg-[#38BDF8]/15 text-[#38BDF8]"
                    : "border-[#252D47] bg-[#0A0C14] text-slate-400"
                }`}
              >
                Bilingual (Dub + Orig)
              </button>
            </div>
          </div>

          <button
            onClick={handleRebuild}
            disabled={building}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#FF6B2B] py-2.5 text-sm font-bold text-white transition hover:bg-[#e55a1f] disabled:opacity-50"
          >
            {building ? <Loader2 className="h-4 w-4 animate-spin" /> : <Film className="h-4 w-4" />}
            Rebuild & Mix Master Outputs (-c:v copy)
          </button>

          <div className="grid gap-2 border-t border-[#252D47] pt-4 sm:grid-cols-3">
            <a
              href={project.exported_mp4_url || "#"}
              download
              className="flex flex-col items-center gap-1 rounded-xl border border-[#252D47] bg-[#0A0C14] p-3 text-center text-xs font-semibold text-white transition hover:border-[#FF6B2B]"
            >
              <Download className="h-4 w-4 text-[#FF6B2B]" />
              Dubbed .MP4
            </a>
            <a
              href={`/api/projects/${project.id}/export/wav`}
              download
              className="flex flex-col items-center gap-1 rounded-xl border border-[#252D47] bg-[#0A0C14] p-3 text-center text-xs font-semibold text-white transition hover:border-[#38BDF8]"
            >
              <FileAudio className="h-4 w-4 text-[#38BDF8]" />
              Stem .WAV
            </a>
            <a
              href={project.exported_srt_url || "#"}
              download
              className="flex flex-col items-center gap-1 rounded-xl border border-[#252D47] bg-[#0A0C14] p-3 text-center text-xs font-semibold text-white transition hover:border-emerald-400"
            >
              <FileText className="h-4 w-4 text-emerald-400" />
              Subtitles .SRT
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

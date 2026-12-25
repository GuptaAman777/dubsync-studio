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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0E0F26]/80 p-4 backdrop-blur-sm">
      <div className="pixel-modal w-full max-w-lg p-6">
        <div className="mb-5 flex items-center justify-between border-b border-[#2A2D55] pb-3">
          <div>
            <div className="font-pixel text-[10px] uppercase text-[#E96C2F]">
              LOSSLESS MASTER OUTPUT
            </div>
            <h3 className="text-lg font-bold text-[#F1F1F7]">Export Studio</h3>
            <p className="text-xs text-[#A6A9C8]">
              Re-mixing &amp; exporting uses local FFmpeg (0 Sarvam credits)
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-[4px] border border-[#2A2D55] bg-[#0E0F26] p-1.5 text-[#A6A9C8] hover:border-[#F1F1F7] hover:text-[#F1F1F7]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5">
          <div>
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-[#F1F1F7]">Original Ambient / BGM Ducking</span>
              <span className="font-pixel text-sm text-[#E96C2F]">{Math.round(duckVolume * 100)}%</span>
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
            <div className="mt-1.5 flex justify-between text-[10px] text-[#A6A9C8]">
              <span>0% (Full replace)</span>
              <span>8% (Subtle bed)</span>
              <span>25% (Ambient mix)</span>
            </div>
          </div>

          <div>
            <div className="mb-2 text-xs font-semibold text-[#F1F1F7]">Subtitle Track (.SRT) Mode</div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                onClick={() => setSrtMode("dub")}
                className={`rounded-[6px] border-2 px-3 py-2 text-xs font-semibold transition ${
                  srtMode === "dub"
                    ? "border-[#E96C2F] bg-[#211B3F] text-[#FFB053] shadow-[2px_2px_0_#E96C2F]"
                    : "border-[#2A2D55] bg-[#0E0F26] text-[#A6A9C8] hover:border-[#F1F1F7]"
                }`}
              >
                Localized Only
              </button>
              <button
                onClick={() => setSrtMode("bilingual")}
                className={`rounded-[6px] border-2 px-3 py-2 text-xs font-semibold transition ${
                  srtMode === "bilingual"
                    ? "border-[#8196F8] bg-[#22255A] text-[#F1F1F7] shadow-[2px_2px_0_#8196F8]"
                    : "border-[#2A2D55] bg-[#0E0F26] text-[#A6A9C8] hover:border-[#F1F1F7]"
                }`}
              >
                Bilingual (Dub + Orig)
              </button>
            </div>
          </div>

          <button
            onClick={handleRebuild}
            disabled={building}
            className="pixel-btn-pri flex w-full items-center justify-center gap-2 py-2.5 text-sm disabled:opacity-50"
          >
            {building ? <Loader2 className="h-4 w-4 animate-spin" /> : <Film className="h-4 w-4" />}
            Rebuild &amp; Mix Master Outputs (-c:v copy)
          </button>

          <div className="grid gap-2.5 border-t border-[#2A2D55] pt-4 sm:grid-cols-3">
            <a
              href={project.exported_mp4_url || "#"}
              download
              className="flex flex-col items-center gap-1.5 rounded-[6px] border-2 border-[#F1F1F7] bg-[#22255A] p-3 text-center text-xs font-semibold text-[#F1F1F7] shadow-[2px_2px_0_#F1F1F7] transition hover:bg-[#3133A3]"
            >
              <Download className="h-4 w-4 text-[#E96C2F]" />
              Dubbed .MP4
            </a>
            <a
              href={`/api/projects/${project.id}/export/wav`}
              download
              className="flex flex-col items-center gap-1.5 rounded-[6px] border-2 border-[#F1F1F7] bg-[#22255A] p-3 text-center text-xs font-semibold text-[#F1F1F7] shadow-[2px_2px_0_#F1F1F7] transition hover:bg-[#3133A3]"
            >
              <FileAudio className="h-4 w-4 text-[#8196F8]" />
              Stem .WAV
            </a>
            <a
              href={project.exported_srt_url || "#"}
              download
              className="flex flex-col items-center gap-1.5 rounded-[6px] border-2 border-[#F1F1F7] bg-[#22255A] p-3 text-center text-xs font-semibold text-[#F1F1F7] shadow-[2px_2px_0_#F1F1F7] transition hover:bg-[#3133A3]"
            >
              <FileText className="h-4 w-4 text-[#6FD39C]" />
              Subtitles .SRT
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}

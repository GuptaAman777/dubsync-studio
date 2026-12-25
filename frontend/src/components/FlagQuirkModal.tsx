import React, { useState } from "react";
import { X } from "lucide-react";
import type { Segment } from "../types";
import { PixelIcon } from "./PixelIcon";
import { PixelSelect } from "./PixelSelect";

interface FlagQuirkModalProps {
  segment: Segment;
  onClose: () => void;
  onSubmit: (payload: {
    severity: "P0" | "P1" | "P2" | "P3";
    category: string;
    title: string;
    notes: string;
  }) => Promise<void>;
}

export function FlagQuirkModal({ segment, onClose, onSubmit }: FlagQuirkModalProps) {
  const [severity, setSeverity] = useState<"P0" | "P1" | "P2" | "P3">("P2");
  const [category, setCategory] = useState("prosody");
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const segModel = segment.tts_model || segment.qa_metrics?.model || "bulbul:v4-pro";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setSaving(true);
    try {
      await onSubmit({ severity, category, title: title.trim(), notes: notes.trim() });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0E0F26]/80 p-4 backdrop-blur-sm">
      <form onSubmit={handleSubmit} className="pixel-modal w-full max-w-md space-y-4 p-6">
        <div className="flex items-center justify-between border-b border-[#2A2D55] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-[4px] border-2 border-[#131313] bg-[#FFB053]">
              <PixelIcon kind="bug" className="h-4 w-4" />
            </div>
            <div>
              <div className="font-pixel text-[9px] uppercase text-[#FFB053]">BETA FEEDBACK</div>
              <h3 className="text-sm font-bold text-[#F1F1F7]">Flag {segModel} Quirk</h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-[4px] border border-[#2A2D55] bg-[#0E0F26] p-1 text-[#A6A9C8] hover:border-[#F1F1F7] hover:text-[#F1F1F7]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="rounded-[6px] border border-[#2A2D55] bg-[#0E0F26] p-2.5 text-[11px] text-[#A6A9C8]">
          <span className="font-pixel text-[10px] text-[#8196F8]">
            {(segment.start_ms / 1000).toFixed(1)}s
          </span>{" "}
          · <span className="text-[#F1F1F7]">{segment.tagged_text}</span>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1 text-xs font-medium text-[#A6A9C8]">
            <span>Severity</span>
            <PixelSelect
              ariaLabel="Severity"
              value={severity}
              onChange={(val) => setSeverity(val as "P0" | "P1" | "P2" | "P3")}
              options={[
                { value: "P0", label: "P0 · Blocker" },
                { value: "P1", label: "P1 · Major" },
                { value: "P2", label: "P2 · Moderate" },
                { value: "P3", label: "P3 · Polish" },
              ]}
            />
          </div>
          <div className="space-y-1 text-xs font-medium text-[#A6A9C8]">
            <span>Category</span>
            <PixelSelect
              ariaLabel="Category"
              value={category}
              onChange={setCategory}
              align="right"
              options={[
                { value: "prosody", label: "Prosody / Emotion" },
                { value: "tag_leak", label: "Tag Read Aloud" },
                { value: "clipping", label: "Clipping / Distortion" },
                { value: "cutoff", label: "Abrupt Cutoff" },
                { value: "pronunciation", label: "Pronunciation / Script" },
                { value: "timing", label: "Duration / Pace" },
              ]}
            />
          </div>
        </div>

        <label className="block space-y-1 text-xs font-medium text-[#A6A9C8]">
          Title
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. <whisper> faded halfway through sentence"
            className="pixel-select w-full px-3 py-2 text-xs text-[#F1F1F7]"
          />
        </label>

        <label className="block space-y-1 text-xs font-medium text-[#A6A9C8]">
          Notes (auto-attaches sanitized cURL &amp; DSP QA snapshot)
          <textarea
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Describe what you heard vs. expected..."
            className="pixel-select w-full px-3 py-2 text-xs text-[#F1F1F7]"
          />
        </label>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="pixel-btn-sec px-4 py-1.5 text-xs"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="pixel-btn-pri px-4 py-1.5 text-xs disabled:opacity-50"
          >
            {saving ? "Logging..." : "Log Ticket"}
          </button>
        </div>
      </form>
    </div>
  );
}

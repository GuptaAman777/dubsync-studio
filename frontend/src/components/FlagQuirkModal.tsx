import React, { useState } from "react";
import { Flag, X } from "lucide-react";
import type { Segment } from "../types";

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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md space-y-4 rounded-2xl border border-[#252D47] bg-[#131726] p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Flag className="h-4 w-4 text-[#FF6B2B]" />
            <h3 className="text-sm font-bold text-white">Flag bulbul:v4-pro Quirk</h3>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="rounded-lg bg-[#0A0C14] p-2.5 text-[11px] text-slate-300">
          <span className="font-mono text-[#38BDF8]">
            {(segment.start_ms / 1000).toFixed(1)}s
          </span>{" "}
          · {segment.tagged_text}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1 text-xs text-slate-300">
            Severity
            <select
              value={severity}
              onChange={(e) => setSeverity(e.target.value as "P0" | "P1" | "P2" | "P3")}
              className="w-full rounded-lg border border-[#252D47] bg-[#0A0C14] px-2.5 py-1.5 text-xs text-white"
            >
              <option value="P0">P0 · Blocker</option>
              <option value="P1">P1 · Major</option>
              <option value="P2">P2 · Moderate</option>
              <option value="P3">P3 · Polish</option>
            </select>
          </label>
          <label className="space-y-1 text-xs text-slate-300">
            Category
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-lg border border-[#252D47] bg-[#0A0C14] px-2.5 py-1.5 text-xs text-white"
            >
              <option value="prosody">Prosody / Emotion</option>
              <option value="tag_leak">Tag Read Aloud</option>
              <option value="clipping">Clipping / Distortion</option>
              <option value="cutoff">Abrupt Cutoff</option>
              <option value="pronunciation">Pronunciation / Script</option>
              <option value="timing">Duration / Pace</option>
            </select>
          </label>
        </div>

        <label className="block space-y-1 text-xs text-slate-300">
          Title
          <input
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. <whisper> faded halfway through sentence"
            className="w-full rounded-lg border border-[#252D47] bg-[#0A0C14] px-3 py-2 text-xs text-white outline-none focus:border-[#FF6B2B]"
          />
        </label>

        <label className="block space-y-1 text-xs text-slate-300">
          Notes (auto-attaches sanitized cURL &amp; DSP QA snapshot)
          <textarea
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Describe what you heard vs. expected..."
            className="w-full rounded-lg border border-[#252D47] bg-[#0A0C14] px-3 py-2 text-xs text-white outline-none focus:border-[#FF6B2B]"
          />
        </label>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#252D47] px-4 py-2 text-xs font-semibold text-slate-300"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-[#FF6B2B] px-4 py-2 text-xs font-bold text-white hover:bg-[#e55a1f] disabled:opacity-50"
          >
            {saving ? "Logging..." : "Log Ticket"}
          </button>
        </div>
      </form>
    </div>
  );
}

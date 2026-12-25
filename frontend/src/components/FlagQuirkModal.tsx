import React, { useState } from "react";
import { X } from "lucide-react";
import { useI18n } from "../i18n";
import type { Segment } from "../types";
import { Modal } from "./Modal";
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
  const { t } = useI18n();
  const [severity, setSeverity] = useState<"P0" | "P1" | "P2" | "P3">("P2");
  const [category, setCategory] = useState("prosody");
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const segModel = segment.tts_model || segment.qa_metrics?.model || "bulbul:v4-pro";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setErr("Please enter a short issue title.");
      return;
    }
    setErr(null);
    setSaving(true);
    try {
      await onSubmit({ severity, category, title: cleanTitle, notes: notes.trim() });
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : "Failed to save bug ticket.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal ariaLabel={t("flag.title", { model: segModel })} onClose={onClose} maxWidthClass="max-w-md" allowOverflowVisible>
      <form onSubmit={handleSubmit} noValidate className="space-y-4 overflow-y-auto p-6">
        <div className="flex items-center justify-between border-b border-[#2A2D55] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-[4px] border-2 border-[#131313] bg-[#FFB053]">
              <PixelIcon kind="bug" className="h-4 w-4" />
            </div>
            <div>
              <div className="font-pixel text-[9px] uppercase text-[#FFB053]">{t("flag.kicker")}</div>
              <h3 className="text-sm font-bold text-[#F1F1F7]">
                {t("flag.title", { model: segModel })}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close flag dialog"
            className="rounded-[4px] border border-[#2A2D55] bg-[#0E0F26] p-1 text-[#A6A9C8] hover:border-[#F1F1F7] hover:text-[#F1F1F7]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {err && (
          <div role="alert" className="rounded-[6px] border-2 border-[#FF8A80] bg-[#2D1622] px-3 py-2 text-xs text-[#FF8A80]">
            {err}
          </div>
        )}

        <div className="rounded-[6px] border border-[#2A2D55] bg-[#0E0F26] p-2.5 text-[11px] text-[#A6A9C8]">
          <span className="font-pixel text-[10px] text-[#8196F8]">
            {(segment.start_ms / 1000).toFixed(1)}s
          </span>{" "}
          · <span className="text-[#F1F1F7]">{segment.tagged_text}</span>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1 text-xs font-medium text-[#A6A9C8]">
            <span>{t("flag.severity")}</span>
            <PixelSelect
              ariaLabel={t("flag.severity")}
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
            <span>{t("flag.category")}</span>
            <PixelSelect
              ariaLabel={t("flag.category")}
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
          {t("flag.fieldTitle")}
          <input
            value={title}
            maxLength={120}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. <whisper> faded halfway through sentence"
            className="pixel-select w-full px-3 py-2 text-xs text-[#F1F1F7]"
          />
        </label>

        <label className="block space-y-1 text-xs font-medium text-[#A6A9C8]">
          {t("flag.notes")}
          <textarea
            rows={3}
            maxLength={1000}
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
            {t("flag.cancel")}
          </button>
          <button
            type="submit"
            disabled={saving}
            className="pixel-btn-pri px-4 py-1.5 text-xs disabled:opacity-50"
          >
            {saving ? t("flag.saving") : t("flag.submit")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

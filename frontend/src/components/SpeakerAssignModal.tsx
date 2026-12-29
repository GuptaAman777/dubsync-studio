import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Loader2, Pause, Play, Sparkles, Users, X } from "lucide-react";
import type { ConfigCatalog, Project, SpeakerAssignment } from "../types";
import { useClipPreview } from "../hooks/useClipPreview";
import { formatTimecodeMs } from "../utils/time";
import {
  buildVoiceSelectOptions,
  getSpeakerStyle,
  makeVoiceComposite,
  parseVoiceComposite,
  pickDistinctDefaultVoices,
  type VoiceGenderFilter,
} from "../utils/speakers";
import { Modal } from "./Modal";
import { PixelSelect } from "./PixelSelect";

interface SpeakerAssignModalProps {
  project: Project;
  catalog: ConfigCatalog | null;
  preferredSpeakerId: string;
  preferredModelId: string;
  onClose: () => void;
  onSubmit: (speakerMap: Record<string, SpeakerAssignment>) => Promise<void>;
}

export function SpeakerAssignModal({
  project,
  catalog,
  preferredSpeakerId,
  preferredModelId,
  onClose,
  onSubmit,
}: SpeakerAssignModalProps) {
  const detected = useMemo(() => project.detected_speakers ?? [], [project.detected_speakers]);
  const labels = useMemo(() => detected.map((d) => d.label), [detected]);

  const [assignments, setAssignments] = useState<Record<string, SpeakerAssignment>>(() =>
    pickDistinctDefaultVoices(
      labels,
      catalog,
      project.target_language,
      preferredSpeakerId || project.default_speaker_id,
      preferredModelId || project.default_tts_model || "bulbul:v4-pro",
      project.speaker_map
    )
  );
  const [genderFilters, setGenderFilters] = useState<Record<string, VoiceGenderFilter>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const preview = useClipPreview();
  const playingLabel = preview.playingKey;

  // Fill in missing labels if catalog arrives right after modal mounts.
  useEffect(() => {
    setAssignments((prev) => {
      const defaults = pickDistinctDefaultVoices(
        labels,
        catalog,
        project.target_language,
        preferredSpeakerId || project.default_speaker_id,
        preferredModelId || project.default_tts_model || "bulbul:v4-pro",
        project.speaker_map
      );
      let changed = false;
      const next = { ...prev };
      for (const lbl of labels) {
        if (!next[lbl]?.speaker_id) {
          next[lbl] = defaults[lbl];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [labels, catalog, project.target_language, project.default_speaker_id, project.default_tts_model, project.speaker_map, preferredSpeakerId, preferredModelId]);

  const stopPreview = preview.stop;
  const togglePreview = (label: string, previewUrl: string | null) => {
    void preview.toggle(label, previewUrl);
  };

  const handleClose = () => {
    stopPreview();
    onClose();
  };

  const allAssigned =
    labels.length > 0 && labels.every((lbl) => Boolean(assignments[lbl]?.speaker_id));

  const isReassign = project.status === "completed";

  const handleSubmit = async () => {
    if (!allAssigned || submitting) return;
    stopPreview();
    setSubmitError(null);
    setSubmitting(true);
    try {
      const payload: Record<string, SpeakerAssignment> = {};
      for (const lbl of labels) {
        payload[lbl] = assignments[lbl];
      }
      await onSubmit(payload);
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : "Failed to save speaker assignments.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      ariaLabel="Assign speaker voices"
      onClose={handleClose}
      maxWidthClass="max-w-3xl"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-hair/[0.08] bg-chrome px-5 py-4">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-sig-or/30 bg-sig-or/[0.12] text-sig-am-ink">
            <Users className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-ink">
              {isReassign ? "Reassign Speaker Voices" : "Assign Voices to Detected Speakers"}
            </h2>
            <p className="mt-0.5 text-xs text-mute">
              Detected{" "}
              <span className="font-mono-num text-ink">{detected.length}</span>{" "}
              {detected.length === 1 ? "speaker" : "speakers"} in{" "}
              <span className="text-ink-2">{project.title}</span>. Preview each voice clip and pick a{" "}
              <span className="font-mono-num text-sig-ind-ink">{project.target_language}</span> dubbing voice.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close speaker assignment"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-hair/[0.09] bg-inset text-mute transition hover:border-hair/[0.16] hover:text-ink"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Body */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
        {(submitError || preview.previewError) && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-sig-no/30 bg-sig-no/10 px-3.5 py-2.5 text-xs text-sig-no-ink"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{submitError || preview.previewError}</span>
          </div>
        )}

        {detected.length === 0 ? (
          <div className="rounded-lg border border-hair/[0.08] bg-panel px-4 py-8 text-center text-xs text-mute">
            No speakers were detected for this project.
          </div>
        ) : (
          detected.map((sp) => {
            const style = getSpeakerStyle(sp.label);
            const assigned = assignments[sp.label] ?? {
              speaker_id: preferredSpeakerId || project.default_speaker_id,
              tts_model: preferredModelId || project.default_tts_model || "bulbul:v4-pro",
            };
            const genderFilter = genderFilters[sp.label] ?? "all";
            const options = buildVoiceSelectOptions(
              catalog,
              project.target_language,
              genderFilter,
              true
            );
            const isPlaying = playingLabel === sp.label;
            const composite = makeVoiceComposite(assigned.tts_model, assigned.speaker_id);

            return (
              <div
                key={sp.label}
                className="rounded-xl border border-hair/[0.09] bg-panel p-3.5 transition hover:border-hair/[0.14]"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  {/* Left: Speaker Info + Preview */}
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${style.pillCls}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${style.dotCls}`} />
                        {sp.display_name || style.label}
                      </span>
                      <span className="font-mono-num text-[11px] text-mute">
                        {sp.segment_count} {sp.segment_count === 1 ? "line" : "lines"} ·{" "}
                        {formatTimecodeMs(sp.total_duration_ms, true)}
                      </span>
                      <button
                        type="button"
                        disabled={!sp.preview_url}
                        onClick={() => togglePreview(sp.label, sp.preview_url)}
                        className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
                          isPlaying
                            ? "border-sig-or/50 bg-sig-or/[0.16] text-sig-am-ink"
                            : "border-hair/[0.09] bg-inset text-ink-2 hover:border-hair/[0.18] hover:text-ink"
                        }`}
                      >
                        {isPlaying ? (
                          <Pause className="h-3 w-3" />
                        ) : (
                          <Play className="h-3 w-3 translate-x-[0.5px]" />
                        )}
                        <span>{isPlaying ? "Pause clip" : "Preview clip"}</span>
                      </button>
                    </div>

                    {sp.sample_text && (
                      <p dir="auto" className="line-clamp-2 rounded-lg bg-canvas px-3 py-2 text-xs leading-relaxed text-ink-2">
                        “{sp.sample_text}”
                      </p>
                    )}
                  </div>

                  {/* Right: Gender Filter + Voice Selector */}
                  <div className="w-full shrink-0 space-y-1.5 sm:w-[270px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-mute">
                        Assigned Voice
                      </span>
                      <div
                        role="group"
                        aria-label={`Filter voices by gender for ${sp.display_name}`}
                        className="inline-flex rounded-md bg-canvas p-0.5 ring-1 ring-hair/10"
                      >
                        {(
                          [
                            { id: "all", label: "All" },
                            { id: "Male", label: "M" },
                            { id: "Female", label: "F" },
                          ] as const
                        ).map((g) => {
                          const active = genderFilter === g.id;
                          return (
                            <button
                              key={g.id}
                              type="button"
                              aria-pressed={active}
                              onClick={() =>
                                setGenderFilters((prev) => ({ ...prev, [sp.label]: g.id }))
                              }
                              className={`rounded px-1.5 py-0.5 text-[11px] font-semibold transition ${
                                active
                                  ? "bg-elevated text-ink"
                                  : "text-mute hover:text-ink-2"
                              }`}
                            >
                              {g.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <PixelSelect
                      ariaLabel={`Voice for ${sp.display_name}`}
                      value={composite}
                      options={options}
                      onChange={(raw) => {
                        const { modelId, speakerId } = parseVoiceComposite(raw);
                        setAssignments((prev) => ({
                          ...prev,
                          [sp.label]: { speaker_id: speakerId, tts_model: modelId },
                        }));
                      }}
                      placeholder="Select voice..."
                      searchable={options.length > 4}
                      align="right"
                      menuMinWidth={380}
                    />
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hair/[0.08] bg-chrome px-5 py-3.5">
        <p className="text-xs text-mute">
          {isReassign
            ? "Transcript stays cached — only translation, LLM, TTS, and mix re-run."
            : "Mixed male/female voices are automatically split by gender for accurate verbs."}
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleClose}
            disabled={submitting}
            className="studio-btn studio-btn-ghost h-9 px-3.5"
          >
            {isReassign ? "Cancel" : "Later"}
          </button>
          <button
            type="button"
            disabled={!allAssigned || submitting}
            onClick={handleSubmit}
            className="studio-btn studio-btn-primary h-9 px-4 disabled:opacity-50"
          >
            {submitting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
                <span>Starting...</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                <span>{isReassign ? "Save & Re-Dub Voices" : "Start Dubbing"}</span>
              </>
            )}
          </button>
        </div>
      </div>
    </Modal>
  );
}

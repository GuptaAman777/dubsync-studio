import { useEffect, useMemo, useState } from "react";
import { GitCompare, Loader2, X } from "lucide-react";
import type { ConfigCatalog, Segment, SpeakerOption, VoiceModel } from "../types";
import { PixelSelect } from "./PixelSelect";

type GenderFilter = "all" | "Male" | "Female";

const ALL_MODELS = ["bulbul:v4-pro", "bulbul:v4-flash", "bulbul:v3"] as const;

function modelToKey(modelId: string): VoiceModel {
  if (modelId === "bulbul:v4-pro") return "pro";
  if (modelId === "bulbul:v4-flash") return "flash";
  return "v3";
}

function speakerModels(sp: SpeakerOption): VoiceModel[] {
  return sp.models && sp.models.length > 0 ? sp.models : ["pro", "flash"];
}

interface ABCompareModalProps {
  segment: Segment;
  catalog: ConfigCatalog | null;
  defaultTargetLanguage: string;
  defaultBaselineModel: string;
  onClose: () => void;
  onRunCompare: (opts: {
    tts_model: string;
    language_code: string;
    speaker_id: string;
  }) => Promise<void>;
}

export function ABCompareModal({
  segment,
  catalog,
  defaultTargetLanguage,
  defaultBaselineModel,
  onClose,
  onRunCompare,
}: ABCompareModalProps) {
  const initialModel =
    segment.baseline_qa_metrics?.model || defaultBaselineModel || "bulbul:v4-flash";
  const initialLang =
    segment.baseline_qa_metrics?.language_code || defaultTargetLanguage || "hi-IN";

  const [selectedModel, setSelectedModel] = useState<string>(initialModel);
  const [selectedLang, setSelectedLang] = useState<string>(initialLang);
  const [genderFilter, setGenderFilter] = useState<GenderFilter>("all");
  const [selectedSpeaker, setSelectedSpeaker] = useState<string>(
    segment.baseline_qa_metrics?.speaker_id || ""
  );
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const allSpeakers = catalog?.speakers ?? [];
  const languages = catalog?.languages ?? [{ code: "hi-IN", name: "Hindi" }];
  const modelKey = modelToKey(selectedModel);

  // Dynamically derive languages for the selected model (marking native vs cross-lingual)
  const langOptions = useMemo(() => {
    return languages.map((l) => {
      if (selectedModel === "bulbul:v3") {
        return { value: l.code, label: l.name, badge: l.code, hint: "Classic v3 multilingual" };
      }
      const nativeCount = allSpeakers.filter(
        (sp) => sp.lang === l.code && speakerModels(sp).includes(modelKey)
      ).length;
      return {
        value: l.code,
        label: l.name,
        badge: l.code,
        hint:
          nativeCount > 0
            ? `${nativeCount} native ${selectedModel.replace("bulbul:", "")} voices`
            : `Cross-lingual (${selectedModel.replace("bulbul:", "")} voice + ${l.code})`,
      };
    });
  }, [languages, selectedModel, allSpeakers, modelKey]);

  // Voices dynamically scoped to Model -> Language (native first, then cross-lingual) -> Gender
  const voiceOptions = useMemo(() => {
    const compat = allSpeakers.filter((sp) => speakerModels(sp).includes(modelKey));
    const genderFiltered = compat.filter(
      (sp) => genderFilter === "all" || sp.gender === genderFilter
    );
    const native =
      selectedModel === "bulbul:v3"
        ? genderFiltered
        : genderFiltered.filter((sp) => sp.lang === selectedLang);
    const cross =
      selectedModel === "bulbul:v3"
        ? []
        : genderFiltered.filter((sp) => sp.lang !== selectedLang && sp.lang !== "multi");

    const mapOpt = (sp: SpeakerOption, group: string, isCross: boolean) => ({
      value: sp.id,
      label: sp.label,
      group,
      badges: [
        ...(sp.gender
          ? [{ text: sp.gender === "Male" ? "M" : "F", tone: "lang" as const, title: sp.gender }]
          : []),
        ...(isCross
          ? [{ text: sp.lang, tone: "cross" as const, title: `Cross-lingual (${sp.lang} → ${selectedLang})` }]
          : []),
      ],
      hint: `${sp.use_case}${isCross ? ` · Cross-lingual → ${selectedLang}` : ""}`,
    });

    return [
      ...native.map((sp) =>
        mapOpt(
          sp,
          selectedModel === "bulbul:v3"
            ? `Classic v3 Multilingual (${native.length})`
            : `Native ${selectedLang} (${native.length})`,
          false
        )
      ),
      ...cross.map((sp) =>
        mapOpt(sp, `Cross-lingual → ${selectedLang} (${cross.length})`, true)
      ),
    ];
  }, [allSpeakers, modelKey, genderFilter, selectedModel, selectedLang]);

  // Keep selectedSpeaker always valid for the current Model -> Language -> Gender filter
  useEffect(() => {
    if (voiceOptions.length === 0) {
      setSelectedSpeaker("");
      return;
    }
    if (!voiceOptions.some((o) => o.value === selectedSpeaker)) {
      const preferred = catalog?.default_speaker_by_lang?.[selectedLang];
      const matchPreferred = voiceOptions.find((o) => o.value === preferred);
      setSelectedSpeaker(matchPreferred ? matchPreferred.value : voiceOptions[0].value);
    }
  }, [voiceOptions, selectedSpeaker, catalog, selectedLang]);

  const handleSubmit = async () => {
    if (!selectedSpeaker) {
      setErr("Pick a compatible voice for this model & gender.");
      return;
    }
    setErr(null);
    setRunning(true);
    try {
      await onRunCompare({
        tts_model: selectedModel,
        language_code: selectedLang,
        speaker_id: selectedSpeaker,
      });
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Comparison failed");
    } finally {
      setRunning(false);
    }
  };

  const mainModel = segment.tts_model || segment.qa_metrics?.model || "bulbul:v4-pro";
  const supportsTags = selectedModel === "bulbul:v4-pro";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="A/B Compare Settings"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#0E0F26]/85 p-4 backdrop-blur-sm step-backdrop-in"
    >
      <div className="pixel-modal step-scale-in w-full max-w-lg overflow-visible">
        {/* Header */}
        <div className="flex items-center justify-between rounded-t-[6px] border-b-2 border-[#2A2D55] bg-[#1B1C4B] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-[4px] border-2 border-[#131313] bg-[#8196F8]">
              <GitCompare className="h-4 w-4 text-[#131313]" />
            </div>
            <div>
              <div className="font-pixel text-[9px] uppercase text-[#FFB053]">
                A/B COMPARE · 1 LINE
              </div>
              <h3 className="text-sm font-bold text-[#FBFAFA]">Choose Model, Language &amp; Voice</h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close A/B Compare"
            className="rounded-[4px] border-2 border-[#2A2D55] bg-[#0E0F26] p-1 text-[#A6A9C8] hover:border-[#F1F1F7] hover:text-[#F1F1F7]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 p-5">
          <div className="rounded-[4px] border border-[#2A2D55] bg-[#0E0F26] px-3 py-2 text-xs text-[#A6A9C8]">
            <div className="font-pixel mb-1 text-[8px] uppercase text-[#8196F8]">
              Comparing against current take ({mainModel} · {segment.speaker_id})
            </div>
            <p className="truncate text-[#F1F1F7]">{segment.dub_text}</p>
          </div>

          {err && (
            <div className="rounded-[4px] border-2 border-[#FF8A80] bg-[#2D1622] px-3 py-2 text-xs text-[#FF8A80]">
              {err}
            </div>
          )}

          {/* Step 1: Model */}
          <div className="space-y-1">
            <span className="font-pixel text-[9px] uppercase text-[#FFB053]">1 · Model</span>
            <div className="grid grid-cols-3 gap-2">
              {ALL_MODELS.map((m) => {
                const active = selectedModel === m;
                const short = m.replace("bulbul:", "");
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setSelectedModel(m)}
                    aria-pressed={active}
                    className={`rounded-[4px] border-2 px-2.5 py-2 text-center font-mono text-[11px] font-bold transition ${
                      active
                        ? m === "bulbul:v4-pro"
                          ? "border-[#E96C2F] bg-[#3A2212] text-[#FFB053] shadow-[2px_2px_0_#E96C2F]"
                          : m === "bulbul:v4-flash"
                          ? "border-[#8196F8] bg-[#1B224D] text-[#A8B8FF] shadow-[2px_2px_0_#8196F8]"
                          : "border-[#6FD39C] bg-[#13262B] text-[#6FD39C] shadow-[2px_2px_0_#6FD39C]"
                        : "border-[#2A2D55] bg-[#181A3A] text-[#A6A9C8] hover:border-[#F1F1F7]/60"
                    }`}
                  >
                    {short}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 2: Language (dynamically scoped to selected model) */}
          <div className="space-y-1">
            <span className="font-pixel text-[9px] uppercase text-[#FFB053]">2 · Language</span>
            <PixelSelect
              ariaLabel="Compare Language"
              value={selectedLang}
              onChange={setSelectedLang}
              options={langOptions}
            />
          </div>

          {/* Step 3: Gender Filter + Voice Name */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-pixel text-[9px] uppercase text-[#FFB053]">3 · Voice</span>
              <div
                role="group"
                aria-label="Filter compare voices by gender"
                className="inline-flex overflow-hidden rounded-[4px] border-2 border-[#2A2D55] bg-[#0E0F26]"
              >
                {(
                  [
                    { id: "all", label: "All" },
                    { id: "Male", label: "Male" },
                    { id: "Female", label: "Female" },
                  ] as const
                ).map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setGenderFilter(g.id)}
                    aria-pressed={genderFilter === g.id}
                    className={`font-pixel px-2.5 py-1 text-[8.5px] uppercase transition ${
                      genderFilter === g.id
                        ? "bg-[#E96C2F] text-[#131313]"
                        : "text-[#A6A9C8] hover:bg-[#181A3A] hover:text-[#F1F1F7]"
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
            </div>
            <PixelSelect
              ariaLabel="Compare Voice"
              value={selectedSpeaker}
              onChange={setSelectedSpeaker}
              options={voiceOptions}
              searchable
              placeholder="No voices match this filter"
            />
          </div>

          <p className="rounded-[4px] border border-[#2A2D55] bg-[#181A3A] px-3 py-2 text-[11px] text-[#A6A9C8]">
            {supportsTags
              ? "Emotion & sound tags are sent on bulbul:v4-pro."
              : `Tags are automatically stripped on ${selectedModel} so they are never read aloud.`}
            {" "}Your main video export stays untouched.
          </p>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 rounded-b-[6px] border-t-2 border-[#2A2D55] bg-[#1B1C4B] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="pixel-btn-sec px-4 py-1.5 text-xs"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={running || !selectedSpeaker}
            onClick={handleSubmit}
            className="pixel-btn-pri flex items-center gap-1.5 px-4 py-1.5 text-xs disabled:opacity-50"
          >
            {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GitCompare className="h-3.5 w-3.5" />}
            Generate Compare
          </button>
        </div>
      </div>
    </div>
  );
}

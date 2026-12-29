import { useEffect, useMemo, useState } from "react";
import { GitCompare, Loader2, X } from "lucide-react";
import { useI18n } from "../i18n";
import type { ConfigCatalog, Segment, SpeakerOption, VoiceModel } from "../types";
import { Modal } from "./Modal";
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
  isLiveMode?: boolean;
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
  isLiveMode = false,
  onClose,
  onRunCompare,
}: ABCompareModalProps) {
  const { t } = useI18n();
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

  // Reset stale Male/Female filter when a language/model only has ungendered voices (e.g. Flash-only Odia/Malayalam)
  useEffect(() => {
    if (genderFilter === "all" || selectedModel === "bulbul:v3") return;
    const compatNative = allSpeakers.filter(
      (sp) => sp.lang === selectedLang && speakerModels(sp).includes(modelKey)
    );
    if (compatNative.length > 0 && !compatNative.some((sp) => sp.gender === genderFilter)) {
      setGenderFilter("all");
    }
  }, [allSpeakers, selectedLang, selectedModel, modelKey, genderFilter]);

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
    <Modal ariaLabel="A/B Compare Settings" onClose={onClose} maxWidthClass="max-w-lg" allowOverflowVisible>
      <div className="overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between rounded-t-[6px] border-b border-hair/[0.09] bg-chrome px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-hair/[0.10] bg-sig-ind">
              <GitCompare className="h-4 w-4 text-sig-on-ind" />
            </div>
            <div>
              <div className="font-mono-num text-[11px] uppercase text-sig-am-ink">
                {t("ab.kicker")}
              </div>
              <h3 className="text-sm font-bold text-ink">{t("ab.title")}</h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close A/B Compare"
            className="rounded-lg border border-hair/[0.09] bg-canvas p-1 text-mute hover:border-hair/[0.10] hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 p-5">
          <div className="rounded-lg border border-hair/[0.09] bg-canvas px-3 py-2 text-xs text-mute">
            <div className="font-mono-num mb-1 text-[11px] font-semibold uppercase tracking-wide text-sig-ind-ink">
              Comparing against current take ({mainModel} · {segment.speaker_id})
            </div>
            <p dir="auto" className="truncate text-ink">{segment.dub_text}</p>
          </div>

          {err && (
            <div className="rounded-lg border border-sig-no bg-sig-no/10 px-3 py-2 text-xs text-sig-no-ink">
              {err}
            </div>
          )}

          {/* Step 1: Model */}
          <div className="space-y-1">
            <span className="font-mono-num text-[11px] uppercase text-sig-am-ink">{t("ab.step1")}</span>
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
                    className={`font-mono-num rounded-lg border px-2.5 py-2 text-center text-[11px] font-bold transition ${
                      active
                        ? m === "bulbul:v4-pro"
                          ? "border-sig-or bg-sig-or/[0.14] text-sig-am-ink"
                          : m === "bulbul:v4-flash"
                          ? "border-sig-ind bg-sig-ind/[0.12] text-sig-ind-soft"
                          : "border-sig-ok bg-sig-ok/10 text-sig-ok-ink"
                        : "border-hair/[0.09] bg-inset text-mute hover:border-hair/[0.14]"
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
            <span className="font-mono-num text-[11px] uppercase text-sig-am-ink">{t("ab.step2")}</span>
            <PixelSelect
              ariaLabel="Compare Language"
              value={selectedLang}
              onChange={setSelectedLang}
              options={langOptions}
            />
          </div>

          {/* Step 3: Gender Filter + Voice Name */}
          <div className="space-y-2">
            <span className="font-mono-num text-[11px] uppercase text-sig-am-ink">
              {t("ab.step3")}
            </span>
            <div
              role="group"
              aria-label={t("config.voiceGender")}
              className="grid grid-cols-3 gap-2"
            >
              {(
                [
                  { id: "all", label: t("config.allVoices") },
                  { id: "Male", label: t("config.male") },
                  { id: "Female", label: t("config.female") },
                ] as const
              ).map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => setGenderFilter(g.id)}
                  aria-pressed={genderFilter === g.id}
                  className={`rounded-lg border px-3 py-2 text-center text-xs font-bold transition ${
                    genderFilter === g.id
                      ? "border-sig-or bg-sig-or text-sig-on-or"
                      : "border-hair/[0.09] bg-inset text-ink/80 hover:border-hair/[0.14] hover:text-ink"
                  }`}
                >
                  {g.label}
                </button>
              ))}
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

          <p className="rounded-lg border border-hair/[0.09] bg-inset px-3 py-2 text-xs text-mute">
            {supportsTags
              ? "Emotion & sound tags are sent on bulbul:v4-pro."
              : `Tags are automatically stripped on ${selectedModel} so they are never read aloud.`}
            {" "}Your main video export stays untouched.
          </p>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 rounded-b-[6px] border-t border-hair/[0.09] bg-chrome px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="studio-btn studio-btn-ghost px-4 py-1.5 text-xs"
          >
            {t("ab.cancel")}
          </button>
          <button
            type="button"
            disabled={running || !selectedSpeaker}
            onClick={handleSubmit}
            className="studio-btn studio-btn-primary flex items-center gap-1.5 px-4 py-1.5 text-xs disabled:opacity-50"
          >
            {running ? <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" /> : <GitCompare className="h-3.5 w-3.5" />}
            <span>{t("ab.generate")}</span>
            <span className="font-mono-num rounded border border-current/25 px-1.5 py-0.5 text-[11px] leading-none">
              {isLiveMode ? "LIVE" : "0 cr"}
            </span>
          </button>
        </div>
      </div>
    </Modal>
  );
}

import { useEffect, useMemo, useState } from "react";
import { ChevronRight, Cpu, Globe2, Loader2, Music2, RefreshCw, Users } from "lucide-react";
import { useI18n } from "../i18n";
import type { ConfigCatalog, SpeakerOption, VoiceModel } from "../types";
import {
  getSpeakerModels as speakerModels,
  makeVoiceComposite as makeOptionValue,
  parseVoiceComposite as parseOptionValue,
} from "../utils/speakers";
import { PixelSelect, type PixelSelectBadge, type PixelSelectOption } from "./PixelSelect";

type GenderFilter = "all" | "Male" | "Female";

interface DubConfigBarProps {
  catalog: ConfigCatalog | null;
  targetLang: string;
  dubStyle: string;
  speakerId: string;
  ttsModel: string;
  numSpeakers?: number;
  onNumSpeakersChange?: (n: number) => void;
  projectStatus?: string;
  detectedSpeakersCount?: number;
  onOpenSpeakers?: () => void;
  preserveStems?: boolean;
  onPreserveStemsChange?: (next: boolean) => void;
  stemSeparatorAvailable?: boolean;
  activeStemDevice?: "gpu" | "cpu";
  publicDemoMode?: boolean;
  stemBusyPct?: number | null;
  stemVolume?: number;
  onStemVolumeChange?: (val: number) => void;
  onOpenSettings?: () => void;
  onTargetLangChange: (val: string) => void;
  onDubStyleChange: (val: string) => void;
  onVoiceChange: (speakerId: string, ttsModel: string) => void;
  compact?: boolean;
  showRedubAction?: boolean;
  hasConfigChanged?: boolean;
  isProcessing?: boolean;
  isLiveMode?: boolean;
  progressPct?: number;
  onRedubVideo?: () => void;
}

const STYLE_LABELS: Record<string, string> = {
  hinglish_creator: "Hinglish Creator",
  natural_hindi: "Natural Spoken",
  formal_explainer: "Formal Explainer",
  regional_colloquial: "Regional Colloquial",
};

const PRO_TOOLTIP = "bulbul:v4-pro — supports emotion & sound tags (<happy>, [LAUGH], etc.), max 500 chars";
const FLASH_TOOLTIP = "bulbul:v4-flash — fast v4 baseline (no emotion/sound tags; tags are automatically stripped)";
const V3_TOOLTIP = "bulbul:v3 — classic multilingual voice across all 11 languages (no emotion/sound tags)";

function buildSingleModelBadges(
  modelId: string,
  sp: SpeakerOption,
  targetLang: string,
  isCrossLingual: boolean
): PixelSelectBadge[] {
  const badges: PixelSelectBadge[] = [];
  if (modelId === "bulbul:v4-pro") {
    badges.push({ text: "PRO", tone: "pro", title: PRO_TOOLTIP });
  } else if (modelId === "bulbul:v4-flash") {
    badges.push({ text: "FLASH", tone: "flash", title: FLASH_TOOLTIP });
  } else {
    badges.push({ text: "V3", tone: "v3", title: V3_TOOLTIP });
  }

  if (sp.lang === "multi") {
    badges.push({
      text: "ALL LANGS",
      tone: "lang",
      title: `Works across all 11 languages incl. ${targetLang}`,
    });
  } else if (isCrossLingual) {
    badges.push({
      text: "CROSS-LINGUAL",
      tone: "cross",
      title: `Trained natively on ${sp.lang}; passed with language_code=${targetLang}`,
    });
    badges.push({
      text: `${sp.lang} → ${targetLang}`,
      tone: "lang",
      title: `Native language ${sp.lang} speaking ${targetLang}`,
    });
  } else {
    badges.push({ text: sp.lang, tone: "lang", title: `Native ${sp.lang} voice` });
  }

  return badges;
}

export function DubConfigBar({
  catalog,
  targetLang,
  dubStyle,
  speakerId,
  ttsModel,
  numSpeakers = 1,
  onNumSpeakersChange,
  projectStatus,
  detectedSpeakersCount = 0,
  onOpenSpeakers,
  preserveStems = true,
  onPreserveStemsChange,
  stemSeparatorAvailable = true,
  activeStemDevice = "cpu",
  stemBusyPct = null,
  stemVolume = 0.5,
  publicDemoMode = false,
  onStemVolumeChange,
  onOpenSettings,
  onTargetLangChange,
  onDubStyleChange,
  onVoiceChange,
  compact = false,
  showRedubAction = false,
  hasConfigChanged = false,
  isProcessing = false,
  isLiveMode = false,
  progressPct = 0,
  onRedubVideo,
}: DubConfigBarProps) {
  const { t } = useI18n();
  const [showCrossLingual, setShowCrossLingual] = useState(false);
  const [genderFilter, setGenderFilter] = useState<GenderFilter>("all");
  const [genderNotice, setGenderNotice] = useState<string | null>(null);

  const enabledModelIds = useMemo(
    () =>
      catalog?.enabled_tts_models && catalog.enabled_tts_models.length > 0
        ? catalog.enabled_tts_models
        : ["bulbul:v4-pro", "bulbul:v4-flash", "bulbul:v3"],
    [catalog?.enabled_tts_models]
  );

  const proEnabled = enabledModelIds.includes("bulbul:v4-pro");
  const flashEnabled = enabledModelIds.includes("bulbul:v4-flash");
  const v3Enabled = enabledModelIds.includes("bulbul:v3");

  const langOptions = useMemo(
    () =>
      (catalog?.languages ?? [{ code: "hi-IN", name: "Hindi" }]).map((l) => ({
        value: l.code,
        label: l.name,
        badge: l.code,
      })),
    [catalog?.languages]
  );

  const targetLangName =
    (catalog?.languages ?? []).find((l) => l.code === targetLang)?.name || targetLang;

  const styleOptions = useMemo(
    () =>
      (
        catalog?.styles ?? [
          { id: "hinglish_creator", description: "Code-mixed creator energy" },
        ]
      ).map((s) => ({
        value: s.id,
        label:
          s.id === "hinglish_creator"
            ? targetLang === "hi-IN"
              ? t("config.style.hinglish_creator")
              : targetLang === "en-IN"
              ? "Conversational Creator"
              : `${targetLangName} Creator (Code-Mix)`
            : s.id === "natural_hindi"
            ? t("config.style.natural_hindi")
            : s.id === "formal_explainer"
            ? t("config.style.formal_explainer")
            : s.id === "regional_colloquial"
            ? t("config.style.regional_colloquial")
            : STYLE_LABELS[s.id] ?? s.id.replace(/_/g, " "),
        hint:
          s.id === "hinglish_creator"
            ? targetLang === "hi-IN"
              ? s.description
              : targetLang === "en-IN"
              ? "Natural spoken Indian-English creator vibe"
              : `Natural ${targetLangName} + English tech/brand words (creator vibe)`
            : s.description,
      })),
    [catalog?.styles, targetLang, targetLangName, t]
  );

  const catalogSpeakers = useMemo(() => catalog?.speakers ?? [], [catalog?.speakers]);
  const { nativePro, nativeFlash, crossPro, crossFlash, v3List } = useMemo(() => {
    const filtered = catalogSpeakers.filter(
      (sp) => genderFilter === "all" || sp.gender === genderFilter
    );
    const v4 = filtered.filter((sp) => sp.lang !== "multi");
    const nV4 = v4.filter((sp) => sp.lang === targetLang);
    const cV4 = v4.filter((sp) => sp.lang !== targetLang);
    return {
      nativePro: proEnabled ? nV4.filter((sp) => speakerModels(sp).includes("pro")) : [],
      nativeFlash: flashEnabled ? nV4.filter((sp) => speakerModels(sp).includes("flash")) : [],
      crossPro: proEnabled ? cV4.filter((sp) => speakerModels(sp).includes("pro")) : [],
      crossFlash: flashEnabled ? cV4.filter((sp) => speakerModels(sp).includes("flash")) : [],
      v3List: v3Enabled ? filtered.filter((sp) => speakerModels(sp).includes("v3")) : [],
    };
  }, [catalogSpeakers, genderFilter, targetLang, proEnabled, flashEnabled, v3Enabled]);

  const hasNativeV4 = nativePro.length > 0 || nativeFlash.length > 0;
  const hasAnyV4Enabled = proEnabled || flashEnabled;
  const selectedSpeaker = catalogSpeakers.find((sp) => sp.id === speakerId);
  const selectedIsCross = Boolean(
    selectedSpeaker && selectedSpeaker.lang !== "multi" && selectedSpeaker.lang !== targetLang
  );

  // Auto-collapse cross-lingual section when switching to a language with native v4 voices
  useEffect(() => {
    if (hasNativeV4 && !selectedIsCross) {
      setShowCrossLingual(false);
    }
  }, [targetLang, hasNativeV4, selectedIsCross]);

  // Don't hide ungendered native voices (e.g. Dec 2026 Flash-only Odia/Malayalam/Telugu/Kannada/Tamil)
  // when a stale Male/Female filter carried over from another language.
  useEffect(() => {
    if (genderFilter === "all") return;
    const allNative = catalogSpeakers.filter((sp) => sp.lang === targetLang);
    const hasGenderedNative = allNative.some((sp) => sp.gender === genderFilter);
    if (allNative.length > 0 && !hasGenderedNative) {
      setGenderFilter("all");
    }
  }, [targetLang, catalogSpeakers, genderFilter]);

  const effectiveShowCross = hasAnyV4Enabled && (!hasNativeV4 || showCrossLingual);

  const toOption = (
    sp: SpeakerOption,
    modelId: string,
    isCross: boolean,
    group: string
  ): PixelSelectOption => {
    const isPro = modelId === "bulbul:v4-pro";
    const isV3 = modelId === "bulbul:v3";
    const badges = buildSingleModelBadges(modelId, sp, targetLang, isCross);
    if (sp.gender) {
      badges.push({
        text: sp.gender === "Male" ? "M" : "F",
        tone: "lang",
        title: `${sp.gender} voice`,
      });
    }
    return {
      value: makeOptionValue(modelId, sp.id),
      label: sp.label,
      group,
      badges,
      title: isPro ? PRO_TOOLTIP : isV3 ? V3_TOOLTIP : FLASH_TOOLTIP,
      hint: isPro
        ? isCross
          ? `${sp.use_case} · Multilingual bulbul:v4-pro (${sp.lang} → ${targetLang}) · Tags ON`
          : `${sp.use_case} · bulbul:v4-pro · Supports <emotion> & [SOUND] tags`
        : isV3
        ? `bulbul:v3 · Multilingual (${targetLang}) · No emotion/sound tags`
        : isCross
        ? `${sp.use_case} · Multilingual bulbul:v4-flash (${sp.lang} → ${targetLang}) · No tags`
        : `${sp.use_case} · bulbul:v4-flash · Fast baseline (no emotion/sound tags)`,
    };
  };

  // Strictly separate PRO, FLASH, and V3 sections so users explicitly choose model + voice!
  const speakerOptions: PixelSelectOption[] = [
    ...nativePro.map((sp) =>
      toOption(sp, "bulbul:v4-pro", false, `Native ${targetLang} · bulbul:v4-pro (${nativePro.length})`)
    ),
    ...nativeFlash.map((sp) =>
      toOption(sp, "bulbul:v4-flash", false, `Native ${targetLang} · bulbul:v4-flash (${nativeFlash.length})`)
    ),
    ...v3List.map((sp) =>
      toOption(sp, "bulbul:v3", false, `Classic bulbul:v3 multilingual (${v3List.length})`)
    ),
    ...(effectiveShowCross
      ? [
          ...crossPro.map((sp) =>
            toOption(sp, "bulbul:v4-pro", true, `Cross-lingual · bulbul:v4-pro (${crossPro.length})`)
          ),
          ...crossFlash.map((sp) =>
            toOption(sp, "bulbul:v4-flash", true, `Cross-lingual · bulbul:v4-flash (${crossFlash.length})`)
          ),
        ]
      : []),
  ];

  const activeCompositeValue = makeOptionValue(ttsModel, speakerId);
  const crossCount = crossPro.length + crossFlash.length;

  const catalogLoading = !catalog;
  const fallbackNote =
    !catalogLoading && hasAnyV4Enabled && !hasNativeV4 ? (
      <div className="flex items-start gap-1.5">
        <Globe2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sig-am-ink" />
        <span>
          {t("config.noNativeV4", { lang: targetLang })}
          {v3List.length > 0 ? t("config.orClassicV3") : "."}
        </span>
      </div>
    ) : undefined;

  const crossToggleFooter =
    hasAnyV4Enabled && hasNativeV4 && crossCount > 0 ? (
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setShowCrossLingual((v) => !v);
        }}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${
          showCrossLingual
            ? "border-sig-ok/70 bg-sig-ok/10 text-sig-ok-ink"
            : "border-hair/[0.09] bg-inset text-mute hover:border-sig-am hover:text-sig-am-ink"
        }`}
      >
        <span className="flex items-center gap-1.5">
          <Globe2 className="h-3.5 w-3.5" />
          {t("config.showCross")}
        </span>
        <span className="font-mono-num text-[11px] uppercase">
          {showCrossLingual ? "ON" : `+${crossCount}`}
        </span>
      </button>
    ) : undefined;

  // Clear stale gender notice on language or voice change
  useEffect(() => {
    setGenderNotice(null);
  }, [targetLang, speakerId, ttsModel]);

  const handleGenderClick = (next: GenderFilter) => {
    setGenderFilter(next);
    setGenderNotice(null);
    if (next === "all") return;
    const current = catalogSpeakers.find((sp) => sp.id === speakerId);
    if (current && current.gender === next) return;
    const modelKey: VoiceModel =
      ttsModel === "bulbul:v4-pro" ? "pro" : ttsModel === "bulbul:v4-flash" ? "flash" : "v3";
    const pool = catalogSpeakers.filter(
      (sp) => sp.gender === next && speakerModels(sp).includes(modelKey)
    );
    const sameLang = pool.find((sp) => sp.lang === targetLang || sp.lang === "multi");
    if (sameLang) {
      onVoiceChange(sameLang.id, ttsModel);
    } else if (pool.length > 0) {
      setGenderNotice(`No native ${next.toLowerCase()} voice in ${targetLang} for ${ttsModel}. Open Voice to pick a cross-lingual option.`);
    }
  };

  return (
    <section
      aria-label="Dubbing configuration"
      className={`studio-card mx-auto transition ${
        hasConfigChanged && showRedubAction
          ? "border-sig-or/60 bg-inset"
          : ""
      } ${compact ? "mb-3 px-3.5 py-3" : "max-w-5xl px-4 py-3.5"}`}
    >
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 md:items-end lg:gap-4">
        {/* 1. Target Language */}
        <div className={`min-w-0 flex flex-col gap-1.5 ${isProcessing ? "opacity-65" : ""}`}>
          <div className="flex h-6 items-center">
            <span className="text-[11px] font-medium text-mute">
              {t("config.targetLang")}
            </span>
          </div>
          <PixelSelect
            ariaLabel={t("config.targetLang")}
            value={targetLang}
            options={langOptions}
            onChange={onTargetLangChange}
            disabled={isProcessing}
          />
        </div>

        {/* 2. Localization Style */}
        <div className={`min-w-0 flex flex-col gap-1.5 ${isProcessing ? "opacity-65" : ""}`}>
          <div className="flex h-6 items-center">
            <span className="text-[11px] font-medium text-mute">
              {t("config.style")}
            </span>
          </div>
          <PixelSelect
            ariaLabel={t("config.style")}
            value={dubStyle}
            options={styleOptions}
            onChange={onDubStyleChange}
            menuMinWidth={290}
            disabled={isProcessing}
          />
        </div>

        {/* 3. Voice & Model (solo) OR Per-Speaker hint/button (multi-speaker, since genders differ) */}
        {numSpeakers > 1 && onNumSpeakersChange ? (
          <div className={`min-w-0 flex flex-col gap-1.5 ${isProcessing ? "opacity-65" : ""}`}>
            <div className="flex h-6 items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-medium text-mute">
                <span>Voices &amp; Genders</span>
                <span className="font-mono-num rounded bg-sig-am/[0.12] px-1.5 py-px text-[11px] text-sig-am-ink">
                  Per speaker
                </span>
              </span>
            </div>
            {onOpenSpeakers &&
            ((projectStatus === "completed" && detectedSpeakersCount > 1) ||
              (projectStatus === "awaiting_voices" && detectedSpeakersCount > 0)) ? (
              <button
                type="button"
                disabled={isProcessing}
                onClick={onOpenSpeakers}
                className={`flex h-9 w-full items-center justify-between gap-2 rounded-lg border px-3 text-xs font-semibold transition disabled:cursor-not-allowed ${
                  projectStatus === "awaiting_voices"
                    ? "border-sig-am/50 bg-sig-am/[0.12] text-sig-am-ink hover:bg-sig-am/[0.18]"
                    : "border-hair/[0.09] bg-inset text-ink hover:border-hair/[0.18] hover:bg-elevated"
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Users className="h-3.5 w-3.5 shrink-0 text-sig-am-ink" />
                  <span className="truncate">
                    Assign {detectedSpeakersCount}{" "}
                    {detectedSpeakersCount === 1 ? "speaker voice" : "speaker voices"}
                  </span>
                </span>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-75 rtl:rotate-180" />
              </button>
            ) : (
              <div
                title="Each detected speaker gets their own gender filter and voice picker after diarization finishes."
                className="flex h-9 w-full items-center gap-2 rounded-lg border border-hair/[0.08] bg-canvas px-3 text-xs text-mute"
              >
                <Users className="h-3.5 w-3.5 shrink-0 text-sig-am-ink/80" />
                <span className="truncate">Pick voice &amp; gender per speaker after detection</span>
              </div>
            )}
          </div>
        ) : (
        <div className={`min-w-0 flex flex-col gap-1.5 ${isProcessing ? "opacity-65" : ""}`}>
          <div className="flex h-6 items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[11px] font-medium text-mute">
              <span>{t("config.voiceModel")}</span>
              {!catalogLoading && (
                <span
                  title={
                    speakerOptions.length === 1
                      ? t("config.matchingVoiceOne")
                      : t("config.matchingVoices", { count: speakerOptions.length })
                  }
                  className="font-mono-num rounded bg-hair/[0.06] px-1.5 py-px text-[11px] text-ink-2"
                >
                  {speakerOptions.length}
                </span>
              )}
              {genderFilter !== "all" && (
                <span className="font-mono-num rounded bg-sig-ind/15 px-1.5 py-px text-[11px] text-sig-ind-soft">
                  {genderFilter === "Male" ? "M" : "F"}
                </span>
              )}
            </span>
          </div>

          <PixelSelect
            ariaLabel={t("config.voiceModel")}
            value={activeCompositeValue}
            options={speakerOptions}
            disabled={isProcessing}
            onChange={(raw) => {
              const { modelId, speakerId: nextSpeaker } = parseOptionValue(raw);
              onVoiceChange(nextSpeaker, modelId);
            }}
            placeholder={catalogLoading ? t("config.loadingVoices") : t("config.selectVoice")}
            searchable={speakerOptions.length > 4 || genderFilter !== "all"}
            searchPlaceholder="Search voices..."
            align="right"
            menuMinWidth={430}
            menuMaxHeight={440}
            headerControls={
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="group"
                  aria-label={t("config.voiceGender")}
                  data-index={genderFilter === "Male" ? "1" : genderFilter === "Female" ? "2" : "0"}
                  className="seg-switch seg-switch-3 h-8"
                >
                  <span aria-hidden="true" className="seg-switch-thumb" />
                  {(
                    [
                      { id: "all", label: "All", title: t("config.allVoices") },
                      { id: "Male", label: "Male", title: t("config.male") },
                      { id: "Female", label: "Female", title: t("config.female") },
                    ] as const
                  ).map((g) => {
                    const active = genderFilter === g.id;
                    return (
                      <button
                        key={g.id}
                        type="button"
                        disabled={isProcessing}
                        title={g.title}
                        onClick={() => handleGenderClick(g.id)}
                        aria-pressed={active}
                        className={`relative z-10 h-6 whitespace-nowrap rounded-md px-3 text-[11px] font-semibold transition-colors duration-200 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sig-ind disabled:cursor-not-allowed ${
                          active
                            ? "text-ink"
                            : "text-mute hover:text-ink-2"
                        }`}
                      >
                        {g.label}
                      </button>
                    );
                  })}
                </div>
                {!catalogLoading && (
                  <span className="font-mono-num text-[11px] text-mute">
                    {speakerOptions.length === 1
                      ? t("config.matchingVoiceOne")
                      : t("config.matchingVoices", { count: speakerOptions.length })}
                  </span>
                )}
              </div>
            }
            headerBanner={fallbackNote}
            footer={crossToggleFooter}
          />
        </div>
        )}

        {/* 3.5 Speakers Selector + Re-Dub Action (wraps cleanly on tablet widths like 768px) */}
        {(onNumSpeakersChange || (showRedubAction && onRedubVideo)) && (
          <div className="flex flex-wrap items-end gap-3 xl:flex-nowrap">
            {onNumSpeakersChange && (
              <div className={`flex min-w-0 flex-col gap-1.5 ${showRedubAction && onRedubVideo ? "shrink-0" : "flex-1"} ${isProcessing ? "opacity-65" : ""}`}>
                <div className="flex h-6 items-center">
                  <span className="text-[11px] font-medium text-mute">Speakers</span>
                </div>
                <div
                  role="group"
                  aria-label="Number of speakers"
                  className="inline-flex h-9 items-center rounded-lg border border-hair/[0.09] bg-canvas p-1"
                >
                  {[1, 2, 3, 4].map((n) => {
                    const active = numSpeakers === n;
                    return (
                      <button
                        key={n}
                        type="button"
                        disabled={isProcessing}
                        aria-pressed={active}
                        onClick={() => onNumSpeakersChange(n)}
                        title={
                          n === 1
                            ? "Single speaker (fast default flow)"
                            : `Detect up to ${n} speakers via Batch diarization & assign voices`
                        }
                        className={`font-mono-num h-7 min-w-[34px] rounded-md px-2 text-[11px] font-semibold transition-colors duration-150 disabled:cursor-not-allowed ${
                          active
                            ? "bg-elevated text-ink shadow-sm"
                            : "text-mute hover:text-ink-2"
                        }`}
                      >
                        {n}P
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 4. Calm Action CTA with subtle progress fill when running */}
            {showRedubAction && onRedubVideo && (
              <button
                type="button"
                disabled={isProcessing}
                onClick={onRedubVideo}
                className={`studio-btn relative flex h-9 min-w-[140px] flex-1 items-center justify-center gap-2 overflow-hidden whitespace-nowrap px-4 text-xs font-semibold ${
                  isProcessing
                    ? "cursor-wait border border-sig-or/35 bg-inset text-ink-2"
                    : hasConfigChanged
                    ? "studio-btn-primary shadow-sm"
                    : "studio-btn-secondary"
                }`}
                title={
                  hasConfigChanged
                    ? "Re-dub this entire video with updated settings (uses API credits in LIVE mode)"
                    : "Re-dub this video with current settings"
                }
              >
                {isProcessing && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 start-0 bg-sig-or/[0.18] transition-[width] duration-300"
                    style={{ width: `${Math.min(100, Math.max(0, progressPct))}%` }}
                  />
                )}
                <span className="relative z-10 flex items-center gap-2">
                  {isProcessing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 text-sig-am-ink motion-safe:animate-spin" />
                      <span>{t("config.redubbing", { pct: progressPct })}</span>
                    </>
                  ) : (
                    <>
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>{hasConfigChanged ? t("config.redubVideo") : t("config.redub")}</span>
                      <span className="font-mono-num rounded border border-current/25 px-1.5 py-0.5 text-[11px] leading-none">
                        {isLiveMode ? "LIVE" : "0 cr"}
                      </span>
                    </>
                  )}
                </span>
              </button>
            )}
          </div>
        )}
      </div>

      {genderNotice && (
        <div
          role="status"
          aria-live="polite"
          className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-sig-am/30 bg-sig-am/10 px-3 py-1.5 text-xs text-sig-am-ink"
        >
          <Globe2 className="h-3.5 w-3.5 shrink-0" />
          <span>{genderNotice}</span>
        </div>
      )}

      {onPreserveStemsChange && (() => {
        const stemsUnavailable = stemSeparatorAvailable === false;
        const effectivePreserveStems = stemsUnavailable ? false : preserveStems;
        const stemBusy = !stemsUnavailable && stemBusyPct !== null && stemBusyPct !== undefined;
        const clampedPct = Math.min(100, Math.max(0, Math.round(stemBusyPct ?? 0)));
        const controlsLocked = isProcessing || stemBusy || stemsUnavailable;
        const effectiveStemVol = stemVolume ?? 0.5;
        return (
          <div
            aria-busy={stemBusy || undefined}
            className={`relative mt-3 flex flex-wrap items-center justify-between gap-3 overflow-hidden rounded-xl border px-4 py-3 transition ${
              isProcessing || stemBusy ? "cursor-wait" : ""
            } ${
              isProcessing && !stemBusy ? "opacity-65" : ""
            } ${
              stemBusy
                ? "border-sig-or/45 bg-inset"
                : stemsUnavailable
                ? "border-sig-am/25 bg-canvas/70"
                : effectivePreserveStems
                ? "border-sig-ok/35 bg-sig-ok/[0.06] hover:border-sig-ok/50 hover:bg-sig-ok/[0.08]"
                : "border-hair/[0.09] bg-canvas/70 hover:border-hair/[0.18] hover:bg-inset/60"
            }`}
          >
            {stemBusy && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 bg-sig-or/[0.10] transition-opacity duration-200"
              />
            )}

            <div className="relative z-10 flex min-w-0 items-center gap-3">
              <div
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition ${
                  stemBusy
                    ? "border-sig-or/40 bg-sig-or/[0.14] text-sig-am-ink"
                    : stemsUnavailable
                    ? "border-sig-am/30 bg-sig-am/[0.10] text-sig-am-ink"
                    : effectivePreserveStems
                    ? "border-sig-ok/35 bg-sig-ok/[0.12] text-sig-ok-ink"
                    : "border-hair/[0.09] bg-inset text-mute"
                }`}
              >
                {stemBusy ? (
                  <Loader2 className="h-4 w-4 motion-safe:animate-spin" />
                ) : (
                  <Music2 className="h-4 w-4" />
                )}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-semibold text-ink">
                    Preserve Original Background
                  </span>
                  {stemsUnavailable ? (
                    <span
                      title="AI stem weights are not installed on this CPU-only host (disabled to prevent center-panned vocal bleed)"
                      className="font-mono-num rounded bg-sig-am/[0.14] px-1.5 py-0.5 text-[11px] font-semibold uppercase text-sig-am-ink"
                    >
                      CPU-only · Unavailable
                    </span>
                  ) : (
                    <span className="font-mono-num rounded bg-sig-ind/[0.12] px-1.5 py-0.5 text-[11px] font-semibold uppercase text-sig-ind-soft">
                      AI Stems
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={isProcessing}
                    onClick={() => onOpenSettings?.()}
                    title={
                      stemsUnavailable
                        ? "View local stem separation setup (requirements-ml.txt) in Settings"
                        : "Switch stem separation GPU / CPU compute in Settings"
                    }
                    className="font-mono-num inline-flex min-h-[32px] items-center gap-1 rounded-md border border-mute/35 bg-inset px-2 py-0.5 text-[11px] font-semibold uppercase text-ink transition hover:border-sig-ind/60 hover:bg-elevated disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[24px]"
                  >
                    <Cpu className="h-3 w-3 text-mute" />
                    <span>{activeStemDevice}</span>
                  </button>
                </div>
                <p
                  role={stemBusy ? "status" : undefined}
                  aria-live={stemBusy ? "polite" : undefined}
                  className="mt-0.5 text-xs text-mute"
                >
                  {stemsUnavailable ? (
                    publicDemoMode
                      ? "Unavailable on this shared CPU server — original music stays muted to keep dubbed vocals clean. See Settings for local GPU setup."
                      : "AI stem packages aren't installed or mounted in this Python environment — original music stays muted. See Settings for local setup & paths."
                  ) : stemBusy ? (
                    clampedPct >= 100
                      ? "Background stems mixed into audio track"
                      : `Separating & mixing background stems (${activeStemDevice.toUpperCase()}) — this runs locally at 0 credits...`
                  ) : effectivePreserveStems ? (
                    "Keeps music & sound effects separated locally (0 credits) & feeds clean vocals to speech recognition"
                  ) : (
                    "Not enabled — outputs dubbed voice only (original music and ambience are muted)"
                  )}
                </p>
              </div>
            </div>

            <div className="relative z-10 flex shrink-0 flex-wrap items-center gap-3">
              {!stemBusy && effectivePreserveStems && projectStatus === "completed" && onStemVolumeChange && (
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    aria-label="Original background stem level"
                    aria-valuetext={`${Math.round(effectiveStemVol * 100)}% background level`}
                    disabled={isProcessing}
                    min={0.05}
                    max={0.5}
                    step={0.05}
                    value={Math.max(0.05, effectiveStemVol)}
                    onChange={(e) => onStemVolumeChange(Number(e.target.value))}
                    className="studio-range w-24 disabled:opacity-50"
                  />
                  <span className="font-mono-num text-[11px] text-mute">
                    {Math.round(effectiveStemVol * 100)}% bed · auto-duck
                  </span>
                </div>
              )}

              {stemBusy && (
                <span
                  role="status"
                  aria-live="polite"
                  className="font-mono-num inline-flex items-center gap-1.5 rounded-md bg-sig-or/20 px-2.5 py-1 text-xs font-semibold text-sig-am-ink"
                >
                  {clampedPct >= 100 ? (
                    "Done"
                  ) : (
                    <>
                      <span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-sig-am-ink border-t-transparent motion-safe:animate-spin" />
                      {stemBusyPct !== null && stemBusyPct > 0 ? `${clampedPct}%` : "Working…"}
                    </>
                  )}
                </span>
              )}

              <button
                type="button"
                role="switch"
                aria-label="Preserve Original Background"
                aria-checked={effectivePreserveStems}
                aria-busy={stemBusy || undefined}
                disabled={controlsLocked}
                title={
                  stemsUnavailable
                    ? "Unavailable on CPU-only host — see Settings for local GPU setup"
                    : undefined
                }
                onClick={() => {
                  if (!controlsLocked) onPreserveStemsChange(!effectivePreserveStems);
                }}
                className={`flex min-h-[28px] items-center gap-2.5 rounded-lg p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind ${
                  stemsUnavailable
                    ? "cursor-not-allowed opacity-60"
                    : "disabled:cursor-wait"
                }`}
              >
                <span
                  className={`font-mono-num text-[11px] font-semibold uppercase tracking-wide ${
                    stemsUnavailable
                      ? "text-sig-am-ink"
                      : effectivePreserveStems
                      ? "text-sig-ok-ink"
                      : "text-mute"
                  }`}
                >
                  {stemsUnavailable ? "LOCKED OFF" : effectivePreserveStems ? "ON" : "OFF"}
                </span>
                <span
                  aria-hidden="true"
                  data-on={effectivePreserveStems ? "true" : "false"}
                  data-tone="ok"
                  className="studio-switch studio-switch-lg"
                >
                  <span className="studio-switch-thumb" />
                </span>
              </button>
            </div>
          </div>
        );
      })()}

      {numSpeakers === 1 && !catalogLoading && hasAnyV4Enabled && !hasNativeV4 && (
        <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-sig-am/30 bg-sig-am/10 px-3 py-1.5 text-xs text-sig-am-ink">
          <Globe2 className="h-3.5 w-3.5 shrink-0" />
          <span>
            {t("config.noNativeV4", { lang: targetLang })}
            {v3List.length > 0 ? t("config.orClassicV3") : "."}
          </span>
        </div>
      )}
    </section>
  );
}

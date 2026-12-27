import type { ConfigCatalog, SpeakerOption, VoiceModel } from "../types";
import type { PixelSelectBadge, PixelSelectOption } from "../components/PixelSelect";

export interface SpeakerBadgeStyle {
  short: string;
  label: string;
  pillCls: string;
  dotCls: string;
  accentHex: string;
}

const SPEAKER_STYLES: SpeakerBadgeStyle[] = [
  {
    short: "S1",
    label: "Speaker 1",
    pillCls: "border-[#8196F8]/35 bg-[#8196F8]/[0.12] text-[#A8B8FF]",
    dotCls: "bg-[#8196F8]",
    accentHex: "#8196F8",
  },
  {
    short: "S2",
    label: "Speaker 2",
    pillCls: "border-[#FFB053]/35 bg-[#FFB053]/[0.12] text-[#FFB053]",
    dotCls: "bg-[#FFB053]",
    accentHex: "#FFB053",
  },
  {
    short: "S3",
    label: "Speaker 3",
    pillCls: "border-[#6FD39C]/35 bg-[#6FD39C]/[0.12] text-[#6FD39C]",
    dotCls: "bg-[#6FD39C]",
    accentHex: "#6FD39C",
  },
  {
    short: "S4",
    label: "Speaker 4",
    pillCls: "border-[#FF8A80]/35 bg-[#FF8A80]/[0.12] text-[#FF8A80]",
    dotCls: "bg-[#FF8A80]",
    accentHex: "#FF8A80",
  },
];

export function getSpeakerIndex(label: string | null | undefined): number {
  if (!label) return 0;
  const match = /^speaker_(\d+)$/.exec(label);
  if (!match) return 0;
  const idx = Number.parseInt(match[1], 10);
  if (!Number.isFinite(idx) || idx < 0) return 0;
  return idx % SPEAKER_STYLES.length;
}

export function getSpeakerStyle(label: string | null | undefined): SpeakerBadgeStyle {
  return SPEAKER_STYLES[getSpeakerIndex(label)] ?? SPEAKER_STYLES[0];
}

export function makeVoiceComposite(modelId: string, speakerId: string): string {
  return `${modelId}::${speakerId}`;
}

export function parseVoiceComposite(raw: string): { modelId: string; speakerId: string } {
  const idx = raw.indexOf("::");
  if (idx === -1) return { modelId: "bulbul:v4-pro", speakerId: raw };
  return { modelId: raw.slice(0, idx), speakerId: raw.slice(idx + 2) };
}

export function getSpeakerModels(sp: SpeakerOption): VoiceModel[] {
  return sp.models && sp.models.length > 0 ? sp.models : ["pro", "flash"];
}

function modelIdToKey(modelId: string): VoiceModel {
  if (modelId === "bulbul:v4-pro") return "pro";
  if (modelId === "bulbul:v4-flash") return "flash";
  return "v3";
}

function keyToModelId(key: VoiceModel): string {
  if (key === "pro") return "bulbul:v4-pro";
  if (key === "flash") return "bulbul:v4-flash";
  return "bulbul:v3";
}

export type VoiceGenderFilter = "all" | "Male" | "Female";

export function buildVoiceSelectOptions(
  catalog: ConfigCatalog | null,
  targetLang: string,
  genderFilter: VoiceGenderFilter = "all",
  includeCrossLingual = true
): PixelSelectOption[] {
  const enabledModelIds =
    catalog?.enabled_tts_models && catalog.enabled_tts_models.length > 0
      ? catalog.enabled_tts_models
      : ["bulbul:v4-pro", "bulbul:v4-flash", "bulbul:v3"];
  const proEnabled = enabledModelIds.includes("bulbul:v4-pro");
  const flashEnabled = enabledModelIds.includes("bulbul:v4-flash");
  const v3Enabled = enabledModelIds.includes("bulbul:v3");

  const speakers = (catalog?.speakers ?? []).filter(
    (sp) => genderFilter === "all" || sp.gender === genderFilter
  );
  const v4 = speakers.filter((sp) => sp.lang !== "multi");
  const nativeV4 = v4.filter((sp) => sp.lang === targetLang);
  const crossV4 = v4.filter((sp) => sp.lang !== targetLang);

  const toOpt = (sp: SpeakerOption, modelId: string, isCross: boolean, group: string): PixelSelectOption => {
    const badges: PixelSelectBadge[] = [
      modelId === "bulbul:v4-pro"
        ? { text: "PRO", tone: "pro" }
        : modelId === "bulbul:v4-flash"
        ? { text: "FLASH", tone: "flash" }
        : { text: "V3", tone: "v3" },
    ];
    if (sp.lang === "multi") {
      badges.push({ text: "ALL LANGS", tone: "lang" });
    } else if (isCross) {
      badges.push({ text: `${sp.lang} → ${targetLang}`, tone: "cross" });
    } else {
      badges.push({ text: sp.lang, tone: "lang" });
    }
    if (sp.gender) {
      badges.push({ text: sp.gender === "Male" ? "M" : "F", tone: "lang" });
    }
    return {
      value: makeVoiceComposite(modelId, sp.id),
      label: sp.label,
      group,
      badges,
      hint: sp.use_case,
    };
  };

  const nativePro = proEnabled ? nativeV4.filter((sp) => getSpeakerModels(sp).includes("pro")) : [];
  const nativeFlash = flashEnabled ? nativeV4.filter((sp) => getSpeakerModels(sp).includes("flash")) : [];
  const v3List = v3Enabled ? speakers.filter((sp) => getSpeakerModels(sp).includes("v3")) : [];
  const hasNativeV4 = nativePro.length > 0 || nativeFlash.length > 0;
  const showCross = includeCrossLingual || !hasNativeV4;
  const crossPro = showCross && proEnabled ? crossV4.filter((sp) => getSpeakerModels(sp).includes("pro")) : [];
  const crossFlash = showCross && flashEnabled ? crossV4.filter((sp) => getSpeakerModels(sp).includes("flash")) : [];

  return [
    ...nativePro.map((sp) => toOpt(sp, "bulbul:v4-pro", false, `Native ${targetLang} · bulbul:v4-pro (${nativePro.length})`)),
    ...nativeFlash.map((sp) => toOpt(sp, "bulbul:v4-flash", false, `Native ${targetLang} · bulbul:v4-flash (${nativeFlash.length})`)),
    ...v3List.map((sp) => toOpt(sp, "bulbul:v3", false, `Classic bulbul:v3 multilingual (${v3List.length})`)),
    ...crossPro.map((sp) => toOpt(sp, "bulbul:v4-pro", true, `Cross-lingual · bulbul:v4-pro (${crossPro.length})`)),
    ...crossFlash.map((sp) => toOpt(sp, "bulbul:v4-flash", true, `Cross-lingual · bulbul:v4-flash (${crossFlash.length})`)),
  ];
}

export function pickDistinctDefaultVoices(
  labels: string[],
  catalog: ConfigCatalog | null,
  targetLang: string,
  preferredSpeakerId: string,
  preferredModelId: string,
  existingMap?: Record<string, { speaker_id: string; tts_model: string }>
): Record<string, { speaker_id: string; tts_model: string }> {
  const enabledModelIds =
    catalog?.enabled_tts_models && catalog.enabled_tts_models.length > 0
      ? catalog.enabled_tts_models
      : ["bulbul:v4-pro", "bulbul:v4-flash", "bulbul:v3"];
  const enabledKeys = new Set<VoiceModel>(enabledModelIds.map(modelIdToKey));
  const speakers = catalog?.speakers ?? [];

  const compatible = speakers.filter((sp) => getSpeakerModels(sp).some((k) => enabledKeys.has(k)));
  const native = compatible.filter((sp) => sp.lang === targetLang);
  const multi = compatible.filter((sp) => sp.lang === "multi");
  const cross = compatible.filter((sp) => sp.lang !== targetLang && sp.lang !== "multi");
  const pool = [...native, ...multi, ...cross];

  const chooseModelFor = (sp: SpeakerOption, preferModel: string): string => {
    const models = getSpeakerModels(sp);
    const prefKey = modelIdToKey(preferModel);
    if (models.includes(prefKey) && enabledKeys.has(prefKey)) return preferModel;
    if (models.includes("pro") && enabledKeys.has("pro")) return "bulbul:v4-pro";
    if (models.includes("flash") && enabledKeys.has("flash")) return "bulbul:v4-flash";
    if (models.includes("v3") && enabledKeys.has("v3")) return "bulbul:v3";
    return keyToModelId(models[0] ?? "pro");
  };

  // Interleave male/female voices so defaults naturally contrast across speakers.
  const interleaved: SpeakerOption[] = [];
  const males = pool.filter((s) => s.gender === "Male");
  const females = pool.filter((s) => s.gender === "Female");
  const ungendered = pool.filter((s) => s.gender !== "Male" && s.gender !== "Female");
  const firstPrefObj = pool.find((s) => s.id === preferredSpeakerId);
  const firstList = firstPrefObj?.gender === "Female" ? females : males;
  const secondList = firstPrefObj?.gender === "Female" ? males : females;
  const maxLen = Math.max(firstList.length, secondList.length);
  for (let i = 0; i < maxLen; i++) {
    if (firstList[i]) interleaved.push(firstList[i]);
    if (secondList[i]) interleaved.push(secondList[i]);
  }
  interleaved.push(...ungendered);

  const used = new Set<string>();
  const out: Record<string, { speaker_id: string; tts_model: string }> = {};

  for (let i = 0; i < labels.length; i++) {
    const lbl = labels[i];
    const saved = existingMap?.[lbl];
    if (saved?.speaker_id && saved?.tts_model) {
      out[lbl] = { speaker_id: saved.speaker_id, tts_model: saved.tts_model };
      used.add(saved.speaker_id);
      continue;
    }
    if (i === 0 && preferredSpeakerId) {
      const spObj = pool.find((s) => s.id === preferredSpeakerId);
      const model = spObj ? chooseModelFor(spObj, preferredModelId) : preferredModelId || "bulbul:v4-pro";
      out[lbl] = { speaker_id: preferredSpeakerId, tts_model: model };
      used.add(preferredSpeakerId);
      continue;
    }
    const candidate = interleaved.find((s) => !used.has(s.id)) ?? pool[i % Math.max(1, pool.length)];
    if (candidate) {
      out[lbl] = {
        speaker_id: candidate.id,
        tts_model: chooseModelFor(candidate, preferredModelId),
      };
      used.add(candidate.id);
    } else {
      out[lbl] = {
        speaker_id: preferredSpeakerId || "rehan_hi_social",
        tts_model: preferredModelId || "bulbul:v4-pro",
      };
    }
  }
  return out;
}

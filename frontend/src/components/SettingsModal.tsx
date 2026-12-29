import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  FileDown,
  Folder,
  FolderOpen,
  KeyRound,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Unlock,
  X,
} from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n";
import { useTheme } from "../theme";
import type { ApiKeyVerifyResponse, AppSettings, DirBrowseResponse } from "../types";
import type { TabLayout } from "./ProjectTabBar";
import { PixelIcon } from "./PixelIcon";
import { PixelSelect } from "./PixelSelect";
import { Modal } from "./Modal";

interface SettingsModalProps {
  tabLayout: TabLayout;
  onTabLayoutChange: (layout: TabLayout) => void;
  labMode?: boolean;
  onLabModeChange?: (next: boolean) => void;
  onExportFeedback?: () => void;
  exportingFeedback?: boolean;
  feedbackExported?: boolean;
  onToggleXRay?: () => void;
  xrayOpen?: boolean;
  onClose: () => void;
  onSaved: (updated: AppSettings) => void;
}

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function SettingsModal({
  tabLayout,
  onTabLayoutChange,
  labMode = false,
  onLabModeChange,
  onExportFeedback,
  exportingFeedback = false,
  feedbackExported = false,
  onToggleXRay,
  xrayOpen = false,
  onClose,
  onSaved,
}: SettingsModalProps) {
  const { t } = useI18n();
  const { theme, setTheme } = useTheme();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedOk, setSavedOk] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Editable form state
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [verifyingKey, setVerifyingKey] = useState(false);
  const [verifyResult, setVerifyResult] = useState<ApiKeyVerifyResponse | null>(null);
  const [dryRun, setDryRun] = useState(true);
  const [maxLiveCalls, setMaxLiveCalls] = useState(25);
  const [sttModel, setSttModel] = useState("saaras:v4");
  const [translateModel, setTranslateModel] = useState("sarvam-105b");
  const [emotionEngine, setEmotionEngine] = useState("sarvam-prism");
  const [llmModel, setLlmModel] = useState("sarvam-105b");
  const [baselineModel, setBaselineModel] = useState("bulbul:v4-flash");
  const [enabledTtsModels, setEnabledTtsModels] = useState<string[]>([
    "bulbul:v4-pro",
    "bulbul:v4-flash",
    "bulbul:v3",
  ]);
  const [enableStreaming, setEnableStreaming] = useState(false);
  const [stemDevice, setStemDevice] = useState<"gpu" | "cpu">("cpu");
  const [savingStemDevice, setSavingStemDevice] = useState(false);
  const [stemModelDir, setStemModelDir] = useState("");
  const [stemGpuLibDir, setStemGpuLibDir] = useState("");
  const [browseTarget, setBrowseTarget] = useState<"model" | "gpu_lib" | null>(null);
  const [browseData, setBrowseData] = useState<DirBrowseResponse | null>(null);
  const [browseLoading, setBrowseLoading] = useState(false);
  const [browseErr, setBrowseErr] = useState<string | null>(null);
  const [ttsTimeout, setTtsTimeout] = useState(90);
  const [sttTimeout, setSttTimeout] = useState(60);
  const [llmTimeout, setLlmTimeout] = useState(90);
  const [concurrency, setConcurrency] = useState(3);
  const [maxUploadMb, setMaxUploadMb] = useState(0);
  const [maxDurationSec, setMaxDurationSec] = useState(0);
  const [sessionTtlHours, setSessionTtlHours] = useState(0);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [confirmClearKey, setConfirmClearKey] = useState(false);
  const [capPassword, setCapPassword] = useState("");
  const [showCapPassword, setShowCapPassword] = useState(false);
  const [unlockingCap, setUnlockingCap] = useState(false);
  const [capUnlockErr, setCapUnlockErr] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const savedTimerRef = useRef<number | null>(null);
  const browserRef = useRef<HTMLDivElement>(null);

  const hydrate = (s: AppSettings) => {
    setSettings(s);
    setDryRun(s.dry_run);
    setMaxLiveCalls(s.max_live_api_calls);
    setSttModel(s.sarvam_stt_model);
    setTranslateModel(s.sarvam_translate_model || "sarvam-105b");
    setEmotionEngine(s.sarvam_emotion_engine || "sarvam-prism");
    setLlmModel(s.sarvam_llm_model);
    setBaselineModel(s.sarvam_tts_baseline_model);
    setEnabledTtsModels(
      s.enabled_tts_models && s.enabled_tts_models.length > 0
        ? s.enabled_tts_models
        : ["bulbul:v4-pro", "bulbul:v4-flash", "bulbul:v3"]
    );
    setEnableStreaming(s.enable_pro_streaming);
    setStemDevice(s.stem_device ?? "cpu");
    setStemModelDir(s.stem_model_dir ?? "");
    setStemGpuLibDir(s.stem_gpu_lib_dir ?? "");
    setTtsTimeout(s.sarvam_tts_timeout_sec);
    setSttTimeout(s.sarvam_stt_timeout_sec);
    setLlmTimeout(s.sarvam_llm_timeout_sec);
    setConcurrency(s.tts_max_concurrency);
    setMaxUploadMb(s.max_upload_mb ?? 0);
    setMaxDurationSec(s.max_video_duration_sec ?? 0);
    setSessionTtlHours(s.session_ttl_hours ?? 0);
  };

  const loadSettings = () => {
    setLoading(true);
    setError(null);
    api
      .getSettings()
      .then((s) => {
        if (mountedRef.current) hydrate(s);
      })
      .catch((e) => {
        if (!mountedRef.current) return;
        setSettings(null);
        setError(e instanceof Error ? e.message : "Failed to load settings");
      })
      .finally(() => {
        if (mountedRef.current) setLoading(false);
      });
  };

  useEffect(() => {
    mountedRef.current = true;
    loadSettings();
    return () => {
      mountedRef.current = false;
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
      }
    };
  }, []);

  const openBrowser = async (target: "model" | "gpu_lib", startPath?: string) => {
    setBrowseTarget(target);
    setBrowseErr(null);
    setBrowseLoading(true);
    window.setTimeout(() => {
      browserRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }, 30);
    const seed =
      startPath !== undefined
        ? startPath
        : target === "model"
          ? stemModelDir || settings?.stem_default_model_dir || ""
          : stemGpuLibDir || "";
    try {
      const res = await api.browseDirs(seed || undefined);
      if (mountedRef.current) setBrowseData(res);
    } catch (err) {
      if (mountedRef.current) {
        setBrowseErr(err instanceof Error ? err.message : "Could not browse directory");
      }
    } finally {
      if (mountedRef.current) setBrowseLoading(false);
    }
  };

  const applyBrowsedPath = (path: string) => {
    if (browseTarget === "model") setStemModelDir(path);
    else if (browseTarget === "gpu_lib") setStemGpuLibDir(path);
    setBrowseTarget(null);
    setBrowseData(null);
    setBrowseErr(null);
  };

  const handleStemDeviceChange = async (next: "gpu" | "cpu") => {
    if (savingStemDevice || !settings) return;
    const prev = stemDevice;
    setStemDevice(next);
    setSavingStemDevice(true);
    setError(null);
    try {
      const updated = await api.updateSettings({ stem_device: next });
      hydrate(updated);
      onSaved(updated);
    } catch (err) {
      setStemDevice(prev);
      setError(err instanceof Error ? err.message : "Failed to switch stem compute device");
    } finally {
      setSavingStemDevice(false);
    }
  };

  const toggleEnabledModel = (modelId: string) => {
    setEnabledTtsModels((prev) => {
      if (prev.includes(modelId)) {
        if (prev.length <= 1) return prev;
        return prev.filter((m) => m !== modelId);
      }
      return ["bulbul:v4-pro", "bulbul:v4-flash", "bulbul:v3"].filter(
        (m) => m === modelId || prev.includes(m)
      );
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!Number.isFinite(maxLiveCalls) || maxLiveCalls < 0 || maxLiveCalls > 1000000) {
      setError("Max live API calls must be between 0 and 1,000,000 (0 = hard lock).");
      return;
    }
    if (
      !Number.isFinite(ttsTimeout) || ttsTimeout < 10 || ttsTimeout > 300 ||
      !Number.isFinite(sttTimeout) || sttTimeout < 10 || sttTimeout > 300 ||
      !Number.isFinite(llmTimeout) || llmTimeout < 10 || llmTimeout > 300 ||
      !Number.isFinite(concurrency) || concurrency < 1 || concurrency > 8
    ) {
      setShowAdvanced(true);
      setError("Check Advanced settings: timeouts must be 10–300s and parallelism 1–8.");
      return;
    }
    if (
      !settings?.public_demo_mode &&
      (
        !Number.isFinite(maxUploadMb) || maxUploadMb < 0 || maxUploadMb > 10000 ||
        !Number.isFinite(maxDurationSec) || maxDurationSec < 0 || maxDurationSec > 86400 ||
        !Number.isFinite(sessionTtlHours) || sessionTtlHours < 0 || sessionTtlHours > 8760
      )
    ) {
      setShowAdvanced(true);
      setError("Check Advanced limits: Upload (0–10000 MB), Duration (0–86400 s), Cleanup (0–8760 h).");
      return;
    }
    setSaving(true);
    try {
      const updated = await api.updateSettings({
        sarvam_api_key: apiKeyInput.trim() ? apiKeyInput.trim() : undefined,
        dry_run: dryRun,
        max_live_api_calls: Math.round(Number(maxLiveCalls)),
        sarvam_stt_model: sttModel,
        sarvam_translate_model: translateModel,
        sarvam_emotion_engine: emotionEngine,
        sarvam_llm_model: llmModel,
        sarvam_tts_baseline_model: baselineModel,
        enabled_tts_models: enabledTtsModels,
        enable_pro_streaming: enableStreaming,
        stem_device: stemDevice,
        sarvam_tts_timeout_sec: Number(ttsTimeout),
        sarvam_stt_timeout_sec: Number(sttTimeout),
        sarvam_llm_timeout_sec: Number(llmTimeout),
        tts_max_concurrency: Math.round(Number(concurrency)),
        ...(settings?.public_demo_mode
          ? {}
          : {
              stem_model_dir: stemModelDir.trim(),
              stem_gpu_lib_dir: stemGpuLibDir.trim(),
              max_upload_mb: Math.round(Number(maxUploadMb)),
              max_video_duration_sec: Math.round(Number(maxDurationSec)),
              session_ttl_hours: Math.round(Number(sessionTtlHours)),
            }),
      });
      if (!mountedRef.current) return;
      hydrate(updated);
      setApiKeyInput("");
      setShowKey(false);
      setVerifyResult(null);
      setSavedOk(true);
      onSaved(updated);
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
      }
      savedTimerRef.current = window.setTimeout(() => {
        savedTimerRef.current = null;
        if (mountedRef.current) setSavedOk(false);
      }, 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save settings");
    } finally {
      setSaving(false);
    }
  };

  const handleUnlockCap = async () => {
    const pw = capPassword.trim();
    if (!pw) return;
    setCapUnlockErr(null);
    setUnlockingCap(true);
    try {
      const updated = await api.unlockApiCap(pw);
      hydrate(updated);
      setCapPassword("");
      setShowCapPassword(false);
      onSaved(updated);
    } catch (err) {
      setCapUnlockErr(err instanceof Error ? err.message : "Invalid admin password");
    } finally {
      setUnlockingCap(false);
    }
  };

  const handleLockCap = async () => {
    setCapUnlockErr(null);
    setUnlockingCap(true);
    try {
      const updated = await api.lockApiCap();
      hydrate(updated);
      onSaved(updated);
    } catch (err) {
      setCapUnlockErr(err instanceof Error ? err.message : "Failed to lock cap");
    } finally {
      setUnlockingCap(false);
    }
  };

  const handleVerifyKey = async () => {
    const typed = apiKeyInput.trim();
    if (!typed && !settings?.has_api_key) return;
    setVerifyingKey(true);
    setVerifyResult(null);
    setError(null);
    try {
      const res = await api.verifyApiKey(typed || undefined);
      if (mountedRef.current) setVerifyResult(res);
    } catch (err) {
      if (mountedRef.current) {
        setVerifyResult({
          valid: null,
          status: "error",
          source: typed ? "input" : "saved",
          http_status: null,
          latency_ms: 0,
          message: err instanceof Error ? err.message : "Failed to verify API key.",
        });
      }
    } finally {
      if (mountedRef.current) setVerifyingKey(false);
    }
  };

  const handleClearKey = async () => {
    setError(null);
    setSaving(true);
    try {
      const updated = await api.updateSettings({ clear_api_key: true });
      hydrate(updated);
      setApiKeyInput("");
      setVerifyResult(null);
      onSaved(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to clear key");
    } finally {
      setSaving(false);
    }
  };

  const fmtReset = (sec: number) => {
    if (sec <= 0) return "ready";
    const h = Math.floor(sec / 3600);
    const m = Math.max(h === 0 ? 1 : 0, Math.floor((sec % 3600) / 60));
    return h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
  };

  const usedCount =
    settings?.hosted_quota && settings.hosted_quota.ip_limit > 0
      ? settings.hosted_quota.ip_used
      : settings?.ledger.live_calls ?? 0;

  return (
    <Modal ariaLabel={t("settings.title")} onClose={onClose} maxWidthClass="max-w-xl">
      <form
        onSubmit={handleSave}
        noValidate
        className="flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-[8px]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-hair/[0.08] bg-chrome px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sig-ind/15 text-sig-ind-ink">
              <PixelIcon kind="sliders" className="h-4 w-4" />
            </div>
            <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-ink">
              {t("settings.title")}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-hair/[0.09] bg-inset text-mute transition hover:border-hair/[0.18] hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6">
          {error && (
            <div className="mt-4 rounded-lg border border-sig-no/50 bg-sig-no/10 px-3 py-2 text-xs text-sig-no-ink">
              {error}
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-14 text-xs text-mute">
              <Loader2 className="h-4 w-4 motion-safe:animate-spin text-sig-or-ink" />
              {t("settings.loading")}
            </div>
          ) : !settings ? (
            <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
              <p className="text-xs text-mute">{t("settings.loadFail")}</p>
              <button
                type="button"
                onClick={loadSettings}
                className="studio-btn studio-btn-ghost px-4 py-1.5 text-xs"
              >
                {t("settings.retryLoad")}
              </button>
            </div>
          ) : (
            <div className="divide-y divide-hair/[0.08]">
              {/* Mobile Quick Tools */}
              {(onExportFeedback || onToggleXRay) && (
                <section className="grid grid-cols-2 gap-2.5 py-4 sm:hidden">
                  {onExportFeedback && (
                    <button
                      type="button"
                      onClick={onExportFeedback}
                      disabled={exportingFeedback}
                      className={`studio-btn h-10 w-full px-3 text-xs font-semibold disabled:cursor-wait disabled:opacity-60 ${
                        feedbackExported
                          ? "border border-sig-ok/45 bg-sig-ok/[0.12] text-sig-ok-ink"
                          : "studio-btn-secondary"
                      }`}
                    >
                      {exportingFeedback ? (
                        <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin text-sig-am-ink" />
                      ) : feedbackExported ? (
                        <Check className="h-3.5 w-3.5 text-sig-ok-ink" />
                      ) : (
                        <FileDown className="h-3.5 w-3.5 text-sig-am-ink" />
                      )}
                      <span>{feedbackExported ? t("top.exported") : "Feedback .md"}</span>
                    </button>
                  )}
                  {onToggleXRay && (labMode || xrayOpen) && (
                    <button
                      type="button"
                      onClick={() => {
                        onToggleXRay();
                        onClose();
                      }}
                      className={`studio-btn h-10 w-full px-3 text-xs font-semibold ${
                        xrayOpen
                          ? "border border-sig-am/45 bg-sig-am/[0.12] text-sig-am-ink"
                          : "studio-btn-secondary"
                      }`}
                    >
                      <Activity className={`h-3.5 w-3.5 ${xrayOpen ? "text-sig-am-ink" : "text-sig-ind-ink"}`} />
                      <span>{t("top.xrayShort")}</span>
                    </button>
                  )}
                </section>
              )}

              {/* 1. Account & Mode */}
              <section className="space-y-3.5 py-5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="flex items-center gap-2 text-xs font-semibold text-ink">
                    <KeyRound className="h-3.5 w-3.5 text-mute" />
                    Sarvam API Key
                  </h4>
                  <span
                    className={`shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] font-medium ${
                      settings.has_api_key
                        ? "border border-sig-ok/30 bg-sig-ok/[0.14] text-sig-ok-ink"
                        : "border border-sig-no/30 bg-sig-no/[0.14] text-sig-no-ink"
                    }`}
                  >
                    {settings.has_api_key
                      ? settings.using_shared_key
                        ? "Hosted key active"
                        : `Connected · ${settings.api_key_hint}`
                      : "Missing"}
                  </span>
                </div>

                <div className="flex flex-wrap gap-2 sm:flex-nowrap">
                  <div className="relative min-w-0 flex-1 basis-full sm:basis-auto">
                    <input
                      type={showKey ? "text" : "password"}
                      aria-label="Sarvam API key"
                      value={apiKeyInput}
                      onChange={(e) => {
                        setApiKeyInput(e.target.value);
                        if (verifyResult) setVerifyResult(null);
                      }}
                      autoComplete="off"
                      placeholder={
                        settings.using_shared_key
                          ? "Optional: paste your own key to override"
                          : settings.has_api_key
                          ? "Paste a new key to replace"
                          : "Paste your Sarvam API key"
                      }
                      className="pixel-select w-full py-2 ps-3 pe-9 text-xs text-ink placeholder:text-mute"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((s) => !s)}
                      title={showKey ? "Hide key" : "Show key"}
                      aria-label={showKey ? "Hide API key" : "Show API key"}
                      className="absolute end-2.5 top-1/2 -translate-y-1/2 text-mute hover:text-ink"
                    >
                      {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleVerifyKey()}
                    disabled={verifyingKey || saving || (!apiKeyInput.trim() && !settings.has_api_key)}
                    title={
                      apiKeyInput.trim()
                        ? "Check typed API key with Sarvam (0 credits)"
                        : "Check active saved API key with Sarvam (0 credits)"
                    }
                    className="studio-btn studio-btn-secondary h-9 shrink-0 px-3 text-xs disabled:opacity-40"
                  >
                    {verifyingKey ? (
                      <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
                    ) : (
                      <ShieldCheck className="h-3.5 w-3.5 text-sig-ind-ink" />
                    )}
                    <span>{verifyingKey ? "Checking..." : "Verify"}</span>
                  </button>
                  {settings.has_api_key && !settings.using_shared_key && (
                    confirmClearKey ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={async () => {
                            setConfirmClearKey(false);
                            await handleClearKey();
                          }}
                          disabled={saving}
                          className="rounded-lg border border-sig-no bg-sig-no/10 px-2.5 py-1.5 text-[11px] font-semibold text-sig-no-ink transition hover:bg-sig-no hover:text-sig-on-no"
                        >
                          {t("common.confirm")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearKey(false)}
                          className="rounded-lg border border-hair/[0.09] bg-inset px-2 py-1.5 text-[11px] text-mute hover:text-ink"
                        >
                          {t("common.cancel")}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmClearKey(true)}
                        disabled={saving}
                        title="Clear saved API key"
                        aria-label="Clear saved API key"
                        className="studio-btn studio-btn-secondary h-9 shrink-0 px-2.5 text-xs hover:border-sig-no/70 hover:text-sig-no-ink disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span className="hidden sm:inline">{t("settings.clear")}</span>
                      </button>
                    )
                  )}
                </div>

                {verifyResult && (
                  <div
                    role="status"
                    className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                      verifyResult.status === "valid"
                        ? "border-sig-ok/35 bg-sig-ok/10 text-sig-ok-ink"
                        : verifyResult.status === "invalid"
                        ? "border-sig-no/35 bg-sig-no/10 text-sig-no-ink"
                        : "border-sig-am/35 bg-sig-am/10 text-sig-am-ink"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {verifyResult.status === "valid" ? (
                        <ShieldCheck className="h-4 w-4 shrink-0" />
                      ) : verifyResult.status === "invalid" ? (
                        <ShieldAlert className="h-4 w-4 shrink-0" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                      )}
                      <span className="truncate">{verifyResult.message}</span>
                    </span>
                    {verifyResult.latency_ms > 0 && (
                      <span className="font-mono-num shrink-0 text-[11px] opacity-85">
                        {verifyResult.latency_ms} ms
                      </span>
                    )}
                  </div>
                )}

                <p className="text-xs text-mute">
                  {settings.public_demo_mode
                    ? "Private to this browser session and cleared automatically when you close it."
                    : "Stored only on your local server and never exposed to the browser."}
                </p>

                {/* Mode & Call Limit */}
                <div className="grid gap-3 pt-1 sm:grid-cols-[minmax(0,1fr)_180px]">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={dryRun}
                    onClick={() => setDryRun((v) => !v)}
                    className={`flex items-center justify-between rounded-lg border px-3.5 py-2.5 text-start transition ${
                      dryRun
                        ? "border-hair/[0.12] bg-inset"
                        : "border-sig-or/80 bg-sig-or/[0.08]"
                    }`}
                  >
                    <div className="min-w-0 pe-3">
                      <div className="text-xs font-semibold text-ink">
                        {dryRun ? t("settings.dryTitle") : t("settings.liveTitle")}
                      </div>
                      <div className="mt-0.5 text-[11px] text-mute">
                        {dryRun ? t("settings.drySub") : t("settings.liveSub")}
                      </div>
                    </div>
                    <span
                      aria-hidden="true"
                      data-on={!dryRun ? "true" : "false"}
                      className="studio-switch"
                    >
                      <span className="studio-switch-thumb" />
                    </span>
                  </button>

                  <label className="flex flex-col justify-center gap-1">
                    <span className="flex items-center justify-between gap-2 text-[11px] font-medium text-mute">
                      <span>Call limit</span>
                      <span className="font-mono-num text-ink-2">
                        {t("settings.used", { count: usedCount })}
                      </span>
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={settings.using_shared_key && !settings.cap_unlocked ? settings.max_live_api_calls : 1000000}
                      disabled={Boolean(settings.using_shared_key && !settings.cap_unlocked)}
                      value={maxLiveCalls}
                      onChange={(e) => setMaxLiveCalls(Number(e.target.value))}
                      className="pixel-select font-mono-num w-full px-3 py-2 text-xs text-ink disabled:opacity-60"
                    />
                  </label>
                </div>

                {settings.hosted_quota && settings.hosted_quota.ip_limit > 0 && (() => {
                  const q = settings.hosted_quota;
                  return (
                    <div className="font-mono-num flex flex-wrap items-center justify-between gap-2 text-[11px] text-mute">
                      <span>
                        Session quota:{" "}
                        <span className="text-ink">
                          {q.ip_used}/{q.ip_limit}
                        </span>
                        {q.ip_reset_in_sec > 0 ? ` · resets in ${fmtReset(q.ip_reset_in_sec)}` : ""}
                      </span>
                      <span>Global: {q.global_used}/{q.global_limit}</span>
                    </div>
                  );
                })()}

                {settings.using_shared_key && settings.has_admin_cap_password && (
                  <div className="space-y-2 border-t border-hair/[0.07] pt-3">
                    {settings.cap_unlocked ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-sig-ok-ink">
                        <div className="flex items-center gap-2">
                          <Unlock className="h-3.5 w-3.5 shrink-0" />
                          <span>Admin limit unlocked — adjust above and save.</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleLockCap()}
                          disabled={unlockingCap}
                          className="studio-btn studio-btn-secondary px-2.5 py-1 text-[11px] disabled:opacity-40"
                        >
                          {unlockingCap ? <Loader2 className="h-3 w-3 motion-safe:animate-spin" /> : <Lock className="h-3 w-3" />}
                          Lock
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center gap-1.5 text-[11px] font-medium text-mute">
                          <Lock className="h-3.5 w-3.5 text-sig-am-ink" />
                          <span>Admin password to unlock custom call limit</span>
                        </div>
                        <div className="flex gap-2">
                          <div className="relative flex-1">
                            <input
                              type={showCapPassword ? "text" : "password"}
                              aria-label="Admin password to unlock custom call limit"
                              value={capPassword}
                              onChange={(e) => {
                                setCapPassword(e.target.value);
                                if (capUnlockErr) setCapUnlockErr(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  void handleUnlockCap();
                                }
                              }}
                              autoComplete="off"
                              placeholder="Enter admin password..."
                              className="pixel-select w-full py-1.5 ps-3 pe-9 text-xs text-ink placeholder:text-mute"
                            />
                            <button
                              type="button"
                              onClick={() => setShowCapPassword((v) => !v)}
                              title={showCapPassword ? "Hide password" : "Show password"}
                              aria-label={showCapPassword ? "Hide admin password" : "Show admin password"}
                              className="absolute end-2.5 top-1/2 -translate-y-1/2 text-mute hover:text-ink"
                            >
                              {showCapPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleUnlockCap()}
                            disabled={unlockingCap || !capPassword.trim()}
                            className="studio-btn studio-btn-secondary shrink-0 px-3 py-1.5 text-xs disabled:opacity-40"
                          >
                            {unlockingCap ? <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" /> : <Unlock className="h-3.5 w-3.5" />}
                            Unlock
                          </button>
                        </div>
                        {capUnlockErr && (
                          <div className="text-[11px] font-medium text-sig-no-ink">{capUnlockErr}</div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </section>

              {/* 2. Voice Models */}
              <section className="space-y-3 py-5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold text-ink">Voice Models</h4>
                  <span className="font-mono-num text-[11px] text-mute">
                    {enabledTtsModels.length}/3 enabled
                  </span>
                </div>

                <div className="grid gap-2 sm:grid-cols-3">
                  {[
                    { id: "bulbul:v4-pro", name: "Bulbul v4 Pro", desc: "Emotion & tags" },
                    { id: "bulbul:v4-flash", name: "Bulbul v4 Flash", desc: "Fast voices" },
                    { id: "bulbul:v3", name: "Bulbul v3", desc: "37 voices" },
                  ].map((m) => {
                    const checked = enabledTtsModels.includes(m.id);
                    const isOnlyOne = checked && enabledTtsModels.length === 1;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        disabled={isOnlyOne}
                        onClick={() => toggleEnabledModel(m.id)}
                        title={
                          isOnlyOne
                            ? "At least one voice model must stay enabled"
                            : `Toggle ${m.id} voices in Voice Cast`
                        }
                        className={`flex items-center gap-2.5 rounded-lg border px-3 py-2.5 text-start transition ${
                          checked
                            ? "border-sig-ind/65 bg-sig-ind/[0.11] text-ink"
                            : "border-hair/[0.08] bg-inset/70 text-mute hover:border-hair/[0.15]"
                        } ${isOnlyOne ? "cursor-not-allowed opacity-85" : "cursor-pointer"}`}
                      >
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                            checked
                              ? "border-sig-ind-deep bg-sig-ind-deep text-sig-on-ind-deep"
                              : "border-mute/50 bg-canvas"
                          }`}
                        >
                          {checked && <Check className="h-3 w-3 stroke-[3]" />}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-ink">{m.name}</div>
                          <div className="text-[11px] leading-tight text-mute">{m.desc}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* 3. Workspace Preferences */}
              <section className="space-y-3.5 py-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-ink">
                      Appearance
                    </div>
                    <div className="mt-0.5 text-[11px] text-mute">
                      Switch between Night and Daylight desk themes
                    </div>
                  </div>
                  <div
                    role="group"
                    aria-label="Appearance theme"
                    data-index={theme === "light" ? "1" : "0"}
                    className="seg-switch shrink-0"
                  >
                    <span aria-hidden="true" className="seg-switch-thumb" />
                    {(
                      [
                        { id: "dark", label: "Dark" },
                        { id: "light", label: "Light" },
                      ] as const
                    ).map((opt) => {
                      const active = theme === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={(e) => setTheme(opt.id, e.currentTarget)}
                          className={`relative z-10 rounded-md px-3 py-1 text-xs font-medium transition-colors duration-200 ${
                            active ? "text-ink" : "text-mute hover:text-ink-2"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-ink">
                      {t("settings.tabLayout")}
                    </div>
                    <div className="mt-0.5 text-[11px] text-mute">
                      Choose where open videos appear
                    </div>
                  </div>
                  <div
                    role="group"
                    aria-label={t("settings.tabLayout")}
                    data-index={tabLayout === "vertical" ? "1" : "0"}
                    className="seg-switch shrink-0"
                  >
                    <span aria-hidden="true" className="seg-switch-thumb" />
                    {(
                      [
                        { id: "horizontal", label: "Top" },
                        { id: "vertical", label: "Sidebar" },
                      ] as const
                    ).map((opt) => {
                      const active = tabLayout === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onTabLayoutChange(opt.id)}
                          className={`relative z-10 rounded-md px-3 py-1 text-xs font-medium transition-colors duration-200 ${
                            active ? "text-ink" : "text-mute hover:text-ink-2"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-ink">
                      Background audio processing
                    </div>
                    <div className="mt-0.5 text-[11px] text-mute">
                      {settings.stem_separator_available === false
                        ? "Using built-in fallback"
                        : stemDevice === "cpu"
                        ? "CPU mode · saves immediately"
                        : settings.available_gpu_provider
                        ? "GPU ready · saves immediately"
                        : "Prefer GPU (no GPU detected — CPU active)"}
                    </div>
                  </div>
                  <div
                    role="group"
                    aria-label="Background audio processing device"
                    data-index={stemDevice === "cpu" ? "1" : "0"}
                    className="seg-switch shrink-0"
                  >
                    <span aria-hidden="true" className="seg-switch-thumb" />
                    {(["gpu", "cpu"] as const).map((dev) => {
                      const active = stemDevice === dev;
                      return (
                        <button
                          key={dev}
                          type="button"
                          disabled={savingStemDevice}
                          aria-pressed={active}
                          onClick={() => void handleStemDeviceChange(dev)}
                          className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium uppercase transition-colors duration-200 disabled:opacity-60 ${
                            active ? "text-ink" : "text-mute hover:text-ink-2"
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full transition-opacity duration-200 ${
                              dev === "gpu"
                                ? settings.available_gpu_provider
                                  ? "bg-sig-ok"
                                  : "bg-sig-am"
                                : "bg-sig-ind"
                            } ${active ? "opacity-100" : "opacity-30"}`}
                          />
                          <span className="font-mono-num">{dev}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {onLabModeChange && (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-ink">
                        Lab / QA Mode
                      </div>
                      <div className="mt-0.5 text-[11px] text-mute">
                        Show Beta X-Ray telemetry, PRISM scores &amp; draft models
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={labMode}
                      aria-label="Toggle Lab / QA Mode"
                      onClick={() => onLabModeChange(!labMode)}
                      className="inline-flex min-h-[28px] shrink-0 cursor-pointer items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sig-ind"
                    >
                      <span
                        aria-hidden="true"
                        data-on={labMode ? "true" : "false"}
                        className="studio-switch"
                      >
                        <span className="studio-switch-thumb" />
                      </span>
                    </button>
                  </div>
                )}
              </section>

              {/* 4. Advanced (all technical knobs, model overrides, limits, paths & storage) */}
              <section className="py-2">
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  aria-expanded={showAdvanced}
                  className="-mx-2 flex w-[calc(100%+1rem)] items-center justify-between gap-3 rounded-lg px-2 py-3 text-start transition hover:bg-inset/60"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-ink">
                      {t("settings.advanced")}
                    </div>
                    <div className="mt-0.5 text-[11px] text-mute">
                      Models, streaming, timeouts, limits, local paths &amp; storage
                    </div>
                  </div>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-mute transition-transform duration-200 ${
                      showAdvanced ? "rotate-180 text-ink" : ""
                    }`}
                  />
                </button>

                <div className="accordion-grid" data-open={showAdvanced ? "true" : "false"}>
                  <div className="accordion-inner">
                    <div className="space-y-5 pb-4 pt-2">
                      {/* Pipeline & Model Overrides */}
                      <div className="space-y-3 border-t border-hair/[0.07] pt-4">
                        <div className="text-[11px] font-semibold text-ink-2">
                          Pipeline &amp; Models
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="flex flex-col gap-1">
                            <span className="text-[11px] text-mute">Translation Engine</span>
                            <PixelSelect
                              ariaLabel="Translation Engine"
                              value={translateModel}
                              onChange={setTranslateModel}
                              size="sm"
                              menuMinWidth={240}
                              options={(
                                settings.options.translate_models ?? [
                                  "mayura:v1",
                                  "sarvam-translate:v1",
                                  "sarvam-105b",
                                ]
                              ).map((m) => ({
                                value: m,
                                label: m,
                                hint:
                                  m === "mayura:v1"
                                    ? "11 langs · colloquial, code-mixed & gender"
                                    : m === "sarvam-translate:v1"
                                    ? "23 scheduled langs · formal"
                                    : "LLM-only translation (fewer calls)",
                              }))}
                            />
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-[11px] text-mute">Emotion Classifier</span>
                            <PixelSelect
                              ariaLabel="Emotion Classifier"
                              value={emotionEngine}
                              onChange={setEmotionEngine}
                              size="sm"
                              align="right"
                              menuMinWidth={230}
                              options={(
                                settings.options.emotion_engines ?? ["sarvam-prism", "local_dsp", "sarvam-105b"]
                              ).map((m) => ({
                                value: m,
                                label: m === "local_dsp" ? "local_dsp (0 credits)" : m,
                                hint:
                                  m === "sarvam-prism"
                                    ? "System-1 calibrated probs (~44 ms)"
                                    : m === "local_dsp"
                                    ? "Zero-credit acoustic + lexical classifier"
                                    : "LLM picks emotion tags in JSON",
                              }))}
                            />
                          </div>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-3">
                          <div className="flex flex-col gap-1">
                            <span className="text-[11px] text-mute">STT Model</span>
                            <PixelSelect
                              ariaLabel="STT Model"
                              value={sttModel}
                              onChange={setSttModel}
                              size="sm"
                              options={(settings.options.stt_models ?? ["saaras:v4", "saaras:v3"]).map(
                                (m) => ({ value: m, label: m })
                              )}
                            />
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-[11px] text-mute">LLM Model</span>
                            <PixelSelect
                              ariaLabel="LLM Model"
                              value={llmModel}
                              onChange={setLlmModel}
                              size="sm"
                              menuMinWidth={220}
                              options={(
                                settings.options.llm_models ?? [
                                  "sarvam-105b",
                                  "sarvam-105b-conversations",
                                ]
                              ).map((m) => ({
                                value: m,
                                label: m,
                                hint:
                                  m === "sarvam-105b"
                                    ? "Flagship (reasoning_effort=none)"
                                    : "Dialogue-tuned, fast",
                              }))}
                            />
                          </div>
                          <div className="flex flex-col gap-1">
                            <span className="text-[11px] text-mute">A/B Baseline</span>
                            <PixelSelect
                              ariaLabel="Baseline TTS Model"
                              value={baselineModel}
                              onChange={setBaselineModel}
                              size="sm"
                              align="right"
                              options={(
                                settings.options.tts_baseline_models ?? [
                                  "bulbul:v4-flash",
                                  "bulbul:v3",
                                ]
                              ).map((m) => ({ value: m, label: m }))}
                            />
                          </div>
                        </div>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={enableStreaming}
                          onClick={() => setEnableStreaming((v) => !v)}
                          className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg bg-inset/70 px-3 py-2.5 text-start text-xs transition hover:bg-inset"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-ink">
                              HTTP Streaming (<code className="font-mono-num text-sig-am-ink">v4-pro</code>)
                            </div>
                            <div className="mt-0.5 text-[11px] text-mute">
                              Uses <code className="font-mono-num">/text-to-speech/stream</code> if enabled on your account
                            </div>
                          </div>
                          <span
                            aria-hidden="true"
                            data-on={enableStreaming ? "true" : "false"}
                            className="studio-switch"
                          >
                            <span className="studio-switch-thumb" />
                          </span>
                        </button>
                      </div>

                      {/* Timeouts & Concurrency */}
                      <div className="space-y-2.5 border-t border-hair/[0.07] pt-4">
                        <div className="text-[11px] font-semibold text-ink-2">
                          Timeouts &amp; Parallelism
                        </div>
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                          <label className="flex flex-col gap-1 text-[11px] text-mute">
                            TTS Timeout (s)
                            <input
                              type="number"
                              min={10}
                              max={300}
                              value={ttsTimeout}
                              onChange={(e) => setTtsTimeout(Number(e.target.value))}
                              className="pixel-select font-mono-num px-2.5 py-1.5 text-xs text-ink"
                            />
                          </label>
                          <label className="flex flex-col gap-1 text-[11px] text-mute">
                            STT Timeout (s)
                            <input
                              type="number"
                              min={10}
                              max={300}
                              value={sttTimeout}
                              onChange={(e) => setSttTimeout(Number(e.target.value))}
                              className="pixel-select font-mono-num px-2.5 py-1.5 text-xs text-ink"
                            />
                          </label>
                          <label className="flex flex-col gap-1 text-[11px] text-mute">
                            LLM Timeout (s)
                            <input
                              type="number"
                              min={10}
                              max={300}
                              value={llmTimeout}
                              onChange={(e) => setLlmTimeout(Number(e.target.value))}
                              className="pixel-select font-mono-num px-2.5 py-1.5 text-xs text-ink"
                            />
                          </label>
                          <label className="flex flex-col gap-1 text-[11px] text-mute">
                            TTS Parallelism
                            <input
                              type="number"
                              min={1}
                              max={8}
                              value={concurrency}
                              onChange={(e) => setConcurrency(Number(e.target.value))}
                              className="pixel-select font-mono-num px-2.5 py-1.5 text-xs text-ink"
                            />
                          </label>
                        </div>
                      </div>

                      {/* Upload & Cleanup Limits */}
                      <div className="space-y-2.5 border-t border-hair/[0.07] pt-4">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-semibold text-ink-2">
                            Upload &amp; Cleanup Limits
                          </span>
                          <span className="text-mute">
                            {settings.public_demo_mode
                              ? "Enforced on hosted demo"
                              : "0 = unlimited"}
                          </span>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-3">
                          <label className="flex flex-col gap-1 text-[11px] text-mute">
                            Max Upload (MB)
                            <input
                              type="number"
                              min={0}
                              max={10000}
                              disabled={Boolean(settings.public_demo_mode)}
                              value={maxUploadMb}
                              onChange={(e) => setMaxUploadMb(Number(e.target.value))}
                              className="pixel-select font-mono-num px-2.5 py-1.5 text-xs text-ink disabled:opacity-60"
                            />
                          </label>
                          <label className="flex flex-col gap-1 text-[11px] text-mute">
                            Max Duration (s)
                            <input
                              type="number"
                              min={0}
                              max={86400}
                              disabled={Boolean(settings.public_demo_mode)}
                              value={maxDurationSec}
                              onChange={(e) => setMaxDurationSec(Number(e.target.value))}
                              className="pixel-select font-mono-num px-2.5 py-1.5 text-xs text-ink disabled:opacity-60"
                            />
                          </label>
                          <label className="flex flex-col gap-1 text-[11px] text-mute">
                            {settings.public_demo_mode ? "Session Cleanup" : "Auto-Clean TTL (h)"}
                            {settings.public_demo_mode ? (
                              <input
                                type="text"
                                disabled
                                value="Wipes on close"
                                className="pixel-select px-2.5 py-1.5 text-xs text-sig-ok-ink disabled:opacity-80"
                              />
                            ) : (
                              <input
                                type="number"
                                min={0}
                                max={8760}
                                value={sessionTtlHours}
                                onChange={(e) => setSessionTtlHours(Number(e.target.value))}
                                className="pixel-select font-mono-num px-2.5 py-1.5 text-xs text-ink disabled:opacity-60"
                              />
                            )}
                          </label>
                        </div>
                      </div>

                      {/* Local AI Stem Paths & Hardware (local mode only) */}
                      {!settings.public_demo_mode && (
                        <div className="space-y-3 border-t border-hair/[0.07] pt-4">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <span className="font-semibold text-ink-2">
                              Local AI Stem Paths
                            </span>
                            <span className="text-mute">
                              {settings.available_gpu_provider
                                ? `${settings.available_gpu_provider} GPU detected`
                                : "CPU only — GPU falls back to CPU"}
                            </span>
                          </div>

                          {settings.stem_separator_available === false && (
                            <p className="rounded-lg bg-sig-am/10 px-3 py-2 text-xs text-sig-am-soft">
                              <code className="font-mono-num">audio-separator</code> /{" "}
                              <code className="font-mono-num">onnxruntime</code> not installed yet — falls back to Mid/Side STFT bed.
                            </p>
                          )}

                          <div className="space-y-2.5">
                            {/* Model Weights Directory */}
                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="text-ink-2">
                                  Model Weights (<code className="font-mono-num">UVR-MDX-NET-Inst_HQ_3.onnx</code>)
                                </span>
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                                    settings.stem_model_found
                                      ? "border border-sig-ok/30 bg-sig-ok/[0.14] text-sig-ok-ink"
                                      : "border border-sig-am/30 bg-sig-am/[0.14] text-sig-am-ink"
                                  }`}
                                >
                                  {settings.stem_model_found ? "Found" : "Not found"}
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  aria-label="Stem model cache folder"
                                  value={stemModelDir}
                                  onChange={(e) => setStemModelDir(e.target.value)}
                                  placeholder={settings.stem_default_model_dir || "Default model cache folder"}
                                  className="pixel-select font-mono-num min-w-0 flex-1 px-2.5 py-1.5 text-[11px] text-ink"
                                />
                                <button
                                  type="button"
                                  onClick={() => void openBrowser("model")}
                                  className="studio-btn studio-btn-secondary h-8 shrink-0 px-2.5 text-[11px]"
                                >
                                  <FolderOpen className="h-3.5 w-3.5 text-sig-ind-ink" />
                                  Browse
                                </button>
                                {settings.stem_default_model_dir &&
                                  stemModelDir !== settings.stem_default_model_dir && (
                                    <button
                                      type="button"
                                      onClick={() => setStemModelDir(settings.stem_default_model_dir || "")}
                                      title="Reset to default cache directory"
                                      className="h-8 shrink-0 rounded-lg px-2 text-[11px] text-mute transition hover:text-ink"
                                    >
                                      Default
                                    </button>
                                  )}
                              </div>
                            </div>

                            {/* GPU Runtime Library Directory */}
                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="text-ink-2">
                                  GPU Runtime Lib Folder (optional)
                                </span>
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                                    !stemGpuLibDir.trim()
                                      ? "bg-hair/[0.06] text-mute"
                                      : settings.stem_gpu_lib_valid
                                        ? "border border-sig-ok/30 bg-sig-ok/[0.14] text-sig-ok-ink"
                                        : "border border-sig-am/30 bg-sig-am/[0.14] text-sig-am-ink"
                                  }`}
                                >
                                  {!stemGpuLibDir.trim()
                                    ? "System default"
                                    : settings.stem_gpu_lib_valid
                                      ? "Libs found"
                                      : "No GPU libs"}
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  aria-label="GPU runtime library folder"
                                  value={stemGpuLibDir}
                                  onChange={(e) => setStemGpuLibDir(e.target.value)}
                                  placeholder={settings.stem_gpu_lib_placeholder || "Optional path to GPU runtime libs"}
                                  className="pixel-select font-mono-num min-w-0 flex-1 px-2.5 py-1.5 text-[11px] text-ink"
                                />
                                <button
                                  type="button"
                                  onClick={() => void openBrowser("gpu_lib")}
                                  className="studio-btn studio-btn-secondary h-8 shrink-0 px-2.5 text-[11px]"
                                >
                                  <FolderOpen className="h-3.5 w-3.5 text-sig-ind-ink" />
                                  Browse
                                </button>
                                {stemGpuLibDir && (
                                  <button
                                    type="button"
                                    onClick={() => setStemGpuLibDir("")}
                                    title="Clear custom GPU library folder"
                                    className="h-8 shrink-0 rounded-lg px-2 text-[11px] text-mute transition hover:text-ink"
                                  >
                                    Clear
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Inline Local Directory Picker */}
                            {browseTarget && (
                              <div ref={browserRef} className="rounded-lg bg-canvas p-3 ring-1 ring-sig-ind/35">
                                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                  <div className="min-w-0 text-[11px] font-semibold text-ink">
                                    Select {browseTarget === "model" ? "Model Weights Folder" : "GPU Runtime Lib Folder"}
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1">
                                    {(browseData?.roots && browseData.roots.length > 0
                                      ? browseData.roots
                                      : [{ label: "~", path: browseData?.home || "" }]
                                    ).map((root) => (
                                      <button
                                        key={root.path || root.label}
                                        type="button"
                                        onClick={() => void openBrowser(browseTarget, root.path)}
                                        className="font-mono-num rounded bg-inset px-1.5 py-0.5 text-[11px] text-ink-2 hover:text-ink"
                                      >
                                        {root.label}
                                      </button>
                                    ))}
                                    <button
                                      type="button"
                                      disabled={!browseData?.parent || browseLoading}
                                      onClick={() => browseData?.parent && void openBrowser(browseTarget, browseData.parent)}
                                      className="inline-flex items-center gap-0.5 rounded bg-inset px-1.5 py-0.5 text-[11px] text-ink-2 hover:text-ink disabled:opacity-40"
                                    >
                                      <ArrowUp className="h-3 w-3" />
                                      Up
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setBrowseTarget(null)}
                                      aria-label="Close directory browser"
                                      className="ms-1 rounded p-0.5 text-mute hover:text-ink"
                                    >
                                      <X className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </div>

                                <div className="mb-2 flex items-center justify-between gap-2 rounded bg-panel px-2.5 py-1.5 font-mono-num text-[11px] text-ink-2">
                                  <span className="truncate">{browseData?.current || "Loading…"}</span>
                                  <div className="flex shrink-0 items-center gap-1">
                                    {browseData?.has_model && (
                                      <span className="rounded bg-sig-ok/15 px-1.5 py-0.5 text-[11px] text-sig-ok-ink">
                                        .onnx
                                      </span>
                                    )}
                                    {browseData?.has_gpu_libs && (
                                      <span className="rounded bg-sig-ind/15 px-1.5 py-0.5 text-[11px] text-sig-ind-soft">
                                        GPU libs
                                      </span>
                                    )}
                                  </div>
                                </div>

                                {browseErr && (
                                  <p className="mb-2 text-xs text-sig-no-ink">{browseErr}</p>
                                )}

                                <div className="max-h-40 space-y-0.5 overflow-y-auto py-0.5">
                                  {browseLoading ? (
                                    <div className="flex items-center justify-center gap-1.5 py-4 text-[11px] text-mute">
                                      <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
                                      Reading folder…
                                    </div>
                                  ) : browseData && browseData.directories.length > 0 ? (
                                    browseData.directories.map((d) => (
                                      <button
                                        key={d.path}
                                        type="button"
                                        onClick={() => void openBrowser(browseTarget, d.path)}
                                        className="flex w-full items-center gap-2 rounded px-2 py-1 text-start text-[11px] text-ink transition hover:bg-inset"
                                      >
                                        <Folder className="h-3.5 w-3.5 shrink-0 text-mute" />
                                        <span className="truncate">{d.name}</span>
                                      </button>
                                    ))
                                  ) : (
                                    <div className="py-3 text-center text-[11px] text-mute">
                                      No subfolders
                                    </div>
                                  )}
                                </div>

                                <div className="mt-2 flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setBrowseTarget(null)}
                                    className="rounded-md px-2.5 py-1 text-[11px] text-mute hover:text-ink"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!browseData?.current || browseLoading}
                                    onClick={() => browseData?.current && applyBrowsedPath(browseData.current)}
                                    className="studio-btn studio-btn-primary px-3 py-1 text-[11px] disabled:opacity-50"
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                    Select Folder
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Storage & Technical Security Details */}
                      <div className="space-y-3 border-t border-hair/[0.07] pt-4">
                        {settings.storage && !settings.public_demo_mode && (
                          <>
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="font-semibold text-ink-2">Local Data Usage</span>
                              <span className="font-mono-num text-ink">
                                {fmtBytes(settings.storage.total_bytes)}
                              </span>
                            </div>
                            <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-[11px] sm:grid-cols-4">
                              <div>
                                <div className="text-mute">Uploads</div>
                                <div className="font-mono-num mt-0.5 text-ink">
                                  {fmtBytes(settings.storage.uploads_bytes)}
                                </div>
                              </div>
                              <div>
                                <div className="text-mute">Audio Cache</div>
                                <div className="font-mono-num mt-0.5 text-ink">
                                  {fmtBytes(settings.storage.audio_cache_bytes)}
                                </div>
                              </div>
                              <div>
                                <div className="text-mute">Exports</div>
                                <div className="font-mono-num mt-0.5 text-ink">
                                  {fmtBytes(settings.storage.exports_bytes)}
                                </div>
                              </div>
                              <div>
                                <div className="text-mute">SQLite DB</div>
                                <div className="font-mono-num mt-0.5 text-ink">
                                  {fmtBytes(settings.storage.db_bytes)}
                                </div>
                              </div>
                            </div>
                          </>
                        )}
                        <p className="text-xs leading-relaxed text-mute">
                          {settings.public_demo_mode ? (
                            <>
                              Security: Isolated per session via signed <code className="font-mono-num text-ink-2">HttpOnly</code> cookie; optional BYOK keys encrypted at rest with <code className="font-mono-num text-ink-2">Fernet (AES + HMAC)</code> and wiped on session close.
                            </>
                          ) : (
                            <>
                              Security: Saved in server-side <code className="font-mono-num text-ink-2">.env</code> (<code className="font-mono-num text-ink-2">0600</code>); redacted from logs, cURL repros, and <code className="font-mono-num text-ink-2">FEEDBACK.md</code>.
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              </section>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="grid grid-cols-2 gap-3 border-t border-hair/[0.08] bg-chrome px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="studio-btn studio-btn-ghost h-10 w-full text-[13px] font-semibold"
          >
            {t("settings.close")}
          </button>
          <button
            type="submit"
            disabled={loading || saving || !settings}
            className="studio-btn studio-btn-primary h-10 w-full text-[13px] font-semibold disabled:opacity-50"
          >
            {saving ? (
              <Loader2 className="h-4 w-4 motion-safe:animate-spin" />
            ) : savedOk ? (
              <Check className="h-4 w-4" />
            ) : null}
            {savedOk ? t("settings.saved") : t("settings.save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

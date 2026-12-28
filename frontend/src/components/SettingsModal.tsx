import React, { useEffect, useRef, useState } from "react";
import { Activity, AlertTriangle, ArrowUp, Check, ChevronDown, Eye, EyeOff, FileDown, Folder, FolderOpen, HardDrive, KeyRound, Loader2, Lock, PanelLeft, PanelTop, ShieldAlert, ShieldCheck, Trash2, Unlock, X } from "lucide-react";
import { api } from "../api/client";
import { useI18n } from "../i18n";
import type { ApiKeyVerifyResponse, AppSettings, DirBrowseResponse } from "../types";
import type { TabLayout } from "./ProjectTabBar";
import { PixelIcon } from "./PixelIcon";
import { PixelSelect } from "./PixelSelect";
import { Modal } from "./Modal";

interface SettingsModalProps {
  tabLayout: TabLayout;
  onTabLayoutChange: (layout: TabLayout) => void;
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
  onExportFeedback,
  exportingFeedback = false,
  feedbackExported = false,
  onToggleXRay,
  xrayOpen = false,
  onClose,
  onSaved,
}: SettingsModalProps) {
  const { t } = useI18n();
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
    const seed =
      startPath !== undefined
        ? startPath
        : target === "model"
          ? stemModelDir || settings?.stem_default_model_dir || ""
          : stemGpuLibDir || "/mnt";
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
        if (prev.length <= 1) return prev; // Keep at least 1 TTS model active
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
      setError("Check Upload & Cleanup Limits: MB (0–10000), Duration (0–86400s), TTL (0–8760h).");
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

  return (
    <Modal ariaLabel={t("settings.title")} onClose={onClose} maxWidthClass="max-w-2xl">
      <form
        onSubmit={handleSave}
        noValidate
        className="flex min-h-0 w-full flex-1 flex-col overflow-hidden rounded-[8px]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.09] bg-[#121428] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/[0.10] bg-[#8196F8]">
              <PixelIcon kind="sliders" className="h-5 w-5" />
            </div>
            <div>
              <div className="font-mono-num text-[11px] uppercase text-[#FFB053]">
                {settings?.public_demo_mode
                  ? settings?.using_shared_key
                    ? "HOSTED LIVE · PRIVATE SESSION"
                    : "ENCRYPTED BYOK · PRIVATE SESSION"
                  : "SERVER-SIDE · .ENV (0600)"}
              </div>
              <h3 className="text-base font-bold text-[#E4E6F2]">{t("settings.title")}</h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("settings.close")}
            className="rounded-lg border border-white/[0.09] bg-[#101223] p-1.5 text-[#8E93B8] hover:border-white/[0.10] hover:text-[#E4E6F2]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-6">
          {error && (
            <div className="rounded-lg border border-[#FF8A80] bg-[#FF8A80]/10 px-3 py-2 text-xs text-[#FF8A80]">
              {error}
            </div>
          )}

          {settings?.public_demo_mode && (
            <div className="rounded-lg border border-[#6FD39C] bg-[#6FD39C]/10 px-3 py-2 text-xs text-[#6FD39C]">
              {settings?.using_shared_key ? (
                <>
                  <strong>Private Encrypted Workspace:</strong> A live Sarvam API key is pre-configured on the server (never exposed to the browser). Your videos, cache, and progress are isolated to this browser session and <strong>wiped automatically after your session ends</strong>. You can also paste your own key below to override.
                </>
              ) : (
                <>
                  <strong>Private Encrypted Workspace:</strong> Your videos, cache, and optional API key are isolated to this browser session via a signed <code>HttpOnly</code> cookie and <strong>encrypted at rest (Fernet AES + HMAC)</strong>. Your session data is <strong>wiped automatically after you close this tab/browser</strong>.
                </>
              )}
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#8E93B8]">
              <Loader2 className="h-4 w-4 animate-spin text-[#E96C2F]" />
              {t("settings.loading")}
            </div>
          ) : !settings ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-white/[0.09] bg-[#101223]/70 px-6 py-10 text-center">
              <p className="text-xs text-[#8E93B8]">{t("settings.loadFail")}</p>
              <button
                type="button"
                onClick={loadSettings}
                className="studio-btn studio-btn-ghost px-4 py-1.5 text-xs"
              >
                {t("settings.retryLoad")}
              </button>
            </div>
          ) : (
            <>
              {/* Mobile Quick Tools (moved from TopBar below sm so language picker has room) */}
              {(onExportFeedback || onToggleXRay) && (
                <section className="grid grid-cols-2 gap-2.5 sm:hidden">
                  {onExportFeedback && (
                    <button
                      type="button"
                      onClick={onExportFeedback}
                      disabled={exportingFeedback}
                      className={`studio-btn h-10 w-full px-3 text-xs font-semibold disabled:cursor-wait disabled:opacity-60 ${
                        feedbackExported
                          ? "border border-[#6FD39C]/45 bg-[#6FD39C]/[0.12] text-[#6FD39C]"
                          : "studio-btn-secondary"
                      }`}
                    >
                      {exportingFeedback ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FFB053]" />
                      ) : feedbackExported ? (
                        <Check className="h-3.5 w-3.5 text-[#6FD39C]" />
                      ) : (
                        <FileDown className="h-3.5 w-3.5 text-[#FFB053]" />
                      )}
                      <span>{feedbackExported ? t("top.exported") : t("top.export")}</span>
                    </button>
                  )}
                  {onToggleXRay && (
                    <button
                      type="button"
                      onClick={() => {
                        onToggleXRay();
                        onClose();
                      }}
                      className={`studio-btn h-10 w-full px-3 text-xs font-semibold ${
                        xrayOpen
                          ? "border border-[#FFB053]/45 bg-[#FFB053]/[0.12] text-[#FFB053]"
                          : "studio-btn-secondary"
                      }`}
                    >
                      <Activity className={`h-3.5 w-3.5 ${xrayOpen ? "text-[#FFB053]" : "text-[#8196F8]"}`} />
                      <span>{t("top.xrayShort")}</span>
                    </button>
                  )}
                </section>
              )}

              {/* 1. API Key & Credit Safety */}
              <section className="space-y-3 rounded-lg border border-white/[0.09] bg-[#101223] p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <KeyRound className="h-4 w-4 text-[#E96C2F]" />
                    <span className="font-mono-num text-[11px] uppercase text-[#E96C2F]">
                      {t("settings.apiGuard")}
                    </span>
                  </div>
                  <span
                    className={`font-mono-num shrink-0 whitespace-nowrap rounded-lg border px-2 py-0.5 text-[11px] uppercase ${
                      settings?.has_api_key
                        ? "border-[#6FD39C] bg-[#6FD39C]/10 text-[#6FD39C]"
                        : "border-[#FF8A80] bg-[#FF8A80]/10 text-[#FF8A80]"
                    }`}
                  >
                    {settings?.has_api_key
                      ? settings?.using_shared_key
                        ? "HOSTED KEY ACTIVE"
                        : `SET ${settings.api_key_hint}`
                      : t("settings.keyMissing")}
                  </span>
                </div>

                <div className="flex flex-wrap gap-2 sm:flex-nowrap">
                  <div className="relative min-w-0 flex-1 basis-full sm:basis-auto">
                    <input
                      type={showKey ? "text" : "password"}
                      value={apiKeyInput}
                      onChange={(e) => {
                        setApiKeyInput(e.target.value);
                        if (verifyResult) setVerifyResult(null);
                      }}
                      autoComplete="off"
                      placeholder={
                        settings?.using_shared_key
                          ? "Hosted key active — optionally paste your own key to override..."
                          : settings?.has_api_key
                          ? "Enter new SARVAM_API_KEY to replace..."
                          : "Paste SARVAM_API_KEY (stored in .env only)"
                      }
                      className="pixel-select w-full py-2 ps-3 pe-9 text-xs text-[#E4E6F2] placeholder:text-[#8E93B8]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((s) => !s)}
                      title={showKey ? "Hide key" : "Show key"}
                      aria-label={showKey ? "Hide API key" : "Show API key"}
                      className="absolute end-2.5 top-1/2 -translate-y-1/2 text-[#8E93B8] hover:text-[#E4E6F2]"
                    >
                      {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleVerifyKey()}
                    disabled={verifyingKey || saving || (!apiKeyInput.trim() && !settings?.has_api_key)}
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
                      <ShieldCheck className="h-3.5 w-3.5 text-[#8196F8]" />
                    )}
                    <span>{verifyingKey ? "Checking..." : "Verify Key"}</span>
                  </button>
                  {settings?.has_api_key && !settings?.using_shared_key && (
                    confirmClearKey ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={async () => {
                            setConfirmClearKey(false);
                            await handleClearKey();
                          }}
                          disabled={saving}
                          className="rounded-lg border border-[#FF8A80] bg-[#FF8A80]/10 px-2.5 py-1.5 text-[11px] font-bold text-[#FF8A80] transition hover:bg-[#FF8A80] hover:text-[#131313]"
                        >
                          {t("common.confirm")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearKey(false)}
                          className="rounded-lg border border-white/[0.09] bg-[#1C1F38] px-2 py-1.5 text-[11px] text-[#8E93B8] hover:text-[#E4E6F2]"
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
                        className="flex shrink-0 items-center gap-1 rounded-lg border border-white/[0.09] bg-[#1C1F38] px-3 text-xs font-semibold text-[#8E93B8] transition hover:border-[#FF8A80] hover:text-[#FF8A80] disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        {t("settings.clear")}
                      </button>
                    )
                  )}
                </div>
                {verifyResult && (
                  <div
                    role="status"
                    className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                      verifyResult.status === "valid"
                        ? "border-[#6FD39C]/35 bg-[#6FD39C]/10 text-[#6FD39C]"
                        : verifyResult.status === "invalid"
                        ? "border-[#FF8A80]/35 bg-[#FF8A80]/10 text-[#FF8A80]"
                        : "border-[#FFB053]/35 bg-[#FFB053]/10 text-[#FFB053]"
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
                <p className="text-[11px] text-[#8E93B8]">
                  {settings?.public_demo_mode ? (
                    <>
                      Encrypted with <code className="text-[#E4E6F2]">Fernet (AES + HMAC)</code> and tied only to your signed <code className="text-[#E4E6F2]">HttpOnly</code> session cookie. Nobody else can access your key or videos.
                    </>
                  ) : (
                    <>
                      Saved only in server-side <code className="text-[#E4E6F2]">.env</code> (<code className="text-[#E4E6F2]">0600</code>). Never returned to the browser, logs, cURL repros, or <code className="text-[#E4E6F2]">FEEDBACK.md</code>.
                    </>
                  )}
                </p>
                {settings?.hosted_quota && settings.hosted_quota.ip_limit > 0 && (() => {
                  const q = settings.hosted_quota;
                  const fmtReset = (sec: number) => {
                    if (sec <= 0) return "ready";
                    const h = Math.floor(sec / 3600);
                    const m = Math.max(h === 0 ? 1 : 0, Math.floor((sec % 3600) / 60));
                    return h > 0 ? (m > 0 ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
                  };
                  return (
                    <div className="font-mono-num flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.07] bg-[#16182D] px-3 py-2 text-[11px] text-[#B8BCD4]">
                      <span>
                        Hosted IP quota: <strong className="text-[#E4E6F2]">{q.ip_used}/{q.ip_limit}</strong>
                        <span className="text-[#8E93B8]">
                          {" "}· refreshes every {q.ip_window_hours}h{q.ip_reset_in_sec > 0 ? ` (${fmtReset(q.ip_reset_in_sec)})` : ""}
                        </span>
                      </span>
                      <span className="text-[#8E93B8]">
                        Global: {q.global_used}/{q.global_limit} · BYOK has no cap
                      </span>
                    </div>
                  );
                })()}

                <div className="grid gap-3 pt-1 sm:grid-cols-2">
                  {/* DRY RUN toggle */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={dryRun}
                    onClick={() => setDryRun((v) => !v)}
                    className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left transition ${
                      dryRun
                        ? "border-[#6FD39C] bg-[#6FD39C]/10"
                        : "border-[#E96C2F] bg-[#1C1F38]"
                    }`}
                  >
                    <div>
                      <div className="text-xs font-bold text-[#E4E6F2]">
                        {dryRun ? t("settings.dryTitle") : t("settings.liveTitle")}
                      </div>
                      <div className="text-[11px] text-[#8E93B8]">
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

                  {/* Max live calls */}
                  <label className="flex flex-col gap-1">
                    <span className="flex items-center justify-between text-[11px] font-medium text-[#8E93B8]">
                      <span>{t("settings.maxLive")}</span>
                      <span className="font-mono text-[#FFB053]">
                        {t("settings.used", {
                          count:
                            settings?.hosted_quota && settings.hosted_quota.ip_limit > 0
                              ? settings.hosted_quota.ip_used
                              : settings?.ledger.live_calls ?? 0,
                        })}
                      </span>
                    </span>
                    <input
                      type="number"
                      min={0}
                      max={settings?.using_shared_key && !settings?.cap_unlocked ? settings.max_live_api_calls : 1000000}
                      disabled={Boolean(settings?.using_shared_key && !settings?.cap_unlocked)}
                      value={maxLiveCalls}
                      onChange={(e) => setMaxLiveCalls(Number(e.target.value))}
                      className="pixel-select w-full px-3 py-1.5 font-mono text-xs text-[#E4E6F2] disabled:opacity-60"
                    />
                  </label>
                </div>

                {settings?.using_shared_key && settings?.has_admin_cap_password && (
                  <div className="space-y-2 border-t border-white/[0.09] pt-3">
                    {settings.cap_unlocked ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#6FD39C] bg-[#6FD39C]/10 px-3 py-2 text-[11px] font-semibold text-[#6FD39C]">
                        <div className="flex items-center gap-2">
                          <Unlock className="h-3.5 w-3.5 shrink-0" />
                          <span>Admin cap unlocked — set any limit above and click Save Settings.</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleLockCap()}
                          disabled={unlockingCap}
                          className="flex shrink-0 items-center gap-1 rounded-lg border border-[#6FD39C] bg-[#101223] px-2.5 py-1 text-[11px] font-bold text-[#6FD39C] transition hover:bg-[#6FD39C] hover:text-[#131313] disabled:opacity-40"
                        >
                          {unlockingCap ? <Loader2 className="h-3 w-3 animate-spin" /> : <Lock className="h-3 w-3" />}
                          Lock
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#8E93B8]">
                          <Lock className="h-3.5 w-3.5 text-[#FFB053]" />
                          <span>Admin password to unlock custom API call limit</span>
                        </div>
                        <div className="flex gap-2">
                          <div className="relative flex-1">
                            <input
                              type={showCapPassword ? "text" : "password"}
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
                              className="pixel-select w-full py-1.5 ps-3 pe-9 font-mono text-xs text-[#E4E6F2] placeholder:text-[#8E93B8]"
                            />
                            <button
                              type="button"
                              onClick={() => setShowCapPassword((v) => !v)}
                              title={showCapPassword ? "Hide password" : "Show password"}
                              className="absolute end-2.5 top-1/2 -translate-y-1/2 text-[#8E93B8] hover:text-[#E4E6F2]"
                            >
                              {showCapPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleUnlockCap()}
                            disabled={unlockingCap || !capPassword.trim()}
                            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-[#FFB053] bg-[#FFB053]/[0.12] px-3 py-1.5 text-xs font-bold text-[#FFB053] transition hover:bg-[#FFB053] hover:text-[#131313] disabled:opacity-40"
                          >
                            {unlockingCap ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Unlock className="h-3.5 w-3.5" />}
                            Unlock
                          </button>
                        </div>
                        {capUnlockErr && (
                          <div className="text-[11px] font-medium text-[#FF8A80]">{capUnlockErr}</div>
                        )}
                      </>
                    )}
                  </div>
                )}
              </section>

              {/* 2. Sarvam Pipeline (clean, integrated — power knobs tucked into Advanced) */}
              <section className="space-y-3 rounded-lg border border-white/[0.09] bg-[#101223] p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-num text-[11px] uppercase text-[#8196F8]">
                    {t("settings.sarvamPipeline")}
                  </span>
                  <span className="font-mono-num text-[11px] font-semibold uppercase text-[#6FD39C]">
                    {enabledTtsModels.length}/3 Models
                  </span>
                </div>

                {/* Enabled TTS Voice Models (tick all 3 or any) */}
                <div className="grid gap-2 sm:grid-cols-3">
                  {[
                    {
                      id: "bulbul:v4-pro",
                      badge: "PRO",
                      desc: "Emotion & sound tags",
                      activeCls: "border-[#E96C2F] bg-[#3A2212]/70 text-[#FFB053]",
                      checkCls: "border-white/[0.10] bg-[#E96C2F] text-[#131313]",
                    },
                    {
                      id: "bulbul:v4-flash",
                      badge: "FLASH",
                      desc: "Fast v4 personas",
                      activeCls: "border-[#8196F8]/60 bg-[#8196F8]/10 text-[#A8B8FF]",
                      checkCls: "border-white/[0.10] bg-[#8196F8] text-[#131313]",
                    },
                    {
                      id: "bulbul:v3",
                      badge: "V3",
                      desc: "37 classic voices",
                      activeCls: "border-[#6FD39C] bg-[#6FD39C]/10 text-[#6FD39C]",
                      checkCls: "border-white/[0.10] bg-[#6FD39C] text-[#131313]",
                    },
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
                            ? "At least one TTS model must stay enabled"
                            : `Toggle ${m.id} voices in Voice Cast`
                        }
                        className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 text-left transition ${
                          checked
                            ? m.activeCls
                            : "border-white/[0.09] bg-[#1C1F38] text-[#8E93B8] hover:border-white/[0.14]"
                        } ${isOnlyOne ? "cursor-not-allowed" : "cursor-pointer"}`}
                      >
                        <span
                          className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-md border ${
                            checked
                              ? m.checkCls
                              : "border-[#8E93B8]/50 bg-[#101223]"
                          }`}
                        >
                          {checked && <Check className="h-3 w-3 stroke-[3]" />}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono text-[11px] font-bold text-[#E4E6F2]">
                              {m.id.replace("bulbul:", "")}
                            </span>
                            <span className="font-mono-num text-[11px] font-semibold uppercase">{m.badge}</span>
                          </div>
                          <div className="mt-0.5 text-[11px] leading-tight text-[#8E93B8]">
                            {m.desc}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Primary Pipeline Engines (balanced 2-column row) */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex flex-col gap-1">
                    <span className="text-[11px] text-[#8E93B8]">Translation</span>
                    <PixelSelect
                      ariaLabel="Translation Engine"
                      value={translateModel}
                      onChange={setTranslateModel}
                      size="sm"
                      menuMinWidth={240}
                      options={(
                        settings?.options.translate_models ?? [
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
                    <span className="text-[11px] text-[#8E93B8]">Emotions</span>
                    <PixelSelect
                      ariaLabel="Emotion Classifier"
                      value={emotionEngine}
                      onChange={setEmotionEngine}
                      size="sm"
                      align="right"
                      menuMinWidth={230}
                      options={(
                        settings?.options.emotion_engines ?? ["sarvam-prism", "local_dsp", "sarvam-105b"]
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
              </section>

              {/* 3. Workspace Layout (Horizontal vs Vertical Tabs) */}
              <section className="space-y-2.5 rounded-lg border border-white/[0.09] bg-[#101223] p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono-num text-[11px] uppercase text-[#6FD39C]">
                    {t("settings.tabLayout")}
                  </span>
                  <span className="text-[11px] text-[#8E93B8]">
                    {t("tabs.renameHint")}
                  </span>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {(
                    [
                      {
                        id: "horizontal" as const,
                        title: t("settings.layoutHorizontal"),
                        desc: t("settings.layoutHorizontalDesc"),
                        Icon: PanelTop,
                      },
                      {
                        id: "vertical" as const,
                        title: t("settings.layoutVertical"),
                        desc: t("settings.layoutVerticalDesc"),
                        Icon: PanelLeft,
                      },
                    ] as const
                  ).map((opt) => {
                    const active = tabLayout === opt.id;
                    const Icon = opt.Icon;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onTabLayoutChange(opt.id)}
                        aria-pressed={active}
                        className={`flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition ${
                          active
                            ? "border-[#E96C2F] bg-[#1C1F38] text-[#E4E6F2]"
                            : "border-white/[0.09] bg-[#1C1F38] text-[#8E93B8] hover:border-white/[0.14] hover:text-[#E4E6F2]"
                        }`}
                      >
                        <Icon
                          className={`h-4 w-4 shrink-0 ${
                            active ? "text-[#FFB053]" : "text-[#8E93B8]"
                          }`}
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#E4E6F2]">{opt.title}</div>
                          <div className="text-[11px] text-[#8E93B8]">{opt.desc}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* 3b. Local Audio Processing (AI Stem Separation Compute) */}
              <section className="space-y-2.5 rounded-lg border border-white/[0.09] bg-[#101223] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono-num text-[11px] font-semibold uppercase tracking-[0.06em] text-[#8196F8]">
                    Audio / Local Processing
                  </span>
                  <span className="font-mono-num text-[11px] text-[#8E93B8]">
                    {settings?.available_gpu_provider
                      ? `${settings.available_gpu_provider} GPU detected`
                      : "CPU only — GPU toggle falls back to CPU"}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#E4E6F2]">
                      Stem Separation Compute
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#8E93B8]">
                      UVR-MDX-NET-Inst_HQ_3.onnx · saves immediately (no restart)
                    </p>
                  </div>

                  <div
                    role="group"
                    aria-label="Stem Separation Compute"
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
                            active
                              ? "text-[#E4E6F2]"
                              : "text-[#8E93B8] hover:text-[#B8BCD4]"
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full transition-opacity duration-200 ${
                              dev === "gpu" ? "bg-[#6FD39C]" : "bg-[#8196F8]"
                            } ${active ? "opacity-100" : "opacity-30"}`}
                          />
                          <span className="font-mono-num">{dev}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {settings && settings.stem_separator_available === false && (
                  <p className="rounded-lg border border-[#FFB053]/25 bg-[#FFB053]/10 px-3 py-1.5 text-[11px] text-[#FFE0B5]">
                    <span className="font-mono-num">audio-separator</span> /{" "}
                    <span className="font-mono-num">onnxruntime</span> not installed yet in{" "}
                    <span className="font-mono-num">.venv</span> — falls back to Mid/Side STFT bed.
                  </p>
                )}
              </section>

              {/* 4. Collapsible Advanced Drawer (STT, LLM, Baseline, Streaming, Timeouts, Limits, Storage) */}
              <section className="rounded-lg border border-white/[0.09] bg-[#101223]">
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  aria-expanded={showAdvanced}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-[#1C1F38]/60"
                >
                  <div className="min-w-0">
                    <div className="font-mono-num text-[11px] uppercase text-[#FFB053]">
                      {t("settings.advanced")}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-[#8E93B8]">
                      {sttModel} · {llmModel} · base {baselineModel.replace("bulbul:", "")} ·{" "}
                      {enableStreaming ? "stream" : "REST"} · {ttsTimeout}s
                    </div>
                  </div>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-[#8E93B8] transition-transform duration-200 ${
                      showAdvanced ? "rotate-180 text-[#FFB053]" : ""
                    }`}
                  />
                </button>

                <div className="accordion-grid" data-open={showAdvanced ? "true" : "false"}>
                  <div className="accordion-inner">
                    <div className="space-y-4 border-t border-white/[0.09] p-4">
                      {/* Model Overrides */}
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="flex flex-col gap-1">
                          <span className="text-[11px] text-[#8E93B8]">STT Model</span>
                          <PixelSelect
                            ariaLabel="STT Model"
                            value={sttModel}
                            onChange={setSttModel}
                            size="sm"
                            options={(settings?.options.stt_models ?? ["saaras:v4", "saaras:v3"]).map(
                              (m) => ({ value: m, label: m })
                            )}
                          />
                        </div>
                        <div className="flex flex-col gap-1">
                          <span className="text-[11px] text-[#8E93B8]">LLM Model</span>
                          <PixelSelect
                            ariaLabel="LLM Model"
                            value={llmModel}
                            onChange={setLlmModel}
                            size="sm"
                            menuMinWidth={220}
                            options={(
                              settings?.options.llm_models ?? [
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
                          <span className="text-[11px] text-[#8E93B8]">A/B Baseline</span>
                          <PixelSelect
                            ariaLabel="Baseline TTS Model"
                            value={baselineModel}
                            onChange={setBaselineModel}
                            size="sm"
                            align="right"
                            options={(
                              settings?.options.tts_baseline_models ?? [
 "bulbul:v4-flash",
 "bulbul:v3",
                              ]
                            ).map((m) => ({ value: m, label: m }))}
                          />
                        </div>
                      </div>

                      {/* Streaming Toggle */}
                      <button
                        type="button"
                        role="switch"
                        aria-checked={enableStreaming}
                        onClick={() => setEnableStreaming((v) => !v)}
                        className="flex w-full cursor-pointer items-center justify-between rounded-lg border border-white/[0.09] bg-[#1C1F38] px-3 py-2 text-left text-xs transition hover:border-white/[0.16]"
                      >
                        <div>
                          <div className="font-semibold text-[#E4E6F2]">
                            HTTP Streaming (<code className="text-[#E96C2F]">v4-pro</code>)
                          </div>
                          <div className="text-[11px] text-[#8E93B8]">
                            Uses <code>/text-to-speech/stream</code> if enabled on your account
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

                      {/* Timeouts & Concurrency */}
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <label className="flex flex-col gap-1 text-[11px] text-[#8E93B8]">
                          TTS Timeout (s)
                          <input
                            type="number"
                            min={10}
                            max={300}
                            value={ttsTimeout}
                            onChange={(e) => setTtsTimeout(Number(e.target.value))}
                            className="pixel-select px-2.5 py-1.5 font-mono text-xs text-[#E4E6F2]"
                          />
                        </label>
                        <label className="flex flex-col gap-1 text-[11px] text-[#8E93B8]">
                          STT Timeout (s)
                          <input
                            type="number"
                            min={10}
                            max={300}
                            value={sttTimeout}
                            onChange={(e) => setSttTimeout(Number(e.target.value))}
                            className="pixel-select px-2.5 py-1.5 font-mono text-xs text-[#E4E6F2]"
                          />
                        </label>
                        <label className="flex flex-col gap-1 text-[11px] text-[#8E93B8]">
                          LLM Timeout (s)
                          <input
                            type="number"
                            min={10}
                            max={300}
                            value={llmTimeout}
                            onChange={(e) => setLlmTimeout(Number(e.target.value))}
                            className="pixel-select px-2.5 py-1.5 font-mono text-xs text-[#E4E6F2]"
                          />
                        </label>
                        <label className="flex flex-col gap-1 text-[11px] text-[#8E93B8]">
                          TTS Parallelism
                          <input
                            type="number"
                            min={1}
                            max={8}
                            value={concurrency}
                            onChange={(e) => setConcurrency(Number(e.target.value))}
                            className="pixel-select px-2.5 py-1.5 font-mono text-xs text-[#E4E6F2]"
                          />
                        </label>
                      </div>

                      {/* Upload & Cleanup Limits */}
                      <div className="space-y-2 border-t border-white/[0.09] pt-3">
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-mono-num uppercase text-[#6FD39C]">
                            Upload &amp; Cleanup Limits
                          </span>
                          <span className="text-[#8E93B8]">
                            {settings?.public_demo_mode
                              ? "Enforced on hosted Railway demo"
                              : "0 = Unlimited (local default)"}
                          </span>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-3">
                          <label className="flex flex-col gap-1 text-[11px] text-[#8E93B8]">
                            Max Upload (MB)
                            <input
                              type="number"
                              min={0}
                              max={10000}
                              disabled={Boolean(settings?.public_demo_mode)}
                              value={maxUploadMb}
                              onChange={(e) => setMaxUploadMb(Number(e.target.value))}
                              className="pixel-select px-2.5 py-1.5 font-mono text-xs text-[#E4E6F2] disabled:opacity-60"
                            />
                          </label>
                          <label className="flex flex-col gap-1 text-[11px] text-[#8E93B8]">
                            Max Duration (s)
                            <input
                              type="number"
                              min={0}
                              max={86400}
                              disabled={Boolean(settings?.public_demo_mode)}
                              value={maxDurationSec}
                              onChange={(e) => setMaxDurationSec(Number(e.target.value))}
                              className="pixel-select px-2.5 py-1.5 font-mono text-xs text-[#E4E6F2] disabled:opacity-60"
                            />
                          </label>
                          <label className="flex flex-col gap-1 text-[11px] text-[#8E93B8]">
                            {settings?.public_demo_mode ? "Session Cleanup" : "Auto-Clean TTL (h)"}
                            {settings?.public_demo_mode ? (
                              <input
                                type="text"
                                disabled
                                value="Wipes on close"
                                className="pixel-select px-2.5 py-1.5 font-mono text-xs text-[#6FD39C] disabled:opacity-80"
                              />
                            ) : (
                              <input
                                type="number"
                                min={0}
                                max={8760}
                                value={sessionTtlHours}
                                onChange={(e) => setSessionTtlHours(Number(e.target.value))}
                                className="pixel-select px-2.5 py-1.5 font-mono text-xs text-[#E4E6F2] disabled:opacity-60"
                              />
                            )}
                          </label>
                        </div>
                      </div>

                      {/* Local AI Stem Paths (local mode only) */}
                      {!settings?.public_demo_mode && (
                        <div className="space-y-3 border-t border-white/[0.09] pt-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <span className="font-mono-num uppercase text-[#8196F8]">
                              Local AI Stem Paths
                            </span>
                            <span className="text-[#8E93B8]">
                              Applies immediately on save (no restart)
                            </span>
                          </div>

                          <div className="space-y-2.5">
                            {/* Model Weights Directory */}
                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="text-[#B8BCD4]">
                                  Model Weights Folder (<code>UVR-MDX-NET-Inst_HQ_3.onnx</code>)
                                </span>
                                <span
                                  className={`font-mono-num rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                    settings?.stem_model_found
                                      ? "bg-[#6FD39C]/15 text-[#6FD39C]"
                                      : "bg-[#FFB053]/15 text-[#FFB053]"
                                  }`}
                                >
                                  {settings?.stem_model_found ? "Model found" : "Not found"}
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  value={stemModelDir}
                                  onChange={(e) => setStemModelDir(e.target.value)}
                                  placeholder={settings?.stem_default_model_dir || "~/.cache/dubsync/audio-separator-models"}
                                  className="pixel-select min-w-0 flex-1 px-2.5 py-1.5 font-mono text-[11px] text-[#E4E6F2]"
                                />
                                <button
                                  type="button"
                                  onClick={() => void openBrowser("model")}
                                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-white/[0.12] bg-[#1C1F38] px-2.5 py-1.5 text-[11px] font-medium text-[#E4E6F2] transition hover:border-[#8196F8]/60 hover:bg-[#232746]"
                                >
                                  <FolderOpen className="h-3.5 w-3.5 text-[#8196F8]" />
                                  Browse
                                </button>
                                {settings?.stem_default_model_dir &&
                                  stemModelDir !== settings.stem_default_model_dir && (
                                    <button
                                      type="button"
                                      onClick={() => setStemModelDir(settings.stem_default_model_dir || "")}
                                      title="Reset to default cache directory"
                                      className="shrink-0 rounded-md border border-white/[0.09] px-2 py-1.5 text-[11px] text-[#8E93B8] transition hover:text-[#E4E6F2]"
                                    >
                                      Default
                                    </button>
                                  )}
                              </div>
                            </div>

                            {/* ROCm / GPU Shared Library Directory */}
                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="text-[#B8BCD4]">
                                  ROCm / GPU Lib Folder (optional)
                                </span>
                                <span
                                  className={`font-mono-num rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                    !stemGpuLibDir.trim()
                                      ? "bg-white/[0.06] text-[#8E93B8]"
                                      : settings?.stem_gpu_lib_valid
                                        ? "bg-[#6FD39C]/15 text-[#6FD39C]"
                                        : "bg-[#FFB053]/15 text-[#FFB053]"
                                  }`}
                                >
                                  {!stemGpuLibDir.trim()
                                    ? "System default"
                                    : settings?.stem_gpu_lib_valid
                                      ? "GPU libs found"
                                      : "No GPU libs"}
                                </span>
                              </div>
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  value={stemGpuLibDir}
                                  onChange={(e) => setStemGpuLibDir(e.target.value)}
                                  placeholder="e.g. /mnt/dubsync-ml/rocm/lib"
                                  className="pixel-select min-w-0 flex-1 px-2.5 py-1.5 font-mono text-[11px] text-[#E4E6F2]"
                                />
                                <button
                                  type="button"
                                  onClick={() => void openBrowser("gpu_lib")}
                                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-white/[0.12] bg-[#1C1F38] px-2.5 py-1.5 text-[11px] font-medium text-[#E4E6F2] transition hover:border-[#8196F8]/60 hover:bg-[#232746]"
                                >
                                  <FolderOpen className="h-3.5 w-3.5 text-[#8196F8]" />
                                  Browse
                                </button>
                                {stemGpuLibDir && (
                                  <button
                                    type="button"
                                    onClick={() => setStemGpuLibDir("")}
                                    title="Clear custom GPU library folder"
                                    className="shrink-0 rounded-md border border-white/[0.09] px-2 py-1.5 text-[11px] text-[#8E93B8] transition hover:text-[#E4E6F2]"
                                  >
                                    Clear
                                  </button>
                                )}
                              </div>
                            </div>

                            {/* Inline Local Directory Picker */}
                            {browseTarget && (
                              <div className="rounded-lg border border-[#8196F8]/35 bg-[#16182D] p-3">
                                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                                  <div className="min-w-0 text-[11px] font-semibold text-[#E4E6F2]">
                                    Select {browseTarget === "model" ? "Model Weights Folder" : "ROCm / GPU Lib Folder"}
                                  </div>
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => void openBrowser(browseTarget, "/")}
                                      className="rounded border border-white/[0.09] px-1.5 py-0.5 font-mono text-[10px] text-[#B8BCD4] hover:border-[#8196F8]/50 hover:text-[#E4E6F2]"
                                    >
                                      /
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void openBrowser(browseTarget, browseData?.home || "")}
                                      className="rounded border border-white/[0.09] px-1.5 py-0.5 font-mono text-[10px] text-[#B8BCD4] hover:border-[#8196F8]/50 hover:text-[#E4E6F2]"
                                    >
                                      ~
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void openBrowser(browseTarget, "/mnt")}
                                      className="rounded border border-white/[0.09] px-1.5 py-0.5 font-mono text-[10px] text-[#B8BCD4] hover:border-[#8196F8]/50 hover:text-[#E4E6F2]"
                                    >
                                      /mnt
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!browseData?.parent || browseLoading}
                                      onClick={() => browseData?.parent && void openBrowser(browseTarget, browseData.parent)}
                                      className="inline-flex items-center gap-0.5 rounded border border-white/[0.09] px-1.5 py-0.5 text-[10px] text-[#B8BCD4] hover:border-[#8196F8]/50 hover:text-[#E4E6F2] disabled:opacity-40"
                                    >
                                      <ArrowUp className="h-3 w-3" />
                                      Up
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setBrowseTarget(null)}
                                      aria-label="Close directory browser"
                                      className="ml-1 rounded p-0.5 text-[#8E93B8] hover:text-[#E4E6F2]"
                                    >
                                      <X className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </div>

                                <div className="mb-2 flex items-center justify-between gap-2 rounded bg-[#101223] px-2.5 py-1.5 font-mono text-[11px] text-[#B8BCD4]">
                                  <span className="truncate">{browseData?.current || "Loading…"}</span>
                                  <div className="flex shrink-0 items-center gap-1">
                                    {browseData?.has_model && (
                                      <span className="rounded bg-[#6FD39C]/15 px-1.5 py-0.5 font-mono-num text-[10px] text-[#6FD39C]">
                                        .onnx
                                      </span>
                                    )}
                                    {browseData?.has_gpu_libs && (
                                      <span className="rounded bg-[#8196F8]/15 px-1.5 py-0.5 font-mono-num text-[10px] text-[#A8B8FF]">
                                        GPU libs
                                      </span>
                                    )}
                                  </div>
                                </div>

                                {browseErr && (
                                  <p className="mb-2 text-[11px] text-[#FF8E8E]">{browseErr}</p>
                                )}

                                <div className="max-h-40 space-y-0.5 overflow-y-auto rounded bg-[#101223] p-1">
                                  {browseLoading ? (
                                    <div className="flex items-center justify-center gap-1.5 py-4 text-[11px] text-[#8E93B8]">
                                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      Reading folder…
                                    </div>
                                  ) : browseData && browseData.directories.length > 0 ? (
                                    browseData.directories.map((d) => (
                                      <button
                                        key={d.path}
                                        type="button"
                                        onClick={() => void openBrowser(browseTarget, d.path)}
                                        className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-[11px] text-[#E4E6F2] transition hover:bg-[#1C1F38]"
                                      >
                                        <Folder className="h-3.5 w-3.5 shrink-0 text-[#8E93B8]" />
                                        <span className="truncate">{d.name}</span>
                                      </button>
                                    ))
                                  ) : (
                                    <div className="py-3 text-center text-[11px] text-[#8E93B8]">
                                      No subfolders
                                    </div>
                                  )}
                                </div>

                                <div className="mt-2 flex items-center justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setBrowseTarget(null)}
                                    className="rounded-md px-2.5 py-1 text-[11px] text-[#8E93B8] hover:text-[#E4E6F2]"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!browseData?.current || browseLoading}
                                    onClick={() => browseData?.current && applyBrowsedPath(browseData.current)}
                                    className="inline-flex items-center gap-1 rounded-md bg-[#8196F8] px-3 py-1 text-[11px] font-semibold text-[#0B0D18] transition hover:bg-[#9AA9FA] disabled:opacity-50"
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                    Select This Folder
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {/* Local Storage Breakdown (local mode only) */}
                      {settings?.storage && !settings.public_demo_mode && (
                        <div className="rounded-lg border border-white/[0.09] bg-[#1C1F38] p-3">
                          <div className="mb-2 flex items-center justify-between text-xs">
                            <span className="flex items-center gap-1.5 font-semibold text-[#E4E6F2]">
                              <HardDrive className="h-3.5 w-3.5 text-[#6FD39C]" />
                              Local Data Usage
                            </span>
                            <span className="font-mono text-xs font-bold text-[#6FD39C]">
                              {fmtBytes(settings.storage.total_bytes)}
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
                            <div className="rounded-lg bg-[#101223] px-2.5 py-1.5">
                              <div className="text-[#8E93B8]">Uploads</div>
                              <div className="font-mono text-[#E4E6F2]">
                                {fmtBytes(settings.storage.uploads_bytes)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-[#101223] px-2.5 py-1.5">
                              <div className="text-[#8E93B8]">Audio Cache</div>
                              <div className="font-mono text-[#E4E6F2]">
                                {fmtBytes(settings.storage.audio_cache_bytes)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-[#101223] px-2.5 py-1.5">
                              <div className="text-[#8E93B8]">Exports</div>
                              <div className="font-mono text-[#E4E6F2]">
                                {fmtBytes(settings.storage.exports_bytes)}
                              </div>
                            </div>
                            <div className="rounded-lg bg-[#101223] px-2.5 py-1.5">
                              <div className="text-[#8E93B8]">SQLite DB</div>
                              <div className="font-mono text-[#E4E6F2]">
                                {fmtBytes(settings.storage.db_bytes)}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </section>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2.5 border-t border-white/[0.09] bg-[#121428] px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="studio-btn studio-btn-ghost px-4 py-1.5 text-xs"
          >
            {t("settings.close")}
          </button>
          <button
            type="submit"
            disabled={loading || saving || !settings}
            className="studio-btn studio-btn-primary flex items-center gap-1.5 px-5 py-1.5 text-xs disabled:opacity-50"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : savedOk ? (
              <Check className="h-3.5 w-3.5" />
            ) : null}
            {savedOk ? t("settings.saved") : t("settings.save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

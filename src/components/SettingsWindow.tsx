import React, { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import {
  Check,
  CheckCircle2,
  Download,
  FolderOpen,
  HardDriveDownload,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import { BrandIcon } from "./BrandIcon";
import { NetworkSettingsTab } from "./NetworkSettingsTab";
import { formatStunDiagnosticOutput } from "../utils/natFormat";
import {
  AppSettings,
  CoreDownloadProgress,
  CoreOverview,
  LogEntry,
  RemoteRelease,
  RunnerSnapshot,
} from "../types/easytier";

interface SettingsWindowProps {
  settings: AppSettings;
  isDark: boolean;
  initialTab: string;
  onSettingsChange: (next: AppSettings) => void;
}

const ACCENT_OPTIONS: { id: AppSettings["accent"]; label: string; color: string }[] = [
  { id: "cyan", label: "天青", color: "#008CE6" },
  { id: "blue", label: "海蓝", color: "#0067C0" },
  { id: "indigo", label: "靛蓝", color: "#5B5FC7" },
  { id: "teal", label: "青绿", color: "#038387" },
  { id: "rose", label: "玫瑰", color: "#C22D65" },
];

const MIRROR_PRESETS = [
  { label: "GitHub 官方直连", value: "" },
  { label: "ghfast.top 镜像加速", value: "https://ghfast.top/" },
  { label: "gh-proxy.com 镜像加速", value: "https://gh-proxy.com/" },
  { label: "自定义代理前缀...", value: "__custom__" },
];

export const SettingsWindow: React.FC<SettingsWindowProps> = ({
  settings,
  isDark,
  initialTab,
  onSettingsChange,
}) => {
  const [tab, setTab] = useState<string>(initialTab || "network");
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [coreOverview, setCoreOverview] = useState<CoreOverview | null>(null);
  const [remoteReleases, setRemoteReleases] = useState<RemoteRelease[]>([]);
  const [checkingReleases, setCheckingReleases] = useState(false);
  const [releaseError, setReleaseError] = useState("");
  const [downloadProg, setDownloadProg] = useState<CoreDownloadProgress | null>(null);
  const [coreActionMsg, setCoreActionMsg] = useState("");

  const [runner, setRunner] = useState<RunnerSnapshot>({
    running: false,
    starting: false,
    profileId: "",
    profileName: "",
    networkName: "",
    coreVersion: "",
    localIpv4: "",
    localHostname: "",
    localNat: "",
    peers: [],
    lastError: "",
    isAdmin: true,
    serviceReady: false,
  });
  const [svcBusy, setSvcBusy] = useState(false);
  const [svcMsg, setSvcMsg] = useState("");

  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [diagOutput, setDiagOutput] = useState<string>("");
  const [diagCmd, setDiagCmd] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (initialTab) setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const refreshCore = async () => {
    try {
      const ov = await invoke<CoreOverview>("get_core_overview");
      setCoreOverview(ov);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    refreshCore();
    invoke<RunnerSnapshot>("get_runner_status").then(setRunner).catch(() => {});
    invoke<LogEntry[]>("get_logs").then(setLogs).catch(() => {});

    const u1 = listen<string>("settings-select-tab", (e) => {
      if (e.payload) setTab(e.payload);
    });
    const u2 = listen<RunnerSnapshot>("et-status-update", (e) => setRunner(e.payload));
    const u3 = listen<LogEntry>("et-log", (e) => {
      setLogs((prev) => [...prev.slice(-499), e.payload]);
    });
    const u4 = listen<CoreDownloadProgress>("core-download-progress", (e) => {
      setDownloadProg(e.payload);
      if (e.payload.stage === "done") {
        refreshCore();
      }
    });

    return () => {
      u1.then((f) => f());
      u2.then((f) => f());
      u3.then((f) => f());
      u4.then((f) => f());
    };
  }, []);

  const handleCheckReleases = async () => {
    setCheckingReleases(true);
    setReleaseError("");
    try {
      // Save mirror & channel first so backend uses the latest selection
      await invoke("save_settings", { settings: draft, isDark });
      const list = await invoke<RemoteRelease[]>("check_core_releases", {
        includePrerelease: draft.coreChannel === "prerelease",
      });
      setRemoteReleases(list);
    } catch (e) {
      setReleaseError(String(e));
    } finally {
      setCheckingReleases(false);
    }
  };

  useEffect(() => {
    if (tab === "core" && remoteReleases.length === 0 && !checkingReleases) {
      handleCheckReleases();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const persistDraft = async (next: AppSettings) => {
    setSaving(true);
    try {
      const effectiveDark =
        next.themeMode === "dark"
          ? true
          : next.themeMode === "light"
          ? false
          : window.matchMedia("(prefers-color-scheme: dark)").matches;
      const saved = await invoke<AppSettings>("save_settings", {
        settings: next,
        isDark: effectiveDark,
      });
      onSettingsChange(saved);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 1400);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleRun = async (profileId: string, start: boolean) => {
    if (start) {
      const snap = await invoke<RunnerSnapshot>("start_network", { profileId });
      setRunner(snap);
    } else {
      await invoke("stop_network");
    }
  };

  const handleDownloadCore = async (rel: RemoteRelease) => {
    setCoreActionMsg("");
    setReleaseError("");
    try {
      await invoke("install_core_version", {
        tag: rel.tag,
        downloadUrl: rel.downloadUrl,
        autoSwitch: true,
      });
      setCoreActionMsg(`已独立安装并热切换到核心 ${rel.tag}（GUI 无需重启）`);
      await refreshCore();
    } catch (e) {
      setReleaseError(String(e));
    }
  };

  const handleSwitchCore = async (version: string) => {
    setCoreActionMsg("");
    setReleaseError("");
    try {
      await invoke("switch_core_version", { version });
      setCoreActionMsg(`已热切换当前核心至 ${version}`);
      await refreshCore();
    } catch (e) {
      setReleaseError(String(e));
    }
  };

  const handleDeleteCore = async (version: string) => {
    setCoreActionMsg("");
    setReleaseError("");
    try {
      await invoke("remove_core_version", { version });
      setCoreActionMsg(`已删除核心缓存 ${version}`);
      await refreshCore();
    } catch (e) {
      setReleaseError(String(e));
    }
  };

  const handleImportCore = async () => {
    try {
      const file = await open({
        multiple: false,
        filters: [
          { name: "EasyTier 核心压缩包或程序", extensions: ["zip", "exe"] },
        ],
      });
      if (!file || typeof file !== "string") return;
      const installed = await invoke<{ version: string }>("import_core_file", {
        filePath: file,
        autoSwitch: true,
      });
      setCoreActionMsg(`已离线导入并启用核心 ${installed.version}`);
      await refreshCore();
    } catch (e) {
      setReleaseError(String(e));
    }
  };

  const handleChooseCoreDir = async () => {
    const dir = await open({ directory: true, multiple: false });
    if (dir && typeof dir === "string") {
      const next = { ...draft, customCoreDir: dir };
      setDraft(next);
      await persistDraft(next);
      await refreshCore();
    }
  };

  const handleRunDiagnostic = async (cmd: string) => {
    setDiagCmd(cmd);
    setDiagOutput("查询中...");
    try {
      const out = await invoke<string>("run_cli_diagnostic", { subcommand: cmd });
      if (cmd === "stun" && out) {
        setDiagOutput(formatStunDiagnosticOutput(out));
      } else {
        setDiagOutput(out || "(无输出)");
      }
    } catch (e) {
      setDiagOutput(`执行失败: ${e}`);
    }
  };

  const livePreviewAppearance = async (patch: Partial<AppSettings>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    onSettingsChange(next);
    const effectiveDark =
      next.themeMode === "dark"
        ? true
        : next.themeMode === "light"
        ? false
        : window.matchMedia("(prefers-color-scheme: dark)").matches;
    await invoke("apply_backdrop_all", {
      material: next.backdrop,
      dark: effectiveDark,
      themeMode: next.themeMode,
      accent: next.accent,
      hubIcon: next.hubIcon,
    }).catch(() => {});
    if (patch.windowSizeMode !== undefined || patch.windowLockPosition !== undefined) {
      await invoke("apply_main_window_mode", {
        sizeMode: next.windowSizeMode || "fixed",
        lockPosition: next.windowLockPosition ?? true,
      }).catch(() => {});
    }
  };

  const installedSet = useMemo(
    () => new Set((coreOverview?.installed ?? []).map((c) => c.version)),
    [coreOverview]
  );

  return (
    <div className="h-full w-full flex flex-col select-none">
      {/* Titlebar (40px, draggable) */}
      <header
        data-tauri-drag-region
        className="h-[40px] px-4 flex items-center justify-between shrink-0"
        style={{ borderBottom: "1px solid var(--nd-border)" }}
      >
        <div data-tauri-drag-region className="flex items-center gap-2">
          <Settings size={15} />
          <span data-tauri-drag-region className="text-[13px] font-semibold">
            设置 — Etier
          </span>
        </div>
        <button
          onClick={() => getCurrentWindow().close()}
          className="nd-title-btn"
          title="关闭设置"
        >
          <X size={13} />
        </button>
      </header>

      {/* Pivot Tabs */}
      <nav
        className="px-4 flex items-center overflow-x-auto shrink-0"
        style={{ borderBottom: "1px solid var(--nd-border)" }}
      >
        {[
          { id: "network", label: "网络与节点" },
          { id: "core", label: "核心管理" },
          { id: "general", label: "常规与透明主题" },
          { id: "logs", label: "日志与诊断" },
          { id: "about", label: "关于" },
        ].map((item) => (
          <button
            key={item.id}
            data-active={tab === item.id}
            onClick={() => setTab(item.id)}
            className="nd-pivot"
          >
            {item.label}
          </button>
        ))}
      </nav>

      {/* Scrollable Page Content */}
      <div className="flex-1 overflow-y-auto thin-scroll p-4">
        {/* TAB 1: OFFICIAL NETWORK & ADVANCED SETTINGS */}
        {tab === "network" && (
          <NetworkSettingsTab
            settings={draft}
            runner={runner}
            onUpdateSettings={setDraft}
            onSaveAndApply={persistDraft}
            onToggleRun={handleToggleRun}
          />
        )}

        {/* TAB 2: INDEPENDENT EASYTIER CORE MANAGER */}
        {tab === "core" && (
          <div className="space-y-3">
            {/* Active Core Card */}
            <div className="nd-card p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[13px] font-semibold">当前 EasyTier 独立核心</span>
                    <span
                      className="text-[11px] px-2 py-0.5 rounded-full font-semibold"
                      style={{
                        background: coreOverview?.activeVersion
                          ? "var(--nd-success-bg)"
                          : "var(--nd-warn-bg)",
                        color: coreOverview?.activeVersion
                          ? "var(--nd-success)"
                          : "var(--nd-warn)",
                      }}
                    >
                      {coreOverview?.activeVersion
                        ? `${coreOverview.activeVersion}${runner.running ? " · 运行中" : " · 已就绪"}`
                        : "未安装核心"}
                    </span>
                    <span
                      className="text-[10.5px] px-1.5 py-0.5 rounded font-mono"
                      style={{ background: "var(--nd-card-hover)", color: "var(--nd-text3)" }}
                    >
                      windows-{coreOverview?.arch || "x86_64"}
                    </span>
                  </div>
                  <div
                    className="text-[11.5px] mt-1 font-mono break-all select-text"
                    style={{ color: "var(--nd-text2)" }}
                  >
                    {coreOverview?.coreRootDir || "读取中..."}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => invoke("open_core_directory")}
                    className="nd-btn"
                    title="在资源管理器中打开核心目录"
                  >
                    <FolderOpen size={13} /> 打开目录
                  </button>
                  <button onClick={handleChooseCoreDir} className="nd-btn">
                    更改位置
                  </button>
                </div>
              </div>

              <div className="text-[11.5px]" style={{ color: "var(--nd-text3)" }}>
                本程序<strong>完全不内置打包</strong> <code>easytier-core.exe</code> 与{" "}
                <code>easytier-cli.exe</code>；所有核心版本均独立存放在上方目录，可单独升级、回滚或替换。
              </div>
            </div>

            {/* Download / Mirror / Channel Controls */}
            <div className="nd-card p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-[13px] font-semibold">在线拉取官方核心（热更新）</div>
                  <div className="text-[11.5px]" style={{ color: "var(--nd-text2)" }}>
                    来源：github.com/EasyTier/EasyTier Releases
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button onClick={handleImportCore} className="nd-btn">
                    <HardDriveDownload size={13} /> 离线导入 ZIP/EXE
                  </button>
                  <button
                    onClick={handleCheckReleases}
                    disabled={checkingReleases}
                    className="nd-btn-primary"
                  >
                    <RefreshCw size={12} className={checkingReleases ? "animate-spin" : ""} />
                    {checkingReleases ? "检查中..." : "检查更新"}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[11px]" style={{ color: "var(--nd-text3)" }}>
                    下载加速镜像源
                  </label>
                  <select
                    className="nd-select w-full"
                    value={
                      MIRROR_PRESETS.some(
                        (m) => m.value !== "__custom__" && m.value === draft.coreMirror
                      )
                        ? draft.coreMirror
                        : "__custom__"
                    }
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === "__custom__") {
                        setDraft({ ...draft, coreMirror: "https://" });
                      } else {
                        setDraft({ ...draft, coreMirror: v });
                      }
                    }}
                  >
                    {MIRROR_PRESETS.map((m) => (
                      <option key={m.label} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                  {!MIRROR_PRESETS.some(
                    (m) => m.value !== "__custom__" && m.value === draft.coreMirror
                  ) && (
                    <input
                      className="nd-input font-mono text-[11.5px] mt-1"
                      placeholder="例如 https://my-proxy.example.com/"
                      value={draft.coreMirror}
                      onChange={(e) => setDraft({ ...draft, coreMirror: e.target.value })}
                    />
                  )}
                </div>

                <div className="space-y-1">
                  <label className="text-[11px]" style={{ color: "var(--nd-text3)" }}>
                    更新通道
                  </label>
                  <select
                    className="nd-select w-full"
                    value={draft.coreChannel}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        coreChannel: e.target.value as "stable" | "prerelease",
                      })
                    }
                  >
                    <option value="stable">正式稳定版 (Stable)</option>
                    <option value="prerelease">包含预览版 (Pre-release)</option>
                  </select>
                </div>
              </div>

              {/* Download Progress Bar */}
              {downloadProg && downloadProg.stage !== "done" && downloadProg.stage !== "error" && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex justify-between text-[11.5px]">
                    <span style={{ color: "var(--nd-accent)" }}>{downloadProg.message}</span>
                    <span className="font-mono">{downloadProg.progress}%</span>
                  </div>
                  <div
                    className="w-full h-1.5 rounded-full overflow-hidden"
                    style={{ background: "var(--nd-border-strong)" }}
                  >
                    <div
                      className="h-full rounded-full transition-all duration-200"
                      style={{
                        width: `${downloadProg.progress}%`,
                        background: "var(--nd-accent)",
                      }}
                    />
                  </div>
                </div>
              )}

              {coreActionMsg && (
                <div
                  className="text-[12px] px-2.5 py-1.5 rounded-lg flex items-center gap-1.5"
                  style={{ background: "var(--nd-success-bg)", color: "var(--nd-success)" }}
                >
                  <CheckCircle2 size={14} /> {coreActionMsg}
                </div>
              )}

              {releaseError && (
                <div
                  className="text-[12px] px-2.5 py-1.5 rounded-lg"
                  style={{ background: "var(--nd-error-bg)", color: "var(--nd-error)" }}
                >
                  {releaseError}
                </div>
              )}

              {/* Remote Official Releases List */}
              {remoteReleases.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  <div className="text-[12px] font-medium" style={{ color: "var(--nd-text2)" }}>
                    官方可下载版本
                  </div>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto thin-scroll pr-0.5">
                    {remoteReleases.map((rel, i) => {
                      const isInstalled = installedSet.has(rel.tag);
                      const isActive = coreOverview?.activeVersion === rel.tag;
                      return (
                        <div
                          key={rel.tag}
                          className="flex items-center justify-between p-2.5 rounded-lg"
                          style={{
                            background: i === 0 ? "var(--nd-accent-subtle)" : "var(--nd-card-hover)",
                            border:
                              i === 0
                                ? "1px solid var(--nd-accent)"
                                : "1px solid var(--nd-border)",
                          }}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[13px] font-semibold">{rel.tag}</span>
                              {i === 0 && (
                                <span
                                  className="text-[10px] px-1.5 py-0.2 rounded font-semibold"
                                  style={{
                                    background: "var(--nd-accent)",
                                    color: "var(--nd-on-accent)",
                                  }}
                                >
                                  最新
                                </span>
                              )}
                              {rel.prerelease && (
                                <span
                                  className="text-[10px] px-1.5 py-0.2 rounded"
                                  style={{ background: "var(--nd-warn-bg)", color: "var(--nd-warn)" }}
                                >
                                  预览版
                                </span>
                              )}
                              {rel.publishedAt && (
                                <span className="text-[11px]" style={{ color: "var(--nd-text3)" }}>
                                  {rel.publishedAt}
                                </span>
                              )}
                            </div>
                            <div
                              className="text-[11px] font-mono truncate"
                              style={{ color: "var(--nd-text3)" }}
                            >
                              {rel.assetName}
                            </div>
                          </div>

                          <div className="shrink-0 ml-2">
                            {isActive ? (
                              <span
                                className="text-[11.5px] font-semibold px-2 py-1 rounded"
                                style={{
                                  background: "var(--nd-success-bg)",
                                  color: "var(--nd-success)",
                                }}
                              >
                                当前使用
                              </span>
                            ) : isInstalled ? (
                              <button
                                onClick={() => handleSwitchCore(rel.tag)}
                                className="nd-btn"
                              >
                                <RotateCcw size={12} /> 热切换
                              </button>
                            ) : (
                              <button
                                onClick={() => handleDownloadCore(rel)}
                                className="nd-btn-primary"
                              >
                                <Download size={12} /> 下载并启用
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            {/* Installed Local Versions (Multi-version Coexistence / Rollback) */}
            <div className="nd-card p-3.5 space-y-2">
              <div className="text-[13px] font-semibold">
                本地已缓存核心版本 ({coreOverview?.installed.length ?? 0})
              </div>
              {!coreOverview?.installed.length ? (
                <div className="text-[12px] py-2" style={{ color: "var(--nd-text3)" }}>
                  暂无已安装核心，请点击上方「下载并启用」或「离线导入 ZIP/EXE」。
                </div>
              ) : (
                <div className="space-y-1.5">
                  {coreOverview.installed.map((item) => (
                    <div
                      key={item.version}
                      className="flex items-center justify-between p-2.5 rounded-lg"
                      style={{
                        background: "var(--nd-card-hover)",
                        border: item.isActive
                          ? "1px solid var(--nd-success)"
                          : "1px solid var(--nd-border)",
                      }}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-semibold">{item.version}</span>
                          {item.isActive && (
                            <span
                              className="text-[10px] px-1.5 py-0.2 rounded font-semibold"
                              style={{
                                background: "var(--nd-success-bg)",
                                color: "var(--nd-success)",
                              }}
                            >
                              当前启用
                            </span>
                          )}
                          {item.hasWintun && (
                            <span
                              className="text-[10px] px-1.5 py-0.2 rounded"
                              style={{ background: "var(--nd-card)", color: "var(--nd-text3)" }}
                            >
                              wintun.dll ✓
                            </span>
                          )}
                        </div>
                        <div
                          className="text-[11px] font-mono truncate"
                          style={{ color: "var(--nd-text3)" }}
                        >
                          {item.detectedVersion || item.path}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {!item.isActive && (
                          <>
                            <button
                              onClick={() => handleSwitchCore(item.version)}
                              className="nd-btn"
                            >
                              切换
                            </button>
                            <button
                              onClick={() => handleDeleteCore(item.version)}
                              className="nd-btn"
                              style={{ color: "var(--nd-error)" }}
                              title="删除此版本"
                            >
                              <Trash2 size={12} />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 3: GENERAL & WIN11 TRANSPARENCY THEME */}
        {tab === "general" && (
          <div className="space-y-3">
            {/* Win11 Backdrop Transparency Card */}
            <div className="nd-card p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-semibold">Windows 11 透明材质</div>
                  <div className="text-[12px]" style={{ color: "var(--nd-text2)" }}>
                    原生调用 DWM 云母 / 亚克力毛玻璃透视桌面壁纸
                  </div>
                </div>
                <div className="nd-segment-box shrink-0">
                  {[
                    { id: "mica", label: "Mica" },
                    { id: "tabbed", label: "Mica Alt" },
                    { id: "acrylic", label: "亚克力" },
                    { id: "solid", label: "纯色" },
                  ].map((m) => (
                    <button
                      key={m.id}
                      data-active={draft.backdrop === m.id}
                      onClick={() =>
                        livePreviewAppearance({ backdrop: m.id as AppSettings["backdrop"] })
                      }
                      className="nd-segment"
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="h-px" style={{ background: "var(--nd-border)" }} />

              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-semibold">深浅色外观</div>
                  <div className="text-[12px]" style={{ color: "var(--nd-text2)" }}>
                    自动跟随 Windows 系统或手动锁定
                  </div>
                </div>
                <div className="nd-segment-box shrink-0">
                  {[
                    { id: "system", label: "跟随系统" },
                    { id: "light", label: "浅色" },
                    { id: "dark", label: "深色" },
                  ].map((t) => (
                    <button
                      key={t.id}
                      data-active={draft.themeMode === t.id}
                      onClick={() =>
                        livePreviewAppearance({ themeMode: t.id as AppSettings["themeMode"] })
                      }
                      className="nd-segment"
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="h-px" style={{ background: "var(--nd-border)" }} />

              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-semibold">主题强调色</div>
                  <div className="text-[12px]" style={{ color: "var(--nd-text2)" }}>
                    按钮、开关和雷达中心光环的颜色
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {ACCENT_OPTIONS.map((a) => (
                    <button
                      key={a.id}
                      title={a.label}
                      onClick={() => livePreviewAppearance({ accent: a.id })}
                      className="w-6 h-6 rounded-full cursor-pointer border-2 transition-transform hover:scale-110"
                      style={{
                        background: a.color,
                        borderColor:
                          draft.accent === a.id ? "var(--nd-text)" : "transparent",
                      }}
                    />
                  ))}
                </div>
              </div>

              <div className="h-px" style={{ background: "var(--nd-border)" }} />

              <div className="flex items-center justify-between gap-3">
                <span className="text-[13px] font-semibold">本机雷达中心图标</span>
                <div className="nd-segment-box">
                  {[
                    { id: "auto", label: "自动" },
                    { id: "desktop", label: "台式机" },
                    { id: "laptop", label: "笔记本" },
                  ].map((h) => (
                    <button
                      key={h.id}
                      data-active={draft.hubIcon === h.id}
                      onClick={() =>
                        livePreviewAppearance({ hubIcon: h.id as AppSettings["hubIcon"] })
                      }
                      className="nd-segment"
                    >
                      {h.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="h-px" style={{ background: "var(--nd-border)" }} />

              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-semibold">主窗口比例</div>
                  <div className="text-[12px]" style={{ color: "var(--nd-text2)" }}>
                    默认竖屏 9:16 固定大小，可切换为自由缩放（设置窗口始终自由）
                  </div>
                </div>
                <div className="nd-segment-box shrink-0">
                  {[
                    { id: "fixed", label: "固定 9:16" },
                    { id: "free", label: "自由比例" },
                  ].map((m) => (
                    <button
                      key={m.id}
                      data-active={(draft.windowSizeMode || "fixed") === m.id}
                      onClick={() =>
                        livePreviewAppearance({
                          windowSizeMode: m.id as AppSettings["windowSizeMode"],
                        })
                      }
                      className="nd-segment"
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="h-px" style={{ background: "var(--nd-border)" }} />

              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[13px] font-semibold">主窗口位置</div>
                  <div className="text-[12px]" style={{ color: "var(--nd-text2)" }}>
                    默认固定停靠在屏幕右下角任务栏上方，解锁后可自由拖动
                  </div>
                </div>
                <div className="nd-segment-box shrink-0">
                  <button
                    data-active={draft.windowLockPosition !== false}
                    onClick={() => livePreviewAppearance({ windowLockPosition: true })}
                    className="nd-segment"
                  >
                    固定右下角
                  </button>
                  <button
                    data-active={draft.windowLockPosition === false}
                    onClick={() => livePreviewAppearance({ windowLockPosition: false })}
                    className="nd-segment"
                  >
                    解锁位置
                  </button>
                </div>
              </div>
            </div>

            {/* Behavior Card */}
            <div className="nd-card p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[13px] font-medium">登录 Windows 时自动启动</div>
                  <div className="text-[11.5px]" style={{ color: "var(--nd-text3)" }}>
                    写入当前用户启动项，开机静默驻留托盘
                  </div>
                </div>
                <button
                  type="button"
                  data-checked={draft.autoStart}
                  onClick={() => setDraft({ ...draft, autoStart: !draft.autoStart })}
                  className="nd-toggle"
                />
              </div>

              <div className="h-px" style={{ background: "var(--nd-border)" }} />

              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[13px] font-medium">启动后自动连接上次网络</div>
                  <div className="text-[11.5px]" style={{ color: "var(--nd-text3)" }}>
                    检测到独立核心就绪后自动拉起组网
                  </div>
                </div>
                <button
                  type="button"
                  data-checked={draft.autoConnect}
                  onClick={() => setDraft({ ...draft, autoConnect: !draft.autoConnect })}
                  className="nd-toggle"
                />
              </div>

              <div className="h-px" style={{ background: "var(--nd-border)" }} />

              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[13px] font-medium">关闭主窗口时最小化到系统托盘</div>
                  <div className="text-[11.5px]" style={{ color: "var(--nd-text3)" }}>
                    保持 EasyTier 组网在后台持续在线
                  </div>
                </div>
                <button
                  type="button"
                  data-checked={draft.closeToTray}
                  onClick={() => setDraft({ ...draft, closeToTray: !draft.closeToTray })}
                  className="nd-toggle"
                />
              </div>
            </div>

            {/* One-Time Service Authorization / Admin Privilege Card */}
            <div className="nd-card p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <ShieldAlert
                    size={18}
                    className="shrink-0"
                    style={{
                      color:
                        runner.serviceReady || runner.isAdmin
                          ? "var(--nd-success)"
                          : "var(--nd-warn)",
                    }}
                  />
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold">
                      {runner.serviceReady
                        ? "后台免提权服务：已启用（后续无需管理员启动）"
                        : runner.isAdmin
                        ? "当前为临时管理员模式（建议安装免提权服务）"
                        : "后台免提权服务：未安装"}
                    </div>
                    <div className="text-[11.5px]" style={{ color: "var(--nd-text3)" }}>
                      安装系统服务 EtierService 仅需授权一次，之后普通双击启动与开机自启均不再弹 UAC
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {runner.serviceReady ? (
                    <button
                      disabled={svcBusy}
                      onClick={async () => {
                        setSvcBusy(true);
                        setSvcMsg("");
                        try {
                          await invoke("uninstall_service");
                          const st = await invoke<RunnerSnapshot>("get_runner_status");
                          setRunner(st);
                          setSvcMsg("已卸载后台服务");
                        } catch (e) {
                          setSvcMsg(String(e));
                        } finally {
                          setSvcBusy(false);
                        }
                      }}
                      className="nd-btn"
                      style={{ color: "var(--nd-error)" }}
                    >
                      {svcBusy ? "卸载中..." : "卸载服务"}
                    </button>
                  ) : (
                    <>
                      <button
                        disabled={svcBusy}
                        onClick={async () => {
                          setSvcBusy(true);
                          setSvcMsg("");
                          try {
                            const ok = await invoke<boolean>("install_service");
                            const st = await invoke<RunnerSnapshot>("get_runner_status");
                            setRunner(st);
                            setSvcMsg(
                              ok ? "免提权服务已启动！后续启动不再弹出 UAC" : "服务安装未完成，请确认 UAC 授权"
                            );
                          } catch (e) {
                            setSvcMsg(String(e));
                          } finally {
                            setSvcBusy(false);
                          }
                        }}
                        className="nd-btn-primary"
                      >
                        {svcBusy ? "授权中..." : "一键永久授权"}
                      </button>
                      {!runner.isAdmin && (
                        <button
                          onClick={() => invoke("restart_as_admin")}
                          className="nd-btn"
                        >
                          临时提权
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
              {svcMsg && (
                <div className="text-[11.5px]" style={{ color: "var(--nd-accent)" }}>
                  {svcMsg}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: LOGS & CLI DIAGNOSTICS */}
        {tab === "logs" && (
          <div className="space-y-3">
            {/* Quick easytier-cli Diagnostics */}
            <div className="nd-card p-3.5 space-y-2">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <span className="text-[12.5px] font-semibold flex items-center gap-1.5">
                  <Terminal size={14} /> easytier-cli 实时诊断查询
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { cmd: "node", label: "本机信息" },
                    { cmd: "peer", label: "对端列表" },
                    { cmd: "route", label: "路由表" },
                    { cmd: "connector", label: "连接器" },
                    { cmd: "stun", label: "NAT 检测" },
                  ].map((c) => (
                    <button
                      key={c.cmd}
                      onClick={() => handleRunDiagnostic(c.cmd)}
                      className={diagCmd === c.cmd ? "nd-btn-primary" : "nd-btn"}
                      style={{ padding: "3px 8px", fontSize: "11.5px" }}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              </div>
              {diagOutput && (
                <pre
                  className="p-2.5 rounded-lg font-mono text-[11px] overflow-x-auto max-h-44 thin-scroll select-text m-0"
                  style={{
                    background: "var(--nd-dialog)",
                    border: "1px solid var(--nd-border)",
                    color: "var(--nd-text2)",
                  }}
                >
                  {diagOutput}
                </pre>
              )}
            </div>

            {/* Live Core Output Stream */}
            <div className="nd-card p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-semibold">
                  easytier-core 实时日志 ({logs.length})
                </span>
                <div className="flex gap-1.5">
                  <button
                    onClick={() =>
                      navigator.clipboard.writeText(
                        logs.map((l) => `[${l.time} ${l.level}] ${l.message}`).join("\n")
                      )
                    }
                    className="nd-btn"
                  >
                    复制全部
                  </button>
                  <button
                    onClick={async () => {
                      await invoke("clear_logs");
                      setLogs([]);
                    }}
                    className="nd-btn"
                  >
                    清空
                  </button>
                </div>
              </div>

              <div
                className="p-2.5 rounded-lg font-mono text-[11px] space-y-0.5 overflow-auto max-h-[300px] thin-scroll select-text"
                style={{
                  background: "var(--nd-dialog)",
                  border: "1px solid var(--nd-border)",
                }}
              >
                {logs.length === 0 ? (
                  <div style={{ color: "var(--nd-text3)" }}>暂无核心日志输出...</div>
                ) : (
                  logs.map((l, idx) => (
                    <div key={idx} className="whitespace-pre-wrap break-all">
                      <span style={{ color: "var(--nd-text3)" }}>[{l.time}] </span>
                      <span
                        style={{
                          color:
                            l.level === "ERROR"
                              ? "var(--nd-error)"
                              : l.level === "WARN"
                              ? "var(--nd-warn)"
                              : "var(--nd-text2)",
                        }}
                      >
                        {l.message}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: ABOUT */}
        {tab === "about" && (
          <div className="space-y-3">
            <div className="nd-card p-4 flex items-center gap-4">
              <BrandIcon size={54} className="shrink-0" />
              <div className="space-y-0.5">
                <div className="text-[15px] font-bold">Etier</div>
                <div className="text-[12px]" style={{ color: "var(--nd-text2)" }}>
                  GUI 外壳版本：v1.0.4
                </div>
                <div className="text-[12px]" style={{ color: "var(--nd-accent)" }}>
                  EasyTier 核心版本：{coreOverview?.activeVersion || "未安装"}（完全独立托管，支持单独热更新）
                </div>
              </div>
            </div>

            <div className="nd-card p-3.5 text-[12px] leading-relaxed space-y-2" style={{ color: "var(--nd-text2)" }}>
              <p className="m-0">
                <strong>架构特点：</strong>GUI 客户端仅负责雷达可视化、Windows 11 DWM Mica/Acrylic 透明外观、配置生成与生命周期托管；<code>easytier-core.exe</code> 与 <code>easytier-cli.exe</code> 独立存放在外部用户目录（或同级便携目录），支持在线检查 GitHub Releases 单独热更新、多版本共存一键回滚与离线导入。
              </p>
              <p className="m-0">
                组网核心由开源项目 <strong>EasyTier</strong> 驱动。
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Bottom Action Bar (52px) */}
      <footer
        className="h-[52px] px-4 flex items-center justify-between shrink-0"
        style={{ borderTop: "1px solid var(--nd-border)" }}
      >
        <div className="text-[12px]" style={{ color: "var(--nd-success)" }}>
          {savedNotice && (
            <span className="flex items-center gap-1">
              <Check size={14} /> 设置已保存并生效
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => getCurrentWindow().close()}
            className="nd-btn"
            style={{ padding: "5px 15px" }}
          >
            关闭
          </button>
          <button
            disabled={saving}
            onClick={() => persistDraft(draft)}
            className="nd-btn-primary"
            style={{ padding: "5px 18px" }}
          >
            {saving ? "保存中..." : "保存"}
          </button>
        </div>
      </footer>
    </div>
  );
};

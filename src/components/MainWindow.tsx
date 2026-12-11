import React, { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  Activity,
  ChevronDown,
  Copy,
  Laptop,
  LayoutGrid,
  Monitor,
  Network,
  RefreshCw,
  Server,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  X,
  Check,
  Radio,
} from "lucide-react";
import { BrandIcon } from "./BrandIcon";
import { formatNatType } from "../utils/natFormat";
import {
  formatBytes,
  formatRate,
  getPeerTrafficKey,
  PeerTrafficStats,
  TrafficSeriesPoint,
  TrafficTracker,
} from "../utils/trafficStats";
import {
  AppSettings,
  CoreOverview,
  PeerNode,
  RemoteRelease,
  RunnerSnapshot,
} from "../types/easytier";

interface MainWindowProps {
  settings: AppSettings;
  isDark: boolean;
  onSettingsChange: (next: AppSettings) => void;
}

function guessDeviceKind(hostname: string): "phone" | "laptop" | "server" | "desktop" {
  const h = hostname.toLowerCase();
  if (h.includes("iphone") || h.includes("android") || h.includes("phone") || h.includes("mi") || h.includes("pixel")) {
    return "phone";
  }
  if (h.includes("macbook") || h.includes("laptop") || h.includes("notebook") || h.includes("thinkpad") || h.includes("air") || h.includes("pro")) {
    return "laptop";
  }
  if (h.includes("nas") || h.includes("server") || h.includes("vps") || h.includes("public") || h.includes("relay") || h.includes("linux") || h.includes("ubuntu") || h.includes("debian")) {
    return "server";
  }
  return "desktop";
}

/**
 * Pixel-aligned 16x16 Radar glyph (1:1 CSS px) designed for crisp rendering on 100% DPI / 1080p displays.
 */
function RadarTabIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M8 4.8A3.2 3.2 0 0 1 11.2 8"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.7"
      />
      <line
        x1="8"
        y1="8"
        x2="12"
        y2="4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="8" cy="8" r="1.6" fill="currentColor" />
    </svg>
  );
}

/**
 * Pixel-aligned 16x16 List glyph (integer pixel rows) designed for crisp rendering on 100% DPI / 1080p displays.
 */
function ListTabIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
      aria-hidden="true"
    >
      <rect x="2" y="3" width="2" height="2" rx="0.6" fill="currentColor" />
      <rect x="5" y="3" width="9" height="2" rx="1" fill="currentColor" />
      <rect x="2" y="7" width="2" height="2" rx="0.6" fill="currentColor" />
      <rect x="5" y="7" width="9" height="2" rx="1" fill="currentColor" />
      <rect x="2" y="11" width="2" height="2" rx="0.6" fill="currentColor" />
      <rect x="5" y="11" width="9" height="2" rx="1" fill="currentColor" />
    </svg>
  );
}

/** Compact live SVG area sparkline for the Tech Topology (Next) theme */
function MiniSparkline({
  values,
  stroke,
  gradId,
}: {
  values: number[];
  stroke: string;
  gradId: string;
}) {
  const w = 132;
  const h = 30;
  const maxVal = Math.max(1024, ...values);
  const pts = values.map((v, i) => {
    const x = values.length > 1 ? (i / (values.length - 1)) * w : w;
    const y = h - 3 - Math.min(1, v / maxVal) * (h - 7);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const linePath = pts.length ? `M ${pts.join(" L ")}` : `M 0,${h - 3} L ${w},${h - 3}`;
  const areaPath = `${linePath} L ${w},${h} L 0,${h} Z`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[30px] block overflow-visible">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path d={linePath} fill="none" stroke={stroke} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function DeviceGlyph({ kind, size = 20 }: { kind: string; size?: number }) {
  if (kind === "phone") return <Smartphone size={size} strokeWidth={1.75} />;
  if (kind === "laptop") return <Laptop size={size} strokeWidth={1.75} />;
  if (kind === "server") return <Server size={size} strokeWidth={1.75} />;
  return <Monitor size={size} strokeWidth={1.75} />;
}

function isNewerVersion(remoteTag: string, currentTag: string): boolean {
  if (!remoteTag || !currentTag) return false;
  const parse = (s: string) =>
    s
      .replace(/^v/i, "")
      .split(/[^0-9]+/)
      .filter(Boolean)
      .map(Number);
  const r = parse(remoteTag);
  const c = parse(currentTag);
  const len = Math.max(r.length, c.length);
  for (let i = 0; i < len; i++) {
    const rv = r[i] ?? 0;
    const cv = c[i] ?? 0;
    if (rv > cv) return true;
    if (rv < cv) return false;
  }
  return false;
}

export const MainWindow: React.FC<MainWindowProps> = ({ settings, isDark }) => {
  const [view, setView] = useState<"radar" | "list">("radar");
  const [statusPopupOpen, setStatusPopupOpen] = useState(false);
  const [selectedPeerId, setSelectedPeerId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pingResult, setPingResult] = useState<Record<string, string>>({});
  const [coreOverview, setCoreOverview] = useState<CoreOverview | null>(null);
  const [latestRelease, setLatestRelease] = useState<RemoteRelease | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [installingSvc, setInstallingSvc] = useState(false);
  const [toastError, setToastError] = useState<string>("");
  const trafficTrackerRef = useRef<TrafficTracker>(new TrafficTracker());
  const [trafficMap, setTrafficMap] = useState<Record<string, PeerTrafficStats>>({});
  const [trafficSeries, setTrafficSeries] = useState<TrafficSeriesPoint[]>(() =>
    trafficTrackerRef.current.getSeries()
  );
  const [copiedLocalIp, setCopiedLocalIp] = useState(false);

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

  const activeProfile = useMemo(
    () => settings.profiles.find((p) => p.id === settings.activeProfileId) ?? settings.profiles[0],
    [settings]
  );

  const remotePeers = useMemo(
    () => runner.peers.filter((p) => !p.isLocal),
    [runner.peers]
  );

  const refreshCoreAndStatus = async () => {
    try {
      const [ov, st] = await Promise.all([
        invoke<CoreOverview>("get_core_overview"),
        invoke<RunnerSnapshot>("get_runner_status"),
      ]);
      setCoreOverview(ov);
      setRunner(st);
      if (st.peers?.length) {
        setTrafficMap(trafficTrackerRef.current.update(st.peers));
        setTrafficSeries(trafficTrackerRef.current.getSeries());
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    refreshCoreAndStatus();

    // Silently check for newer independent ET core release once on mount
    invoke<RemoteRelease[]>("check_core_releases", { includePrerelease: settings.coreChannel === "prerelease" })
      .then((list) => {
        if (list && list.length > 0) {
          setLatestRelease(list[0]);
        }
      })
      .catch(() => {});

    const unlistenStatus = listen<RunnerSnapshot>("et-status-update", (e) => {
      setRunner(e.payload);
      if (e.payload.peers?.length) {
        setTrafficMap(trafficTrackerRef.current.update(e.payload.peers));
        setTrafficSeries(trafficTrackerRef.current.getSeries());
      }
    });
    const unlistenSettings = listen<AppSettings>("settings-updated", () => {
      refreshCoreAndStatus();
    });

    return () => {
      unlistenStatus.then((f) => f());
      unlistenSettings.then((f) => f());
    };
  }, []);

  // Auto-connect if enabled and core is present
  useEffect(() => {
    if (
      settings.autoConnect &&
      coreOverview &&
      coreOverview.activeVersion &&
      !runner.running &&
      !runner.starting &&
      activeProfile
    ) {
      handleToggleConnect(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coreOverview?.activeVersion]);

  const showUpdateBanner = useMemo(() => {
    if (updateDismissed || !latestRelease || !coreOverview) return false;
    if (!coreOverview.activeVersion) return false;
    return isNewerVersion(latestRelease.tag, coreOverview.activeVersion);
  }, [updateDismissed, latestRelease, coreOverview]);

  const handleOpenSettings = async (tab: string) => {
    setStatusPopupOpen(false);
    try {
      await invoke("open_settings_window", { tab, isDark });
    } catch (e) {
      setToastError(String(e));
    }
  };

  const handleToggleConnect = async (forceStart?: boolean) => {
    if (busy) return;
    setBusy(true);
    setToastError("");
    try {
      const shouldStart = forceStart !== undefined ? forceStart : !runner.running;
      if (shouldStart) {
        const snap = await invoke<RunnerSnapshot>("start_network", {
          profileId: activeProfile?.id ?? null,
        });
        setRunner(snap);
      } else {
        await invoke("stop_network");
      }
    } catch (e) {
      setToastError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleSwitchProfile = async (profileId: string) => {
    setStatusPopupOpen(false);
    setBusy(true);
    setToastError("");
    try {
      const snap = await invoke<RunnerSnapshot>("start_network", { profileId });
      setRunner(snap);
    } catch (e) {
      setToastError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyIp = (peer: PeerNode) => {
    const ip = peer.ipv4 || peer.cidr.split("/")[0];
    if (!ip) return;
    navigator.clipboard.writeText(ip).catch(() => {});
    setCopiedId(peer.id);
    setTimeout(() => setCopiedId((cur) => (cur === peer.id ? null : cur)), 1400);
  };

  const handlePing = async (peer: PeerNode) => {
    const ip = peer.ipv4 || peer.cidr.split("/")[0];
    if (!ip) return;
    setPingResult((prev) => ({ ...prev, [peer.id]: "测速中..." }));
    try {
      const res = await invoke<string>("ping_peer_ip", { ip });
      setPingResult((prev) => ({ ...prev, [peer.id]: res }));
    } catch (e) {
      setPingResult((prev) => ({ ...prev, [peer.id]: String(e) }));
    }
  };

  const handleCloseWindow = async () => {
    const win = getCurrentWindow();
    if (settings.closeToTray) {
      await win.hide();
    } else {
      await win.close();
    }
  };

  const handleRestartAsAdmin = async () => {
    try {
      await invoke("restart_as_admin");
    } catch (e) {
      setToastError(String(e));
    }
  };

  const handleInstallService = async () => {
    if (installingSvc) return;
    setInstallingSvc(true);
    setToastError("");
    try {
      const ok = await invoke<boolean>("install_service");
      if (!ok) {
        setToastError("服务启动未就绪，请重试或在设置中查看");
      }
      await refreshCoreAndStatus();
    } catch (e) {
      setToastError(String(e));
    } finally {
      setInstallingSvc(false);
    }
  };

  // Compute radial coordinates for up to 12 peers around the center hub
  const radarPositions = useMemo(() => {
    const count = remotePeers.length;
    return remotePeers.map((_, i) => {
      // Distribute nicely around circle starting top-right/top-left
      const ring = i < 6 ? 0 : 1;
      const ringCount = ring === 0 ? Math.min(count, 6) : count - 6;
      const idxInRing = ring === 0 ? i : i - 6;
      const startAngle = ring === 0 ? -Math.PI * 0.72 : -Math.PI * 0.5;
      const angle = startAngle + (idxInRing / Math.max(1, ringCount)) * Math.PI * 2;
      const rx = ring === 0 ? 33 : 42; // percent
      const ry = ring === 0 ? 31 : 40;
      const leftPct = 50 + Math.cos(angle) * rx;
      const topPct = 50 + Math.sin(angle) * ry;
      return { leftPct, topPct, isTopHalf: topPct < 45 };
    });
  }, [remotePeers]);

  const statusText = runner.starting
    ? "正在连接..."
    : runner.running
    ? runner.localIpv4
      ? `已连接 · ${runner.localIpv4}`
      : "已连接 · 等待分配 IP"
    : !coreOverview?.activeVersion
    ? "未安装核心"
    : "未连接";

  const statusDotColor = runner.running
    ? "var(--nd-success)"
    : runner.starting
    ? "var(--nd-accent)"
    : "var(--nd-text3)";

  const getPeerStats = (peer: PeerNode): PeerTrafficStats => {
    if (peer.isLocal) {
      let rxRate = 0;
      let txRate = 0;
      let sessionRx = 0;
      let sessionTx = 0;
      let historyRx = 0;
      let historyTx = 0;
      for (const rp of remotePeers) {
        const s = trafficMap[getPeerTrafficKey(rp)] ?? trafficTrackerRef.current.getStats(rp);
        rxRate += s.rxRate;
        txRate += s.txRate;
        sessionRx += s.sessionRx;
        sessionTx += s.sessionTx;
        historyRx += s.historyRx;
        historyTx += s.historyTx;
      }
      return { rxRate, txRate, sessionRx, sessionTx, historyRx, historyTx };
    }
    return trafficMap[getPeerTrafficKey(peer)] ?? trafficTrackerRef.current.getStats(peer);
  };

  const renderPeerDetailCard = (peer: PeerNode) => {
    const isP2p = peer.cost.toLowerCase() === "p2p";
    const stats = getPeerStats(peer);
    const hasIp = Boolean(peer.ipv4 || peer.cidr);
    return (
      <>
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[12px] font-semibold truncate" title={peer.hostname}>
              {peer.hostname || "未命名设备"}
            </span>
            <span
              className="px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0"
              style={{
                background: peer.isLocal
                  ? "var(--nd-accent-subtle)"
                  : isP2p
                  ? "var(--nd-success-bg)"
                  : "var(--nd-accent-subtle)",
                color: peer.isLocal
                  ? "var(--nd-accent)"
                  : isP2p
                  ? "var(--nd-success)"
                  : "var(--nd-accent)",
              }}
            >
              {peer.isLocal ? "本机" : isP2p ? "P2P" : peer.cost || "中继"}
            </span>
          </div>
          <button
            onClick={() => setSelectedPeerId(null)}
            className="bg-transparent border-none cursor-pointer p-0.5 flex items-center shrink-0"
            style={{ color: "var(--nd-text3)" }}
            title="关闭"
          >
            <X size={12} />
          </button>
        </div>

        <div className="flex items-center justify-between text-[11px] font-mono mt-0.5">
          <span className="truncate" style={{ color: "var(--nd-text)" }}>
            {peer.ipv4 || peer.cidr || "无虚拟 IP"}
          </span>
          {!peer.isLocal && peer.latMs && peer.latMs !== "-" && (
            <span className="shrink-0" style={{ color: "var(--nd-success)" }}>
              {Math.round(parseFloat(peer.latMs) || 0)} ms
            </span>
          )}
        </div>

        <div className="text-[10.5px] mt-1.5 space-y-0.5" style={{ color: "var(--nd-text2)" }}>
          <div className="flex justify-between gap-2">
            <span className="truncate">协议: {peer.isLocal ? "-" : peer.tunnelProto || "-"}</span>
            <span className="shrink-0">丢包: {peer.isLocal ? "-" : peer.lossRate || "0%"}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="truncate" title={peer.natType || "-"}>
              NAT: {peer.natType && peer.natType !== "-" ? formatNatType(peer.natType).short : "-"}
            </span>
            <span className="shrink-0">
              {peer.version ? `v${peer.version.split("-")[0]}` : ""}
            </span>
          </div>
        </div>

        {/* Real-time & Historical Traffic Box */}
        <div
          className="mt-2 rounded-lg px-2 py-1.5 space-y-1 text-[10.5px] font-mono"
          style={{
            background: "var(--nd-card)",
            border: "1px solid var(--nd-border)",
          }}
        >
          <div className="flex items-center justify-between gap-1">
            <span className="font-sans text-[10px] shrink-0" style={{ color: "var(--nd-text3)" }}>
              实时
            </span>
            <div className="flex items-center gap-2 min-w-0">
              <span style={{ color: "var(--nd-success)" }}>↓ {formatRate(stats.rxRate)}</span>
              <span style={{ color: "var(--nd-accent)" }}>↑ {formatRate(stats.txRate)}</span>
            </div>
          </div>
          <div className="flex items-center justify-between gap-1">
            <span className="font-sans text-[10px] shrink-0" style={{ color: "var(--nd-text3)" }}>
              本次
            </span>
            <div className="flex items-center gap-2 min-w-0" style={{ color: "var(--nd-text2)" }}>
              <span>↓ {formatBytes(stats.sessionRx)}</span>
              <span>↑ {formatBytes(stats.sessionTx)}</span>
            </div>
          </div>
          <div
            className="flex items-center justify-between gap-1 pt-0.5"
            style={{ borderTop: "1px solid var(--nd-border)" }}
          >
            <div className="flex items-center gap-1 shrink-0">
              <span className="font-sans text-[10px]" style={{ color: "var(--nd-text3)" }}>
                历史
              </span>
              {!peer.isLocal && (stats.historyRx > 0 || stats.historyTx > 0) && (
                <button
                  onClick={() => setTrafficMap(trafficTrackerRef.current.clearPeerHistory(peer))}
                  className="bg-transparent border-none cursor-pointer p-0 font-sans text-[9.5px] underline"
                  style={{ color: "var(--nd-text3)" }}
                  title="清空该设备历史流量记录"
                >
                  清零
                </button>
              )}
            </div>
            <div className="flex items-center gap-2 min-w-0" style={{ color: "var(--nd-text)" }}>
              <span>↓ {formatBytes(stats.historyRx)}</span>
              <span>↑ {formatBytes(stats.historyTx)}</span>
            </div>
          </div>
        </div>

        {hasIp && (
          <div className={`grid ${peer.isLocal ? "grid-cols-1" : "grid-cols-2"} gap-1.5 mt-2`}>
            <button
              onClick={() => handleCopyIp(peer)}
              className="nd-btn-primary text-[11px]"
              style={{ padding: "3.5px 0" }}
            >
              {copiedId === peer.id ? (
                <>
                  <Check size={11} /> 已复制
                </>
              ) : (
                <>
                  <Copy size={11} /> 复制 IP
                </>
              )}
            </button>
            {!peer.isLocal && (
              <button
                onClick={() => handlePing(peer)}
                className="nd-btn text-[11px]"
                style={{ padding: "3.5px 0" }}
              >
                {pingResult[peer.id] || "Ping"}
              </button>
            )}
          </div>
        )}
      </>
    );
  };

  const hubKind =
    settings.hubIcon === "laptop" ? "laptop" : settings.hubIcon === "desktop" ? "desktop" : "desktop";
  const dragProps = settings.windowLockPosition === false ? { "data-tauri-drag-region": true } : {};
  const isNextTheme = settings.backdrop === "next";
  const isPaperTheme = settings.backdrop === "paper";
  const latestRatePoint = trafficSeries[trafficSeries.length - 1] ?? { rxRate: 0, txRate: 0 };

  const handleCopyLocalIp = () => {
    if (!runner.localIpv4) return;
    navigator.clipboard.writeText(runner.localIpv4).catch(() => {});
    setCopiedLocalIp(true);
    setTimeout(() => setCopiedLocalIp(false), 1400);
  };

  return (
    <div
      className="h-full w-full flex flex-col relative select-none"
      onClick={() => {
        if (statusPopupOpen) setStatusPopupOpen(false);
        if (selectedPeerId) setSelectedPeerId(null);
      }}
    >
      {/* 1. TITLE BAR (40px, draggable only when window position is unlocked) */}
      <header
        {...dragProps}
        className="h-[40px] px-3 flex items-center justify-between shrink-0"
        style={{ borderBottom: isNextTheme ? "none" : "1px solid var(--nd-border)" }}
      >
        <div {...dragProps} className="flex items-center gap-1.5 min-w-0">
          <BrandIcon size={20} className="shrink-0" />
          <span {...dragProps} className="text-[13px] font-semibold tracking-tight shrink-0">
            Etier
          </span>

          {isNextTheme ? (
            <button
              onClick={(e) => {
                e.stopPropagation();
                setStatusPopupOpen((v) => !v);
              }}
              className="flex items-center gap-1 px-1.5 py-[2px] rounded text-[10.5px] font-semibold tracking-wide cursor-pointer transition"
              style={{
                background: "var(--nd-accent-subtle)",
                color: "var(--nd-accent)",
                border: "none",
              }}
              title="点击切换网络档案"
            >
              NEXT
              <ChevronDown size={10} />
            </button>
          ) : (
            /* Status Pill (Mica & Paper themes) */
            <button
              onClick={(e) => {
                e.stopPropagation();
                setStatusPopupOpen((v) => !v);
              }}
              className="flex items-center gap-1.5 rounded-full px-2 py-[3px] text-[12px] cursor-pointer transition hover:brightness-105 min-w-0"
              style={{
                background: "var(--nd-card)",
                border: isPaperTheme ? "1.5px solid var(--nd-border-strong)" : "1px solid var(--nd-border)",
                color: "var(--nd-text)",
              }}
            >
              <span
                className="w-[7px] h-[7px] rounded-full shrink-0"
                style={{ background: statusDotColor }}
              />
              <span className="truncate max-w-[138px]">{statusText}</span>
              <ChevronDown size={11} style={{ color: "var(--nd-text3)" }} className="shrink-0" />
            </button>
          )}
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-0.5 shrink-0">
          {!isNextTheme && (
            <>
              <button
                onClick={() => handleOpenSettings("network")}
                className="nd-title-btn"
                title="设置"
              >
                <Settings size={14} />
              </button>

              <div className="w-px h-3.5 mx-1" style={{ background: "var(--nd-border)" }} />
            </>
          )}

          <button
            onClick={handleCloseWindow}
            className="nd-title-btn"
            title={settings.closeToTray ? "最小化到托盘" : "退出"}
          >
            <X size={13} />
          </button>
        </div>
      </header>

      {/* STATUS PILL QUICK POPUP */}
      {statusPopupOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute left-12 top-11 z-40 w-[264px] rounded-xl p-3"
          style={{
            background: "var(--nd-dialog)",
            border: "1px solid var(--nd-border-strong)",
            boxShadow: "0 14px 36px rgba(0,0,0,0.24)",
          }}
        >
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[12px] font-semibold">启用 EasyTier 组网</div>
              <div className="text-[11px]" style={{ color: "var(--nd-text3)" }}>
                {runner.running ? "核心运行中" : "点击立即连接当前网络"}
              </div>
            </div>
            <button
              type="button"
              disabled={busy}
              data-checked={runner.running}
              onClick={() => handleToggleConnect()}
              className="nd-toggle"
            />
          </div>

          <div className="my-2.5 h-px" style={{ background: "var(--nd-border)" }} />

          <div className="text-[11px] mb-1.5" style={{ color: "var(--nd-text3)" }}>
            切换网络档案
          </div>
          <div className="space-y-1 max-h-36 overflow-y-auto thin-scroll">
            {settings.profiles.map((p) => {
              const isAct = p.id === activeProfile?.id;
              return (
                <button
                  key={p.id}
                  onClick={() => handleSwitchProfile(p.id)}
                  className="w-full text-left flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-[12px] cursor-pointer border-none transition"
                  style={{
                    background: isAct ? "var(--nd-accent-subtle)" : "transparent",
                    color: isAct ? "var(--nd-accent)" : "var(--nd-text)",
                    fontWeight: isAct ? 600 : 400,
                  }}
                >
                  <span className="truncate">
                    {isAct ? "● " : "○ "}
                    {p.name} ({p.networkName})
                  </span>
                </button>
              );
            })}
          </div>

          <div className="my-2.5 h-px" style={{ background: "var(--nd-border)" }} />

          <div className="flex items-center justify-between text-[11px]">
            <span style={{ color: "var(--nd-text3)" }} title={runner.localNat || "未检测"}>
              NAT: {runner.localNat ? formatNatType(runner.localNat).short : "未检测"}
            </span>
            <button
              onClick={() => handleOpenSettings("logs")}
              className="bg-transparent border-none cursor-pointer hover:underline font-medium"
              style={{ color: "var(--nd-accent)" }}
            >
              日志与诊断
            </button>
          </div>
        </div>
      )}

      {/* 2. INDEPENDENT ET CORE UPDATE BANNER */}
      {showUpdateBanner && latestRelease && (
        <div
          className="flex items-center justify-between px-4 py-2 shrink-0 gap-2"
          style={{
            background: "var(--nd-accent-subtle)",
            borderBottom: "1px solid var(--nd-border)",
          }}
        >
          <span className="text-[12px] font-semibold truncate">
            发现 ET 核心新版本 {latestRelease.tag}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => handleOpenSettings("core")}
              className="nd-btn-primary"
              style={{ padding: "3px 10px" }}
            >
              更新核心
            </button>
            <button
              onClick={() => setUpdateDismissed(true)}
              className="nd-btn"
              style={{ padding: "3px 8px" }}
            >
              以后
            </button>
          </div>
        </div>
      )}

      {/* NON-ADMIN & NO SERVICE WARNING STRIP */}
      {!runner.isAdmin && !runner.serviceReady && !activeProfile?.noTun && (
        <div
          className="flex items-center justify-between px-3.5 py-1.5 shrink-0 gap-2 text-[11.5px]"
          style={{
            background: "var(--nd-warn-bg)",
            borderBottom: "1px solid var(--nd-border)",
            color: "var(--nd-warn)",
          }}
        >
          <span className="flex items-center gap-1.5 truncate">
            <ShieldAlert size={13} className="shrink-0" />
            虚拟网卡需权限
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <button
              disabled={installingSvc}
              onClick={handleInstallService}
              className="nd-btn-primary shrink-0"
              style={{ padding: "2px 8px", fontSize: "11px" }}
            >
              {installingSvc ? "授权中..." : "一键永久授权"}
            </button>
            <button
              onClick={handleRestartAsAdmin}
              className="nd-btn shrink-0"
              style={{ padding: "2px 7px", fontSize: "11px" }}
              title="仅本次以管理员重启"
            >
              临时提权
            </button>
          </div>
        </div>
      )}

      {/* ERROR TOAST IF ANY */}
      {(toastError || runner.lastError) && (
        <div
          className="flex items-center justify-between px-3.5 py-1.5 shrink-0 gap-2 text-[11.5px]"
          style={{
            background: "var(--nd-error-bg)",
            color: "var(--nd-error)",
            borderBottom: "1px solid var(--nd-border)",
          }}
        >
          <span className="truncate" title={toastError || runner.lastError}>
            {toastError || runner.lastError}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              onClick={() => handleOpenSettings("logs")}
              className="bg-transparent border-none cursor-pointer text-current underline text-[11px] p-0"
            >
              日志
            </button>
            <button
              onClick={() => setToastError("")}
              className="bg-transparent border-none cursor-pointer text-current p-0 flex items-center"
            >
              <X size={12} />
            </button>
          </div>
        </div>
      )}

      {/* 3. MAIN STAGE */}
      <main className={`flex-1 px-3.5 ${isNextTheme ? "pt-1.5 pb-2.5 gap-2" : "py-3 gap-3"} flex flex-col min-h-0`}>
        {/* NEXT THEME: TOP CONNECTION HERO CARD */}
        {isNextTheme && (
          <div className="nd-card p-3 shrink-0 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                  style={{
                    background: runner.running ? "var(--nd-success-bg)" : "var(--nd-accent-subtle)",
                    color: runner.running ? "var(--nd-success)" : "var(--nd-text3)",
                  }}
                >
                  <ShieldCheck size={18} />
                </div>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-bold leading-tight truncate">
                    {runner.starting
                      ? "正在连接..."
                      : runner.running
                      ? "组网已连接"
                      : !coreOverview?.activeVersion
                      ? "尚未安装核心"
                      : "组网未连接"}
                  </div>
                  <div className="text-[11px] truncate mt-0.5" style={{ color: "var(--nd-text3)" }}>
                    {activeProfile?.networkName || "未配置"} · {activeProfile?.networkSecret ? "私有网络" : "开放网络"}
                  </div>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                data-checked={runner.running}
                onClick={() => handleToggleConnect()}
                className="nd-toggle"
                style={
                  runner.running
                    ? { background: "var(--nd-success)", borderColor: "var(--nd-success)" }
                    : undefined
                }
                title={runner.running ? "断开组网" : "连接组网"}
              />
            </div>

            <div
              className="pt-2 flex items-center justify-between gap-2"
              style={{ borderTop: "1px solid var(--nd-border)" }}
            >
              <div className="min-w-0">
                <div className="text-[10.5px]" style={{ color: "var(--nd-text3)" }}>
                  虚拟 IP
                </div>
                <div className="text-[16px] font-bold font-mono tracking-tight truncate">
                  {runner.localIpv4 || (runner.running ? "分配中..." : "--.--.--.--")}
                </div>
              </div>
              <button
                onClick={handleCopyLocalIp}
                disabled={!runner.localIpv4}
                className="nd-btn h-7 px-2"
                title="复制本机虚拟 IP"
              >
                {copiedLocalIp ? <Check size={13} /> : <Copy size={13} />}
              </button>
            </div>
          </div>
        )}

        {/* Stage Header + Radar / List Segmented Toggle (Next uses bottom nav tabs instead) */}
        <div className="flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <h2 className="text-[13.5px] font-semibold m-0">
              {isNextTheme ? (view === "radar" ? "网络拓扑" : "在线设备") : "组网设备"}
            </h2>
            {runner.running && (
              <span
                className="text-[11px] px-2 py-0.5 rounded-full font-semibold"
                style={{
                  background: isNextTheme
                    ? "var(--nd-success-bg)"
                    : isPaperTheme
                    ? "rgba(132, 182, 244, 0.28)"
                    : "var(--nd-accent-subtle)",
                  color: isNextTheme
                    ? "var(--nd-success)"
                    : isPaperTheme
                    ? "var(--nd-text)"
                    : "var(--nd-accent)",
                }}
              >
                {remotePeers.length} 在线
              </span>
            )}
          </div>

          {!isNextTheme && (
            <div className="nd-segment-box">
              <button
                onClick={() => setView("radar")}
                data-active={view === "radar"}
                className="nd-segment"
              >
                <RadarTabIcon size={16} />
                雷达
              </button>
              <button
                onClick={() => setView("list")}
                data-active={view === "list"}
                className="nd-segment"
              >
                <ListTabIcon size={16} />
                列表
              </button>
            </div>
          )}
        </div>

        {/* RADAR / TOPOLOGY VIEW */}
        {view === "radar" ? (
          <div
            className={`relative overflow-hidden flex-1 ${isPaperTheme ? "rounded-2xl" : isNextTheme ? "rounded-2xl" : "rounded-xl"}`}
            style={{
              background: "var(--nd-radar-bg)",
              border: isPaperTheme ? "1.5px solid var(--nd-border)" : "1px solid var(--nd-border)",
              boxShadow: isPaperTheme || isNextTheme ? "0 4px 14px rgba(15, 23, 42, 0.05)" : undefined,
            }}
          >
            {/* PAPER THEME: Cozy pastel sky-blue organic halo wash behind center */}
            {isPaperTheme && (
              <div
                className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[176px] h-[168px] pointer-events-none"
                style={{
                  background: "var(--nd-paper-blob)",
                  borderRadius: "46% 54% 52% 48% / 48% 45% 55% 52%",
                }}
              />
            )}

            {/* Concentric Radar Rings */}
            <svg
              className="absolute inset-0 w-full h-full pointer-events-none"
              viewBox="0 0 346 500"
              preserveAspectRatio="xMidYMid meet"
            >
              <circle
                cx="173"
                cy="250"
                r="62"
                fill="none"
                stroke="currentColor"
                strokeOpacity={isNextTheme ? "0.07" : "0.1"}
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              />
              <circle
                cx="173"
                cy="250"
                r="116"
                fill="none"
                stroke="currentColor"
                strokeOpacity={isNextTheme ? "0.055" : "0.08"}
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              />
              <circle
                cx="173"
                cy="250"
                r="166"
                fill="none"
                stroke="currentColor"
                strokeOpacity={isNextTheme ? "0.04" : "0.06"}
                strokeWidth="1"
                strokeDasharray="4 4"
                vectorEffect="non-scaling-stroke"
              />
            </svg>

            {/* NEXT THEME: Dynamic SVG Topology Connection Lines (Green P2P / Amber Relay) */}
            {isNextTheme && remotePeers.length > 0 && (
              <svg
                className="absolute inset-0 w-full h-full pointer-events-none"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
              >
                {remotePeers.map((peer, idx) => {
                  const pos = radarPositions[idx];
                  const isP2p = peer.cost.toLowerCase() === "p2p";
                  const strokeCol = isP2p
                    ? isDark
                      ? "#34D399"
                      : "#16A34A"
                    : "#F59E0B";
                  const mx = (50 + pos.leftPct) / 2;
                  const my = (50 + pos.topPct) / 2;
                  return (
                    <g key={peer.id || idx}>
                      <line
                        x1="50"
                        y1="50"
                        x2={pos.leftPct}
                        y2={pos.topPct}
                        stroke={strokeCol}
                        strokeOpacity="0.65"
                        strokeWidth="1.5"
                        strokeDasharray={isP2p ? "3 2" : "2 3"}
                        vectorEffect="non-scaling-stroke"
                      />
                      <circle cx={mx} cy={my} r="0.9" fill={strokeCol} />
                    </g>
                  );
                })}
              </svg>
            )}

            {/* Center Hub (Local Machine) */}
            <div
              className={`absolute left-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center z-10 transition-all ${
                isNextTheme && (!coreOverview?.activeVersion || !runner.running || remotePeers.length === 0)
                  ? "top-[40%]"
                  : "top-1/2"
              }`}
            >
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  handleToggleConnect();
                }}
                disabled={busy}
                title={runner.running ? "点击断开组网" : "点击连接组网"}
                className={`relative flex items-center justify-center ${
                  isNextTheme ? "w-[52px] h-[52px]" : "w-16 h-16"
                } bg-transparent border-none cursor-pointer p-0 transition-transform hover:scale-105`}
              >
                {runner.running && !isPaperTheme && (
                  <div
                    className={`absolute -inset-2 ${isNextTheme ? "rounded-2xl" : "rounded-full"} breath-halo pointer-events-none`}
                    style={{ background: "var(--nd-accent-subtle)" }}
                  />
                )}
                <div
                  className={`relative ${isNextTheme ? "w-11 h-11 rounded-2xl" : "w-14 h-14 rounded-full"} flex items-center justify-center transition`}
                  style={{
                    background: isPaperTheme
                      ? "var(--nd-card)"
                      : runner.running
                      ? "var(--nd-accent-subtle)"
                      : "var(--nd-card)",
                    border: isPaperTheme
                      ? `2px solid var(--nd-paper-ink)`
                      : `2px solid ${runner.running ? "var(--nd-accent)" : "var(--nd-border-strong)"}`,
                    color: isPaperTheme
                      ? "var(--nd-text)"
                      : runner.running
                      ? "var(--nd-accent)"
                      : "var(--nd-text2)",
                    boxShadow: isNextTheme && runner.running ? "0 0 0 5px var(--nd-accent-subtle)" : undefined,
                  }}
                >
                  <DeviceGlyph kind={hubKind} size={isNextTheme ? 20 : 24} />
                </div>
              </button>
              <div className="text-[12px] font-semibold mt-1 leading-tight">
                {runner.localHostname || activeProfile?.hostname || "本机"}
              </div>
              <div className="text-[10.5px] font-mono leading-tight mt-0.5" style={{ color: "var(--nd-text3)" }}>
                {isNextTheme
                  ? "LOCALHOST"
                  : runner.localIpv4 || (runner.running ? "获取 IP 中..." : "点击中心图标连接")}
              </div>
            </div>

            {/* Orbiting Remote Peers */}
            {remotePeers.map((peer, idx) => {
              const pos = radarPositions[idx];
              const isP2p = peer.cost.toLowerCase() === "p2p";
              const isConnecting = !peer.latMs || peer.latMs === "-" || peer.latMs === "0.00";
              const isSelected = selectedPeerId === peer.id;
              const kind = guessDeviceKind(peer.hostname);

              return (
                <div
                  key={peer.id || idx}
                  className="absolute -translate-x-1/2 -translate-y-1/2"
                  style={{
                    left: `${pos.leftPct}%`,
                    top: `${pos.topPct}%`,
                    zIndex: isSelected ? 30 : 15,
                  }}
                >
                  {/* Peer Circle Node */}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedPeerId((cur) => (cur === peer.id ? null : peer.id));
                    }}
                    className="flex flex-col items-center w-[98px] cursor-pointer bg-transparent border-none p-0 transition-transform hover:scale-105"
                  >
                    <div className="relative w-[50px] h-[50px] rounded-full flex items-center justify-center">
                      {isSelected && (
                        <div
                          className="absolute -inset-1.5 rounded-full pointer-events-none"
                          style={{ background: "var(--nd-accent-subtle)" }}
                        />
                      )}
                      {isConnecting && (
                        <svg className="absolute inset-0 w-full h-full spin-dash" viewBox="0 0 50 50">
                          <circle
                            cx="25"
                            cy="25"
                            r="23"
                            fill="none"
                            stroke="var(--nd-accent)"
                            strokeWidth="2.4"
                            strokeDasharray="10 6"
                            strokeLinecap="round"
                          />
                        </svg>
                      )}
                      <div
                        className={`relative ${isNextTheme ? "w-[42px] h-[42px] rounded-xl" : "w-[50px] h-[50px] rounded-full"} flex items-center justify-center`}
                        style={{
                          background: isPaperTheme || isNextTheme ? "var(--nd-card)" : "var(--nd-card-hover)",
                          border: isConnecting
                            ? "none"
                            : isPaperTheme
                            ? `1.8px solid ${isSelected ? "var(--nd-accent)" : "var(--nd-paper-ink)"}`
                            : `2px solid ${
                                isSelected
                                  ? "var(--nd-accent)"
                                  : isP2p
                                  ? "var(--nd-success)"
                                  : isNextTheme
                                  ? "#F59E0B"
                                  : "var(--nd-border-strong)"
                              }`,
                          color: "var(--nd-text)",
                          boxShadow: isPaperTheme ? "0 3px 10px rgba(15,23,42,0.08)" : undefined,
                        }}
                      >
                        <DeviceGlyph kind={kind} size={isNextTheme ? 18 : 20} />
                      </div>
                    </div>
                    <div
                      className="text-[12px] font-semibold mt-1 truncate max-w-full"
                      style={{ color: "var(--nd-text)" }}
                      title={peer.hostname}
                    >
                      {peer.hostname || peer.ipv4 || "未知节点"}
                    </div>
                    <div
                      className="text-[11px] truncate max-w-full"
                      style={{
                        color: isP2p
                          ? "var(--nd-success)"
                          : isConnecting
                          ? "var(--nd-accent)"
                          : "var(--nd-text3)",
                      }}
                    >
                      {peer.latMs && peer.latMs !== "-"
                        ? `${Math.round(parseFloat(peer.latMs) || 0)} ms · ${
                            isP2p ? "P2P" : "中继"
                          }`
                        : "连接中..."}
                    </div>
                  </button>
                </div>
              );
            })}

            {/* Selected Peer Popover Detail Bubble (clamped inside radar bounds so edges never clip) */}
            {(() => {
              if (!selectedPeerId) return null;
              const selIdx = remotePeers.findIndex((p) => p.id === selectedPeerId);
              if (selIdx < 0) return null;
              const peer = remotePeers[selIdx];
              const pos = radarPositions[selIdx];
              const placeBelow = pos.topPct < 48;
              return (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute w-[228px] rounded-xl p-2.5 z-30"
                  style={{
                    left: `clamp(8px, calc(${pos.leftPct}% - 114px), calc(100% - 236px))`,
                    ...(placeBelow
                      ? { top: `clamp(8px, calc(${pos.topPct}% + 46px), calc(100% - 224px))` }
                      : { bottom: `clamp(8px, calc(${100 - pos.topPct}% + 46px), calc(100% - 224px))` }),
                    background: "var(--nd-dialog)",
                    border: "1.5px solid var(--nd-accent)",
                    boxShadow: "0 12px 28px rgba(0,0,0,0.24)",
                  }}
                >
                  {renderPeerDetailCard(peer)}
                </div>
              );
            })()}

            {/* Bottom Smart Hint inside Radar */}
            {!coreOverview?.activeVersion ? (
              <div className={`absolute inset-x-4 ${isNextTheme ? "bottom-3" : "bottom-4"} flex flex-col items-center text-center z-20`}>
                <div className="text-[12.5px] font-semibold">尚未安装 EasyTier 独立核心</div>
                {!isNextTheme && (
                  <div className="text-[12px] mt-0.5" style={{ color: "var(--nd-text3)" }}>
                    核心不随 GUI 打包，点击前往一键在线下载或导入本地核心
                  </div>
                )}
                <button
                  onClick={() => handleOpenSettings("core")}
                  className={`nd-btn-primary ${isNextTheme ? "mt-1.5" : "mt-2.5"}`}
                  style={{ padding: isNextTheme ? "4px 12px" : "6px 14px" }}
                >
                  前往下载 ET 核心
                </button>
              </div>
            ) : !runner.running ? (
              isNextTheme ? (
                <div className="absolute inset-x-4 bottom-3 flex flex-col items-center text-center z-20">
                  <div className="text-[11.5px]" style={{ color: "var(--nd-text3)" }}>
                    点击上方开关或中心图标加入虚拟组网
                  </div>
                </div>
              ) : (
                <div className="absolute inset-x-5 bottom-4 flex flex-col items-center text-center z-20">
                  <div className="text-[13px] font-semibold">准备就绪 · {activeProfile?.name}</div>
                  <div className="text-[12px] mt-0.5" style={{ color: "var(--nd-text3)" }}>
                    点击下方按钮或雷达中心图标加入虚拟组网
                  </div>
                  <button
                    disabled={busy}
                    onClick={() => handleToggleConnect(true)}
                    className="nd-btn-primary mt-2.5"
                    style={{ padding: "6px 18px" }}
                  >
                    <Radio size={13} />
                    {busy ? "启动中..." : "立即连接"}
                  </button>
                </div>
              )
            ) : remotePeers.length === 0 ? (
              <div className={`absolute inset-x-4 ${isNextTheme ? "bottom-3" : "bottom-4"} flex flex-col items-center text-center z-20`}>
                <div className="text-[12px] font-medium" style={{ color: "var(--nd-text2)" }}>
                  正在扫描同网络设备...
                </div>
                {!isNextTheme && (
                  <div className="text-[11.5px] mt-0.5" style={{ color: "var(--nd-text3)" }}>
                    其他设备使用相同网络名称与密钥加入后将自动出现在雷达上
                  </div>
                )}
              </div>
            ) : null}
          </div>
        ) : (
          /* LIST VIEW */
          <div className="relative flex-1 min-h-0 flex flex-col">
            <div
              className="rounded-xl p-2.5 space-y-2 overflow-y-auto thin-scroll flex-1"
              style={{
                background: "var(--nd-radar-bg)",
                border: "1px solid var(--nd-border)",
              }}
            >
            {runner.peers.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-6">
                <div className="text-[13px] font-semibold">
                  {!coreOverview?.activeVersion
                    ? "尚未安装 EasyTier 核心"
                    : runner.running
                    ? "暂无其他在线设备"
                    : "尚未连接到组网"}
                </div>
                <div className="text-[12px] mt-1" style={{ color: "var(--nd-text3)" }}>
                  {!coreOverview?.activeVersion
                    ? "请先在核心管理中拉取或导入独立核心包"
                    : runner.running
                    ? "等待对端节点加入当前网络"
                    : "点击下方按钮立即启动 EasyTier 核心"}
                </div>
                {!coreOverview?.activeVersion ? (
                  <button
                    onClick={() => handleOpenSettings("core")}
                    className="nd-btn-primary mt-3"
                  >
                    前往核心管理
                  </button>
                ) : !runner.running ? (
                  <button
                    disabled={busy}
                    onClick={() => handleToggleConnect(true)}
                    className="nd-btn-primary mt-3"
                  >
                    立即连接
                  </button>
                ) : null}
              </div>
            ) : (
              runner.peers.map((peer, idx) => {
                const isP2p = peer.cost.toLowerCase() === "p2p";
                const isSel = selectedPeerId === peer.id;
                const kind = peer.isLocal ? hubKind : guessDeviceKind(peer.hostname);
                return (
                  <div
                    key={peer.id || idx}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedPeerId((cur) => (cur === peer.id ? null : peer.id));
                    }}
                    className="flex items-center justify-between p-2.5 rounded-lg cursor-pointer transition"
                    style={{
                      background: isSel ? "var(--nd-accent-subtle)" : "var(--nd-card)",
                      border: isSel
                        ? "1.5px solid var(--nd-accent)"
                        : "1px solid var(--nd-border)",
                    }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                        style={{
                          background: "var(--nd-accent-subtle)",
                          color: "var(--nd-accent)",
                        }}
                      >
                        <DeviceGlyph kind={kind} size={17} />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[13px] font-semibold truncate">
                            {peer.hostname || "未命名设备"}
                          </span>
                          <span
                            className="text-[10px] px-1.5 py-0.2 rounded font-semibold shrink-0"
                            style={{
                              background: peer.isLocal
                                ? "var(--nd-accent-subtle)"
                                : isP2p
                                ? "var(--nd-success-bg)"
                                : "var(--nd-card-hover)",
                              color: peer.isLocal
                                ? "var(--nd-accent)"
                                : isP2p
                                ? "var(--nd-success)"
                                : "var(--nd-text2)",
                            }}
                          >
                            {peer.isLocal ? "本机" : isP2p ? "P2P" : peer.cost || "中继"}
                          </span>
                        </div>
                        <div
                          className="text-[11.5px] font-mono truncate"
                          style={{ color: "var(--nd-text2)" }}
                        >
                          {peer.ipv4 || "-"}
                          {!peer.isLocal && peer.latMs && peer.latMs !== "-"
                            ? ` · ${Math.round(parseFloat(peer.latMs) || 0)} ms`
                            : ""}
                          {!peer.isLocal && peer.tunnelProto && peer.tunnelProto !== "-"
                            ? ` · ${peer.tunnelProto.toUpperCase()}`
                            : ""}
                        </div>
                      </div>
                    </div>

                    {peer.ipv4 && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleCopyIp(peer);
                          }}
                          className={isSel ? "nd-btn-primary" : "nd-btn"}
                          style={{ padding: "4px 9px" }}
                        >
                          {copiedId === peer.id ? "已复制" : "复制 IP"}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
            </div>

            {/* Unified Peer Detail Popover inside List View */}
            {(() => {
              if (!selectedPeerId) return null;
              const peer = runner.peers.find((p) => p.id === selectedPeerId);
              if (!peer) return null;
              return (
                <div
                  onClick={() => setSelectedPeerId(null)}
                  className="absolute inset-0 z-30 rounded-xl flex items-center justify-center p-3"
                  style={{ background: "rgba(0, 0, 0, 0.14)" }}
                >
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="w-[244px] max-w-full rounded-xl p-3"
                    style={{
                      background: "var(--nd-dialog)",
                      border: "1.5px solid var(--nd-accent)",
                      boxShadow: "0 14px 32px rgba(0,0,0,0.26)",
                    }}
                  >
                    {renderPeerDetailCard(peer)}
                  </div>
                </div>
              );
            })()}
          </div>
        )}

        {/* NEXT THEME: REAL-TIME NETWORK TRAFFIC DUAL SPARKLINE CARD */}
        {isNextTheme && (
          <>
            <div className="nd-card px-3 py-2 shrink-0">
              <div className="flex items-center justify-between text-[11px] mb-1">
                <span className="font-semibold" style={{ color: "var(--nd-text2)" }}>
                  实时网络流量
                </span>
                <span style={{ color: "var(--nd-text3)" }}>最近 60 秒</span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="text-[12px] font-bold font-mono mb-0.5" style={{ color: "var(--nd-text)" }}>
                    <span style={{ color: "var(--nd-accent)" }}>↓</span>{" "}
                    {formatRate(latestRatePoint.rxRate)}
                  </div>
                  <MiniSparkline
                    values={trafficSeries.map((p) => p.rxRate)}
                    stroke={isDark ? "#38BDF8" : "#2563EB"}
                    gradId="nextRxGrad"
                  />
                </div>
                <div>
                  <div className="text-[12px] font-bold font-mono mb-0.5" style={{ color: "var(--nd-text)" }}>
                    <span style={{ color: "var(--nd-success)" }}>↑</span>{" "}
                    {formatRate(latestRatePoint.txRate)}
                  </div>
                  <MiniSparkline
                    values={trafficSeries.map((p) => p.txRate)}
                    stroke={isDark ? "#34D399" : "#16A34A"}
                    gradId="nextTxGrad"
                  />
                </div>
              </div>
            </div>

            {/* NEXT THEME: 4-TAB BOTTOM NAVIGATION BAR (概览 / 设备 / 监控 / 设置) */}
            <nav className="nd-card p-1 grid grid-cols-4 gap-1 shrink-0">
              <button
                onClick={() => setView("radar")}
                className="flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-lg border-none cursor-pointer transition text-[11px]"
                style={{
                  background: view === "radar" ? "var(--nd-accent-subtle)" : "transparent",
                  color: view === "radar" ? "var(--nd-accent)" : "var(--nd-text2)",
                  fontWeight: view === "radar" ? 600 : 400,
                }}
              >
                <LayoutGrid size={15} />
                <span>概览</span>
              </button>
              <button
                onClick={() => setView("list")}
                className="flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-lg border-none cursor-pointer transition text-[11px]"
                style={{
                  background: view === "list" ? "var(--nd-accent-subtle)" : "transparent",
                  color: view === "list" ? "var(--nd-accent)" : "var(--nd-text2)",
                  fontWeight: view === "list" ? 600 : 400,
                }}
              >
                <Network size={15} />
                <span>设备</span>
              </button>
              <button
                onClick={() => handleOpenSettings("logs")}
                className="flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-lg border-none cursor-pointer transition text-[11px]"
                style={{
                  background: "transparent",
                  color: "var(--nd-text2)",
                }}
              >
                <Activity size={15} />
                <span>监控</span>
              </button>
              <button
                onClick={() => handleOpenSettings("network")}
                className="flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-lg border-none cursor-pointer transition text-[11px]"
                style={{
                  background: "transparent",
                  color: "var(--nd-text2)",
                }}
              >
                <Settings size={15} />
                <span>设置</span>
              </button>
            </nav>
          </>
        )}
      </main>

      {/* 4. COMPACT FOOTER (Mica & Paper only; Next theme removes bottom footer bar for cleaner topology space) */}
      {!isNextTheme && (
        <footer
          className="h-[38px] px-4 flex items-center justify-between shrink-0 text-[12px]"
          style={{ borderTop: "1px solid var(--nd-border)" }}
        >
          <div className="flex items-center gap-1.5 min-w-0" style={{ color: "var(--nd-text2)" }}>
            <RefreshCw
              size={12}
              className={runner.starting ? "animate-spin shrink-0" : "shrink-0"}
            />
            <span className="truncate">
              核心:{" "}
              <strong style={{ color: "var(--nd-text)" }}>
                {coreOverview?.activeVersion || "未安装"}
              </strong>
              {coreOverview?.portableMode ? " (便携)" : " (独立)"}
            </span>
          </div>
        </footer>
      )}
    </div>
  );
};

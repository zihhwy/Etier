import { PeerNode } from "../types/easytier";

export interface PeerTrafficStats {
  rxRate: number;      // bytes/sec
  txRate: number;      // bytes/sec
  sessionRx: number;   // bytes in current core session
  sessionTx: number;   // bytes in current core session
  historyRx: number;   // cumulative historical bytes across sessions
  historyTx: number;   // cumulative historical bytes across sessions
}

interface StoredPeerHistory {
  historyRx: number;
  historyTx: number;
  lastCoreRx: number;
  lastCoreTx: number;
}

const STORAGE_KEY = "etier_peer_traffic_history_v1";

/** Parses EasyTier CLI byte strings like "1.34 MB", "269.4 kB", "512 B", "0 B". */
export function parseByteString(raw?: string | null): number {
  if (!raw) return 0;
  const s = raw.trim();
  if (!s || s === "-") return 0;
  const m = s.match(/^([0-9]+(?:\.[0-9]+)?)\s*([a-zA-Z]*)$/);
  if (!m) return 0;
  const num = parseFloat(m[1]);
  if (!Number.isFinite(num) || num < 0) return 0;
  const unit = (m[2] || "b").toLowerCase();
  if (unit === "b" || unit === "byte" || unit === "bytes") return num;
  if (unit === "kb" || unit === "kib" || unit === "k") return num * 1024;
  if (unit === "mb" || unit === "mib" || unit === "m") return num * 1024 * 1024;
  if (unit === "gb" || unit === "gib" || unit === "g") return num * 1024 * 1024 * 1024;
  if (unit === "tb" || unit === "tib" || unit === "t") return num * 1024 * 1024 * 1024 * 1024;
  return num;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return idx === 0 ? `${Math.round(val)} B` : `${val >= 100 ? val.toFixed(1) : val.toFixed(2)} ${units[idx]}`;
}

export function formatRate(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec < 1) return "0 B/s";
  return `${formatBytes(bytesPerSec)}/s`;
}

export function getPeerTrafficKey(peer: PeerNode): string {
  const ip = (peer.ipv4 || peer.cidr?.split("/")[0] || "").trim();
  if (ip) return ip;
  const host = (peer.hostname || "").trim();
  if (host) return host;
  return peer.id || "unknown";
}

function loadHistory(): Record<string, StoredPeerHistory> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveHistory(map: Record<string, StoredPeerHistory>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota issues
  }
}

export interface TrafficSeriesPoint {
  rxRate: number;
  txRate: number;
}

export class TrafficTracker {
  private prevSample: Record<string, { ts: number; rx: number; tx: number }> = {};
  private history: Record<string, StoredPeerHistory> = loadHistory();
  private latest: Record<string, PeerTrafficStats> = {};
  private series: TrafficSeriesPoint[] = Array.from({ length: 30 }, () => ({ rxRate: 0, txRate: 0 }));

  update(peers: PeerNode[], nowMs: number = Date.now()): Record<string, PeerTrafficStats> {
    let dirty = false;

    for (const peer of peers) {
      if (peer.isLocal) continue;
      const key = getPeerTrafficKey(peer);
      const curRx = parseByteString(peer.rxBytes);
      const curTx = parseByteString(peer.txBytes);

      // Compute real-time rate from previous sample
      const prev = this.prevSample[key];
      let rxRate = 0;
      let txRate = 0;
      if (prev) {
        const dtSec = Math.max(0.5, (nowMs - prev.ts) / 1000);
        const dRx = curRx >= prev.rx ? curRx - prev.rx : curRx;
        const dTx = curTx >= prev.tx ? curTx - prev.tx : curTx;
        rxRate = dRx / dtSec;
        txRate = dTx / dtSec;
      }
      this.prevSample[key] = { ts: nowMs, rx: curRx, tx: curTx };

      // Accumulate persistent historical traffic without double-counting
      const hist = this.history[key];
      if (!hist) {
        this.history[key] = {
          historyRx: curRx,
          historyTx: curTx,
          lastCoreRx: curRx,
          lastCoreTx: curTx,
        };
        dirty = true;
      } else {
        const addRx = curRx >= hist.lastCoreRx ? curRx - hist.lastCoreRx : curRx;
        const addTx = curTx >= hist.lastCoreTx ? curTx - hist.lastCoreTx : curTx;
        if (addRx > 0 || addTx > 0 || curRx < hist.lastCoreRx || curTx < hist.lastCoreTx) {
          hist.historyRx += addRx;
          hist.historyTx += addTx;
          hist.lastCoreRx = curRx;
          hist.lastCoreTx = curTx;
          dirty = true;
        }
      }

      const h = this.history[key];
      this.latest[key] = {
        rxRate,
        txRate,
        sessionRx: curRx,
        sessionTx: curTx,
        historyRx: h.historyRx,
        historyTx: h.historyTx,
      };
    }

    if (dirty) {
      saveHistory(this.history);
    }

    // Record aggregate real-time throughput sample (30 points * 2s = 60s)
    let totalRxRate = 0;
    let totalTxRate = 0;
    for (const peer of peers) {
      if (peer.isLocal) continue;
      const st = this.latest[getPeerTrafficKey(peer)];
      if (st) {
        totalRxRate += st.rxRate;
        totalTxRate += st.txRate;
      }
    }
    this.series = [...this.series.slice(-29), { rxRate: totalRxRate, txRate: totalTxRate }];

    return { ...this.latest };
  }

  getSeries(): TrafficSeriesPoint[] {
    return this.series;
  }

  resetSeries() {
    this.series = Array.from({ length: 30 }, () => ({ rxRate: 0, txRate: 0 }));
  }

  getStats(peer: PeerNode): PeerTrafficStats {
    const key = getPeerTrafficKey(peer);
    const existing = this.latest[key];
    if (existing) return existing;
    const curRx = parseByteString(peer.rxBytes);
    const curTx = parseByteString(peer.txBytes);
    const h = this.history[key];
    return {
      rxRate: 0,
      txRate: 0,
      sessionRx: curRx,
      sessionTx: curTx,
      historyRx: h ? h.historyRx : curRx,
      historyTx: h ? h.historyTx : curTx,
    };
  }

  clearPeerHistory(peer: PeerNode): Record<string, PeerTrafficStats> {
    const key = getPeerTrafficKey(peer);
    const curRx = parseByteString(peer.rxBytes);
    const curTx = parseByteString(peer.txBytes);
    this.history[key] = {
      historyRx: 0,
      historyTx: 0,
      lastCoreRx: curRx,
      lastCoreTx: curTx,
    };
    saveHistory(this.history);
    if (this.latest[key]) {
      this.latest[key] = {
        ...this.latest[key],
        historyRx: 0,
        historyTx: 0,
      };
    }
    return { ...this.latest };
  }
}

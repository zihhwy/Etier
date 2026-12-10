import React, { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import {
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  Play,
  Plus,
  Square,
  Trash2,
  Upload,
} from "lucide-react";
import {
  AclChainEntry,
  AppSettings,
  createEmptyProfile,
  NetworkProfile,
  PEER_PROTOCOL_DEFAULTS,
  RunnerSnapshot,
} from "../types/easytier";

interface NetworkSettingsTabProps {
  settings: AppSettings;
  runner: RunnerSnapshot;
  onUpdateSettings: (next: AppSettings) => void;
  onSaveAndApply: (next: AppSettings) => Promise<void>;
  onToggleRun: (profileId: string, start: boolean) => Promise<void>;
}

const FLAG_ITEMS: { key: keyof NetworkProfile; label: string; desc: string }[] = [
  { key: "latencyFirst", label: "延迟优先 (latency_first)", desc: "优先选择低延迟中继或直连路径" },
  { key: "enableKcpProxy", label: "启用 KCP 代理", desc: "使用 KCP 优化弱网 TCP 延迟与吞吐" },
  { key: "disableKcpInput", label: "禁用 KCP 输入", desc: "不接受其他节点发起的 KCP 连接" },
  { key: "enableQuicProxy", label: "启用 QUIC 代理", desc: "使用 QUIC 协议加速 TCP 传输" },
  { key: "disableQuicInput", label: "禁用 QUIC 输入", desc: "不接受其他节点发起的 QUIC 连接" },
  { key: "disableRelayKcp", label: "禁用中继 KCP", desc: "通过中继转发时禁用 KCP 封装" },
  { key: "multiThread", label: "多线程运行", desc: "启用 Tokio 多线程运行时提升吞吐" },
  { key: "enableExitNode", label: "允许作为出口节点", desc: "允许其他节点通过本机转发公网流量" },
  { key: "noTun", label: "无 TUN 模式 (no_tun)", desc: "不创建虚拟网卡，仅作为中继或 SOCKS5 使用" },
  { key: "useSmoltcp", label: "启用用户态协议栈 (smoltcp)", desc: "为子网代理/KCP 启用用户态 TCP/IP 栈" },
  { key: "enableEncryption", label: "启用流量加密", desc: "对节点间虚拟网络流量进行端到端加密" },
  { key: "enableIpv6", label: "启用 IPv6", desc: "允许通过 IPv6 建立隧道与打洞" },
  { key: "disableP2p", label: "禁用 P2P 直连", desc: "强制全部流量经由中继节点转发" },
  { key: "p2pOnly", label: "仅 P2P 模式", desc: "禁止中继转发，仅保留直连通道" },
  { key: "relayAllPeerRpc", label: "转发所有对端 RPC", desc: "允许转发陌生网络的 RPC 协调包" },
  { key: "disableUdpHolePunching", label: "禁用 UDP 打洞", desc: "关闭标准 UDP NAT 穿透" },
  { key: "disableSymHolePunching", label: "禁用对称 NAT 打洞", desc: "关闭针对对称型 NAT 的端口预测打洞" },
  { key: "bindDevice", label: "绑定物理网卡", desc: "防止路由环路，将底层 socket 绑定到物理口" },
  { key: "proxyForwardBySystem", label: "系统内核转发子网", desc: "使用操作系统路由而非内置 NAT 转发子网" },
  { key: "enableMagicDns", label: "启用 Magic DNS", desc: "允许通过 <hostname>.et.net 访问组网节点" },
  { key: "acceptDns", label: "接受上游 DNS", desc: "接收并应用组网推送的 DNS 记录" },
  { key: "privateMode", label: "私有模式 (private_mode)", desc: "拒绝非同网络名称/密钥节点借助本机中继" },
];

export const NetworkSettingsTab: React.FC<NetworkSettingsTabProps> = ({
  settings,
  runner,
  onUpdateSettings,
  onSaveAndApply,
  onToggleRun,
}) => {
  const [showSecret, setShowSecret] = useState(false);
  const [showCredential, setShowCredential] = useState(false);
  const [openAdvanced, setOpenAdvanced] = useState(false);
  const [openPortForward, setOpenPortForward] = useState(false);
  const [openAcl, setOpenAcl] = useState(false);
  const [tomlPreview, setTomlPreview] = useState<string>("");
  const [statusMsg, setStatusMsg] = useState<string>("");
  const [runningBusy, setRunningBusy] = useState(false);

  const profile =
    settings.profiles.find((p) => p.id === settings.activeProfileId) ?? settings.profiles[0];

  const isThisRunning = runner.running && runner.profileId === profile.id;

  const patchProfile = (patch: Partial<NetworkProfile>) => {
    const nextProfiles = settings.profiles.map((p) =>
      p.id === profile.id ? { ...p, ...patch } : p
    );
    onUpdateSettings({ ...settings, profiles: nextProfiles });
  };

  const handleAddProfile = () => {
    const created = createEmptyProfile(`网络 ${settings.profiles.length + 1}`);
    onUpdateSettings({
      ...settings,
      activeProfileId: created.id,
      profiles: [...settings.profiles, created],
    });
  };

  const handleDeleteProfile = () => {
    if (settings.profiles.length <= 1) return;
    const filtered = settings.profiles.filter((p) => p.id !== profile.id);
    onUpdateSettings({
      ...settings,
      activeProfileId: filtered[0].id,
      profiles: filtered,
    });
  };

  const handleToggleTomlEditor = async () => {
    if (!profile.rawTomlMode) {
      const generated = await invoke<string>("export_profile_toml", { profile });
      setTomlPreview(generated);
      patchProfile({ rawTomlMode: true, rawToml: generated });
    } else {
      try {
        const parsed = await invoke<NetworkProfile>("import_profile_toml", {
          tomlStr: tomlPreview || profile.rawToml,
          base: { ...profile, rawTomlMode: false },
        });
        patchProfile({ ...parsed, rawTomlMode: false });
        setStatusMsg("已从 TOML 同步回表单");
      } catch (e) {
        patchProfile({ rawTomlMode: false });
        setStatusMsg(String(e));
      }
    }
  };

  const handleImportToml = async () => {
    try {
      const selected = await open({
        multiple: false,
        filters: [{ name: "EasyTier TOML 配置", extensions: ["toml"] }],
      });
      if (!selected || typeof selected !== "string") return;
      const content = await invoke<string>("read_text_file", { path: selected });
      const parsed = await invoke<NetworkProfile>("import_profile_toml", {
        tomlStr: content,
        base: profile,
      });
      patchProfile(parsed);
      setTomlPreview(content);
      setStatusMsg("已成功导入 TOML 配置");
    } catch (e) {
      setStatusMsg(`导入失败: ${e}`);
    }
  };

  const handleExportToml = async () => {
    try {
      const toml = await invoke<string>("export_profile_toml", { profile });
      const dest = await save({
        defaultPath: `${profile.networkName || "easytier"}.toml`,
        filters: [{ name: "EasyTier TOML 配置", extensions: ["toml"] }],
      });
      if (!dest) return;
      await invoke("write_text_file", { path: dest, content: toml });
      setStatusMsg("配置已导出为 TOML 文件");
    } catch (e) {
      setStatusMsg(`导出失败: ${e}`);
    }
  };

  const handleRunClick = async () => {
    setRunningBusy(true);
    setStatusMsg("");
    try {
      await onSaveAndApply(settings);
      await onToggleRun(profile.id, !isThisRunning);
    } catch (e) {
      setStatusMsg(String(e));
    } finally {
      setRunningBusy(false);
    }
  };

  return (
    <div className="space-y-3 pb-2">
      {/* 1. Profile Selector Header (Mirrors Official EasyTier GUI top bar) */}
      <div className="nd-card p-3 space-y-2.5">
        <div className="flex items-center gap-2">
          <div className="flex-1 min-w-0">
            <div className="text-[11px] mb-1" style={{ color: "var(--nd-text3)" }}>
              网络配置档案
            </div>
            <div className="flex items-center gap-2">
              <select
                className="nd-select flex-1 min-w-0"
                value={profile.id}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, activeProfileId: e.target.value })
                }
              >
                {settings.profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.networkName})
                  </option>
                ))}
              </select>
              <span
                className="text-[11px] px-2 py-1 rounded-md font-semibold shrink-0"
                style={{
                  background: isThisRunning ? "var(--nd-success-bg)" : "var(--nd-card-hover)",
                  color: isThisRunning ? "var(--nd-success)" : "var(--nd-text3)",
                }}
              >
                {isThisRunning ? "运行中" : "已停止"}
              </span>
            </div>
          </div>
          <div className="flex items-end gap-1.5 pt-4 shrink-0">
            <button onClick={handleAddProfile} className="nd-btn" title="新建网络档案">
              <Plus size={13} /> 新建
            </button>
            <button
              onClick={handleDeleteProfile}
              disabled={settings.profiles.length <= 1}
              className="nd-btn"
              style={{ color: "var(--nd-error)" }}
              title="删除当前档案"
            >
              <Trash2 size={13} />
            </button>
          </div>
        </div>

        {/* Action Strip: Edit as TOML / Import / Export */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <button onClick={handleToggleTomlEditor} className="nd-btn">
              <FileCode2 size={13} />
              {profile.rawTomlMode ? "返回表单视图" : "编辑为文件 (TOML)"}
            </button>
            <button onClick={handleImportToml} className="nd-btn-primary">
              <Upload size={13} /> 导入配置
            </button>
            <button onClick={handleExportToml} className="nd-btn">
              <Download size={13} /> 导出 TOML
            </button>
          </div>
          {statusMsg && (
            <span className="text-[11px]" style={{ color: "var(--nd-accent)" }}>
              {statusMsg}
            </span>
          )}
        </div>
      </div>

      {/* RAW TOML MODE */}
      {profile.rawTomlMode ? (
        <div className="nd-card p-3.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[12.5px] font-semibold">直接编辑 EasyTier TOML 配置文件</span>
            <span className="text-[11px]" style={{ color: "var(--nd-text3)" }}>
              运行时将直接把下方 TOML 传给 easytier-core -c
            </span>
          </div>
          <textarea
            className="nd-input font-mono text-[12px] leading-relaxed"
            rows={18}
            value={tomlPreview || profile.rawToml}
            onChange={(e) => {
              setTomlPreview(e.target.value);
              patchProfile({ rawToml: e.target.value });
            }}
          />
        </div>
      ) : (
        <>
          {/* 2. BASIC SETTINGS (Matches Official EasyTier GUI Screenshot!) */}
          <div className="nd-card p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[13px] font-semibold whitespace-nowrap shrink-0">基础设置</span>
              <input
                className="nd-input w-44 shrink-0 text-[12px]"
                style={{ padding: "3px 8px" }}
                placeholder="档案备注名"
                value={profile.name}
                onChange={(e) => patchProfile({ name: e.target.value })}
              />
            </div>

            {/* Virtual IPv4 + DHCP + Prefix Length */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[12px] font-medium">虚拟 IPv4 地址</label>
                <label className="flex items-center gap-2 text-[12px] cursor-pointer">
                  <span style={{ color: "var(--nd-text2)" }}>DHCP 自动分配</span>
                  <button
                    type="button"
                    data-checked={profile.dhcp}
                    onClick={() => patchProfile({ dhcp: !profile.dhcp })}
                    className="nd-toggle"
                  />
                </label>
              </div>
              <div className="flex items-center gap-2">
                <input
                  className="nd-input font-mono flex-1 min-w-0"
                  disabled={profile.dhcp}
                  placeholder={profile.dhcp ? "已启用 DHCP，由组网自动分配" : "例如 10.144.144.1"}
                  value={profile.dhcp ? "" : profile.virtualIpv4}
                  onChange={(e) => patchProfile({ virtualIpv4: e.target.value })}
                />
                <span className="shrink-0" style={{ color: "var(--nd-text3)" }}>/</span>
                <input
                  type="number"
                  min={1}
                  max={32}
                  disabled={profile.dhcp}
                  className="nd-input font-mono w-[72px] shrink-0 text-center"
                  value={profile.networkLength}
                  onChange={(e) =>
                    patchProfile({ networkLength: Math.max(1, Math.min(32, Number(e.target.value) || 24)) })
                  }
                />
              </div>
            </div>

            {/* Network Name + Network Secret */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="text-[12px] font-medium">网络名称</label>
                <input
                  className="nd-input"
                  placeholder="easytier"
                  value={profile.networkName}
                  onChange={(e) => patchProfile({ networkName: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <label className="text-[12px] font-medium">网络密码</label>
                <div className="relative">
                  <input
                    className="nd-input pr-8"
                    type={showSecret ? "text" : "password"}
                    placeholder="留空或填写密钥"
                    value={profile.networkSecret}
                    onChange={(e) => patchProfile({ networkSecret: e.target.value })}
                  />
                  <button
                    type="button"
                    onClick={() => setShowSecret((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 bg-transparent border-none cursor-pointer p-0.5"
                    style={{ color: "var(--nd-text3)" }}
                  >
                    {showSecret ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>
            </div>

            {/* Secure Mode & Admin Credential */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <label className="flex items-center gap-2 text-[12px] cursor-pointer">
                <button
                  type="button"
                  data-checked={profile.secureModeEnabled}
                  onClick={() => patchProfile({ secureModeEnabled: !profile.secureModeEnabled })}
                  className="nd-toggle"
                />
                <span>安全模式 (Secure Mode)</span>
              </label>

              <button
                type="button"
                onClick={() => setShowCredential((v) => !v)}
                className="bg-transparent border-none cursor-pointer text-[11.5px] hover:underline"
                style={{ color: "var(--nd-accent)" }}
              >
                我有管理员签发的临时凭证 ›
              </button>
            </div>

            {(showCredential || profile.credentialSecret) && (
              <div className="space-y-1">
                <label className="text-[11.5px]" style={{ color: "var(--nd-text2)" }}>
                  临时凭证密钥 (--credential)
                </label>
                <input
                  className="nd-input font-mono text-[12px]"
                  placeholder="填入管理员签发的临时凭证私钥（填此后将免网络密码认证）"
                  value={profile.credentialSecret}
                  onChange={(e) => patchProfile({ credentialSecret: e.target.value })}
                />
              </div>
            )}

            {/* Initial Peers (Moved from Main Window + Exact Official Protocol/Host/Port Row UI!) */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-medium">初始节点 / 中继节点 (Peers)</span>
                <span className="text-[11px]" style={{ color: "var(--nd-text3)" }}>
                  共 {profile.peers.length} 个
                </span>
              </div>

              <div className="space-y-1.5">
                {profile.peers.map((peer, idx) => (
                  <div key={idx} className="flex items-center gap-1.5">
                    <select
                      className="nd-select w-[82px] shrink-0 font-mono text-[12px]"
                      value={peer.protocol}
                      onChange={(e) => {
                        const proto = e.target.value;
                        const next = [...profile.peers];
                        next[idx] = {
                          ...peer,
                          protocol: proto,
                          port: PEER_PROTOCOL_DEFAULTS[proto] ?? peer.port,
                        };
                        patchProfile({ peers: next });
                      }}
                    >
                      {Object.keys(PEER_PROTOCOL_DEFAULTS).map((pr) => (
                        <option key={pr} value={pr}>
                          {pr}
                        </option>
                      ))}
                    </select>
                    <input
                      className="nd-input font-mono flex-1 min-w-0"
                      placeholder="public.easytier.top"
                      value={peer.host}
                      onChange={(e) => {
                        const next = [...profile.peers];
                        next[idx] = { ...peer, host: e.target.value };
                        patchProfile({ peers: next });
                      }}
                    />
                    <span className="shrink-0" style={{ color: "var(--nd-text3)" }}>:</span>
                    <input
                      type="number"
                      className="nd-input font-mono w-[82px] shrink-0 text-center"
                      value={peer.port}
                      onChange={(e) => {
                        const next = [...profile.peers];
                        next[idx] = { ...peer, port: Number(e.target.value) || 0 };
                        patchProfile({ peers: next });
                      }}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        patchProfile({ peers: profile.peers.filter((_, i) => i !== idx) })
                      }
                      className="nd-title-btn shrink-0"
                      style={{ color: "var(--nd-error)" }}
                      title="移除节点"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>

              <button
                type="button"
                onClick={() =>
                  patchProfile({
                    peers: [
                      ...profile.peers,
                      { protocol: "tcp", host: "", port: 11010, peerPublicKey: "" },
                    ],
                  })
                }
                className="w-full py-1.5 rounded-lg text-[12px] cursor-pointer flex items-center justify-center gap-1 transition"
                style={{
                  background: "transparent",
                  border: "1px dashed var(--nd-border-strong)",
                  color: "var(--nd-text2)",
                }}
              >
                <Plus size={13} /> 添加初始节点
              </button>
            </div>
          </div>

          {/* 3. ADVANCED SETTINGS ACCORDION (All Official EasyTier Core Capabilities!) */}
          <div className="nd-card overflow-hidden">
            <button
              type="button"
              onClick={() => setOpenAdvanced((v) => !v)}
              className="w-full px-3.5 py-3 flex items-center justify-between bg-transparent border-none cursor-pointer"
              style={{ color: "var(--nd-text)" }}
            >
              <span className="text-[13px] font-semibold">高级设置（全部 EasyTier 核心参数）</span>
              {openAdvanced ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </button>

            {openAdvanced && (
              <div
                className="px-3.5 pb-3.5 pt-2 space-y-3.5"
                style={{ borderTop: "1px solid var(--nd-border)" }}
              >
                {/* Core Identifiers & Transport Parameters */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-[11.5px] font-medium">主机名 (hostname)</label>
                    <input
                      className="nd-input"
                      placeholder="留空自动获取本机名"
                      value={profile.hostname}
                      onChange={(e) => patchProfile({ hostname: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11.5px] font-medium">默认协议 (default_protocol)</label>
                    <select
                      className="nd-select w-full"
                      value={profile.defaultProtocol}
                      onChange={(e) => patchProfile({ defaultProtocol: e.target.value })}
                    >
                      {["tcp", "udp", "wg", "ws", "wss", "quic", "faketcp"].map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11.5px] font-medium">虚拟网卡名称 (dev_name)</label>
                    <input
                      className="nd-input"
                      placeholder="留空自动分配"
                      value={profile.devName}
                      onChange={(e) => patchProfile({ devName: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11.5px] font-medium">MTU（留空默认 1380）</label>
                    <input
                      type="number"
                      className="nd-input font-mono"
                      placeholder="1380"
                      value={profile.mtu ?? ""}
                      onChange={(e) =>
                        patchProfile({ mtu: e.target.value ? Number(e.target.value) : null })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11.5px] font-medium">数据压缩算法</label>
                    <select
                      className="nd-select w-full"
                      value={profile.dataCompressAlgo}
                      onChange={(e) => patchProfile({ dataCompressAlgo: e.target.value })}
                    >
                      <option value="None">不压缩 (None)</option>
                      <option value="Zstd">Zstd 高效压缩</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11.5px] font-medium">加密算法</label>
                    <select
                      className="nd-select w-full"
                      value={profile.encryptionAlgorithm}
                      onChange={(e) => patchProfile({ encryptionAlgorithm: e.target.value })}
                    >
                      <option value="aes-gcm">aes-gcm (默认)</option>
                      <option value="aes-256-gcm">aes-256-gcm</option>
                      <option value="chacha20">chacha20</option>
                      <option value="openssl-aes-gcm">openssl-aes-gcm</option>
                      <option value="openssl-aes-256-gcm">openssl-aes-256-gcm</option>
                      <option value="openssl-chacha20">openssl-chacha20</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11.5px] font-medium">RPC 管理端口</label>
                    <input
                      className="nd-input font-mono"
                      value={profile.rpcPortal}
                      onChange={(e) => patchProfile({ rpcPortal: e.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11.5px] font-medium">Magic DNS 顶级域</label>
                    <input
                      className="nd-input font-mono"
                      value={profile.tldDnsZone}
                      onChange={(e) => patchProfile({ tldDnsZone: e.target.value })}
                    />
                  </div>
                </div>

                {/* Listeners */}
                <div className="space-y-1">
                  <label className="text-[11.5px] font-medium">
                    本地监听地址 (listeners，每行一个，留空表示不监听)
                  </label>
                  <textarea
                    className="nd-input font-mono text-[11.5px]"
                    rows={3}
                    value={profile.listeners.join("\n")}
                    onChange={(e) =>
                      patchProfile({
                        listeners: e.target.value
                          .split("\n")
                          .map((s) => s.trim())
                          .filter(Boolean),
                      })
                    }
                  />
                </div>

                {/* Mapped Listeners */}
                <div className="space-y-1">
                  <label className="text-[11.5px] font-medium">
                    公网映射监听地址 (mapped_listeners，每行一个，如 tcp://1.2.3.4:11010)
                  </label>
                  <textarea
                    className="nd-input font-mono text-[11.5px]"
                    rows={2}
                    placeholder="可选，用于端口映射后的公网直连宣告"
                    value={profile.mappedListeners.join("\n")}
                    onChange={(e) =>
                      patchProfile({
                        mappedListeners: e.target.value
                          .split("\n")
                          .map((s) => s.trim())
                          .filter(Boolean),
                      })
                    }
                  />
                </div>

                {/* Subnet Proxy (proxy_network) */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-[11.5px] font-medium">子网代理 (Proxy CIDRs)</label>
                    <button
                      type="button"
                      onClick={() =>
                        patchProfile({
                          proxyNetworks: [...profile.proxyNetworks, { cidr: "", mappedCidr: "" }],
                        })
                      }
                      className="nd-btn"
                      style={{ padding: "2px 8px", fontSize: "11px" }}
                    >
                      + 添加子网
                    </button>
                  </div>
                  {profile.proxyNetworks.map((pn, idx) => (
                    <div key={idx} className="flex items-center gap-1.5">
                      <input
                        className="nd-input font-mono flex-1"
                        placeholder="源子网如 192.168.1.0/24"
                        value={pn.cidr}
                        onChange={(e) => {
                          const next = [...profile.proxyNetworks];
                          next[idx] = { ...pn, cidr: e.target.value };
                          patchProfile({ proxyNetworks: next });
                        }}
                      />
                      <span style={{ color: "var(--nd-text3)" }}>→</span>
                      <input
                        className="nd-input font-mono flex-1"
                        placeholder="可选映射 CIDR"
                        value={pn.mappedCidr}
                        onChange={(e) => {
                          const next = [...profile.proxyNetworks];
                          next[idx] = { ...pn, mappedCidr: e.target.value };
                          patchProfile({ proxyNetworks: next });
                        }}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          patchProfile({
                            proxyNetworks: profile.proxyNetworks.filter((_, i) => i !== idx),
                          })
                        }
                        className="nd-title-btn"
                        style={{ color: "var(--nd-error)" }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>

                {/* SOCKS5 & VPN Portal */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="p-2.5 rounded-lg space-y-2" style={{ border: "1px solid var(--nd-border)" }}>
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-semibold">内置 SOCKS5 代理</span>
                      <button
                        type="button"
                        data-checked={profile.enableSocks5}
                        onClick={() => patchProfile({ enableSocks5: !profile.enableSocks5 })}
                        className="nd-toggle"
                      />
                    </div>
                    {profile.enableSocks5 && (
                      <input
                        type="number"
                        className="nd-input font-mono"
                        placeholder="端口 (1080)"
                        value={profile.socks5Port}
                        onChange={(e) =>
                          patchProfile({ socks5Port: Number(e.target.value) || 1080 })
                        }
                      />
                    )}
                  </div>

                  <div className="p-2.5 rounded-lg space-y-2" style={{ border: "1px solid var(--nd-border)" }}>
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-semibold">WireGuard VPN 门户</span>
                      <button
                        type="button"
                        data-checked={profile.vpnPortalEnabled}
                        onClick={() =>
                          patchProfile({ vpnPortalEnabled: !profile.vpnPortalEnabled })
                        }
                        className="nd-toggle"
                      />
                    </div>
                    {profile.vpnPortalEnabled && (
                      <div className="space-y-1.5">
                        <input
                          className="nd-input font-mono text-[11.5px]"
                          placeholder="客户端网段 10.14.14.0/24"
                          value={profile.vpnPortalClientCidr}
                          onChange={(e) =>
                            patchProfile({ vpnPortalClientCidr: e.target.value })
                          }
                        />
                        <input
                          className="nd-input font-mono text-[11.5px]"
                          placeholder="监听 0.0.0.0:22022"
                          value={profile.vpnPortalListen}
                          onChange={(e) => patchProfile({ vpnPortalListen: e.target.value })}
                        />
                      </div>
                    )}
                  </div>
                </div>

                {/* Exit Nodes & Manual Routes & Whitelists */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-[11.5px] font-medium">指定出口节点 IP（逗号分隔）</label>
                    <input
                      className="nd-input font-mono"
                      placeholder="例如 10.144.144.2"
                      value={profile.exitNodes.join(", ")}
                      onChange={(e) =>
                        patchProfile({
                          exitNodes: e.target.value
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11.5px] font-medium">自定义 STUN 服务器（逗号分隔）</label>
                    <input
                      className="nd-input font-mono"
                      placeholder="留空使用内置默认 STUN"
                      value={profile.stunServers.join(", ")}
                      onChange={(e) =>
                        patchProfile({
                          stunServers: e.target.value
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                    />
                  </div>
                </div>

                {/* Manual Routes & Relay Whitelist */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-medium">手动路由表 (routes)</span>
                    <button
                      type="button"
                      data-checked={profile.enableManualRoutes}
                      onClick={() =>
                        patchProfile({ enableManualRoutes: !profile.enableManualRoutes })
                      }
                      className="nd-toggle"
                    />
                  </div>
                  {profile.enableManualRoutes && (
                    <input
                      className="nd-input font-mono"
                      placeholder="仅路由指定网段，逗号分隔，如 192.168.10.0/24, 10.0.0.0/8"
                      value={profile.routes.join(", ")}
                      onChange={(e) =>
                        patchProfile({
                          routes: e.target.value
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                    />
                  )}

                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-medium">转发网络白名单 (foreign_network_whitelist)</span>
                    <button
                      type="button"
                      data-checked={profile.enableRelayNetworkWhitelist}
                      onClick={() =>
                        patchProfile({
                          enableRelayNetworkWhitelist: !profile.enableRelayNetworkWhitelist,
                        })
                      }
                      className="nd-toggle"
                    />
                  </div>
                  {profile.enableRelayNetworkWhitelist && (
                    <input
                      className="nd-input font-mono"
                      placeholder="允许帮哪些网络名中继，空格或逗号分隔（支持 * 通配符）"
                      value={profile.relayNetworkWhitelist.join(" ")}
                      onChange={(e) =>
                        patchProfile({
                          relayNetworkWhitelist: e.target.value
                            .split(/[\s,]+/)
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                    />
                  )}
                </div>

                {/* All Boolean Flags Grid */}
                <div className="space-y-1.5 pt-1">
                  <div className="text-[12px] font-semibold">核心功能开关 (Flags)</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {FLAG_ITEMS.map((item) => {
                      const checked = Boolean(profile[item.key]);
                      return (
                        <div
                          key={item.key}
                          className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg"
                          style={{
                            background: "var(--nd-card-hover)",
                            border: "1px solid var(--nd-border)",
                          }}
                          title={item.desc}
                        >
                          <div className="min-w-0">
                            <div className="text-[11.5px] font-medium truncate">{item.label}</div>
                            <div
                              className="text-[10.5px] truncate"
                              style={{ color: "var(--nd-text3)" }}
                            >
                              {item.desc}
                            </div>
                          </div>
                          <button
                            type="button"
                            data-checked={checked}
                            onClick={() =>
                              patchProfile({ [item.key]: !checked } as Partial<NetworkProfile>)
                            }
                            className="nd-toggle"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* 4. PORT FORWARDING ACCORDION */}
          <div className="nd-card overflow-hidden">
            <button
              type="button"
              onClick={() => setOpenPortForward((v) => !v)}
              className="w-full px-3.5 py-3 flex items-center justify-between bg-transparent border-none cursor-pointer"
              style={{ color: "var(--nd-text)" }}
            >
              <span className="text-[13px] font-semibold">
                端口转发 ({profile.portForwards.length})
              </span>
              {openPortForward ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </button>

            {openPortForward && (
              <div
                className="px-3.5 pb-3.5 pt-2.5 space-y-2"
                style={{ borderTop: "1px solid var(--nd-border)" }}
              >
                {profile.portForwards.map((pf, idx) => (
                  <div key={idx} className="flex items-center gap-1.5">
                    <select
                      className="nd-select w-[70px] font-mono"
                      value={pf.proto}
                      onChange={(e) => {
                        const next = [...profile.portForwards];
                        next[idx] = { ...pf, proto: e.target.value };
                        patchProfile({ portForwards: next });
                      }}
                    >
                      <option value="tcp">tcp</option>
                      <option value="udp">udp</option>
                    </select>
                    <input
                      className="nd-input font-mono flex-1"
                      placeholder="本地绑定 0.0.0.0:8080"
                      value={pf.bindAddr}
                      onChange={(e) => {
                        const next = [...profile.portForwards];
                        next[idx] = { ...pf, bindAddr: e.target.value };
                        patchProfile({ portForwards: next });
                      }}
                    />
                    <span style={{ color: "var(--nd-text3)" }}>→</span>
                    <input
                      className="nd-input font-mono flex-1"
                      placeholder="目标 10.144.144.2:80"
                      value={pf.dstAddr}
                      onChange={(e) => {
                        const next = [...profile.portForwards];
                        next[idx] = { ...pf, dstAddr: e.target.value };
                        patchProfile({ portForwards: next });
                      }}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        patchProfile({
                          portForwards: profile.portForwards.filter((_, i) => i !== idx),
                        })
                      }
                      className="nd-title-btn"
                      style={{ color: "var(--nd-error)" }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    patchProfile({
                      portForwards: [
                        ...profile.portForwards,
                        { proto: "tcp", bindAddr: "0.0.0.0:8080", dstAddr: "10.144.144.2:80" },
                      ],
                    })
                  }
                  className="w-full py-1.5 rounded-lg text-[12px] cursor-pointer flex items-center justify-center gap-1"
                  style={{
                    background: "transparent",
                    border: "1px dashed var(--nd-border-strong)",
                    color: "var(--nd-text2)",
                  }}
                >
                  <Plus size={13} /> 添加端口转发规则
                </button>
              </div>
            )}
          </div>

          {/* 5. ACCESS CONTROL (ACL) ACCORDION */}
          <div className="nd-card overflow-hidden">
            <button
              type="button"
              onClick={() => setOpenAcl((v) => !v)}
              className="w-full px-3.5 py-3 flex items-center justify-between bg-transparent border-none cursor-pointer"
              style={{ color: "var(--nd-text)" }}
            >
              <span className="text-[13px] font-semibold">
                访问控制 (ACL){profile.aclEnabled ? ` · ${profile.aclChains.length} 条链` : ""}
              </span>
              {openAcl ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
            </button>

            {openAcl && (
              <div
                className="px-3.5 pb-3.5 pt-2.5 space-y-2.5"
                style={{ borderTop: "1px solid var(--nd-border)" }}
              >
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[12px] font-semibold">启用防火墙访问控制 (ACL v1)</div>
                    <div className="text-[11px]" style={{ color: "var(--nd-text3)" }}>
                      按入站/出站/转发链精细控制端口与 IP 访问权限
                    </div>
                  </div>
                  <button
                    type="button"
                    data-checked={profile.aclEnabled}
                    onClick={() => patchProfile({ aclEnabled: !profile.aclEnabled })}
                    className="nd-toggle"
                  />
                </div>

                {profile.aclEnabled && (
                  <div className="space-y-2.5">
                    {profile.aclChains.map((chain, cIdx) => (
                      <div
                        key={cIdx}
                        className="p-2.5 rounded-lg space-y-2"
                        style={{
                          background: "var(--nd-card-hover)",
                          border: "1px solid var(--nd-border)",
                        }}
                      >
                        <div className="flex items-center gap-1.5">
                          <input
                            className="nd-input flex-1"
                            placeholder="链名称"
                            value={chain.name}
                            onChange={(e) => {
                              const next = [...profile.aclChains];
                              next[cIdx] = { ...chain, name: e.target.value };
                              patchProfile({ aclChains: next });
                            }}
                          />
                          <select
                            className="nd-select"
                            value={chain.chainType}
                            onChange={(e) => {
                              const next = [...profile.aclChains];
                              next[cIdx] = { ...chain, chainType: e.target.value };
                              patchProfile({ aclChains: next });
                            }}
                          >
                            <option value="Inbound">Inbound (入站)</option>
                            <option value="Outbound">Outbound (出站)</option>
                            <option value="Forward">Forward (转发)</option>
                          </select>
                          <select
                            className="nd-select"
                            value={chain.defaultAction}
                            onChange={(e) => {
                              const next = [...profile.aclChains];
                              next[cIdx] = { ...chain, defaultAction: e.target.value };
                              patchProfile({ aclChains: next });
                            }}
                          >
                            <option value="Allow">默认允许</option>
                            <option value="Deny">默认拒绝</option>
                          </select>
                          <button
                            type="button"
                            onClick={() =>
                              patchProfile({
                                aclChains: profile.aclChains.filter((_, i) => i !== cIdx),
                              })
                            }
                            className="nd-title-btn"
                            style={{ color: "var(--nd-error)" }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>

                        {chain.rules.map((rule, rIdx) => (
                          <div key={rIdx} className="grid grid-cols-12 gap-1 items-center text-[11px]">
                            <select
                              className="nd-select col-span-2"
                              value={rule.action}
                              onChange={(e) => {
                                const next: AclChainEntry[] = structuredClone(profile.aclChains);
                                next[cIdx].rules[rIdx].action = e.target.value;
                                patchProfile({ aclChains: next });
                              }}
                            >
                              <option value="Allow">允许</option>
                              <option value="Deny">拒绝</option>
                            </select>
                            <select
                              className="nd-select col-span-2"
                              value={rule.protocol}
                              onChange={(e) => {
                                const next: AclChainEntry[] = structuredClone(profile.aclChains);
                                next[cIdx].rules[rIdx].protocol = e.target.value;
                                patchProfile({ aclChains: next });
                              }}
                            >
                              <option value="Any">Any</option>
                              <option value="Tcp">TCP</option>
                              <option value="Udp">UDP</option>
                              <option value="Icmp">ICMP</option>
                            </select>
                            <input
                              className="nd-input font-mono col-span-4"
                              placeholder="源 IP/CIDR (逗号分隔)"
                              value={rule.sourceIps.join(",")}
                              onChange={(e) => {
                                const next: AclChainEntry[] = structuredClone(profile.aclChains);
                                next[cIdx].rules[rIdx].sourceIps = e.target.value
                                  .split(",")
                                  .map((s) => s.trim())
                                  .filter(Boolean);
                                patchProfile({ aclChains: next });
                              }}
                            />
                            <input
                              className="nd-input font-mono col-span-3"
                              placeholder="端口 如 80,443"
                              value={rule.ports.join(",")}
                              onChange={(e) => {
                                const next: AclChainEntry[] = structuredClone(profile.aclChains);
                                next[cIdx].rules[rIdx].ports = e.target.value
                                  .split(",")
                                  .map((s) => s.trim())
                                  .filter(Boolean);
                                patchProfile({ aclChains: next });
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const next: AclChainEntry[] = structuredClone(profile.aclChains);
                                next[cIdx].rules.splice(rIdx, 1);
                                patchProfile({ aclChains: next });
                              }}
                              className="nd-title-btn col-span-1"
                              style={{ color: "var(--nd-error)" }}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        ))}

                        <button
                          type="button"
                          onClick={() => {
                            const next: AclChainEntry[] = structuredClone(profile.aclChains);
                            next[cIdx].rules.push({
                              name: `rule-${next[cIdx].rules.length + 1}`,
                              protocol: "Tcp",
                              action: "Allow",
                              priority: 100,
                              ports: ["80"],
                              sourceIps: [],
                              destinationIps: [],
                              stateful: true,
                            });
                            patchProfile({ aclChains: next });
                          }}
                          className="nd-btn text-[11px]"
                          style={{ padding: "2px 8px" }}
                        >
                          + 添加规则
                        </button>
                      </div>
                    ))}

                    <button
                      type="button"
                      onClick={() =>
                        patchProfile({
                          aclChains: [
                            ...profile.aclChains,
                            {
                              name: `chain-${profile.aclChains.length + 1}`,
                              chainType: "Inbound",
                              defaultAction: "Allow",
                              enabled: true,
                              rules: [],
                            },
                          ],
                        })
                      }
                      className="w-full py-1.5 rounded-lg text-[12px] cursor-pointer flex items-center justify-center gap-1"
                      style={{
                        background: "transparent",
                        border: "1px dashed var(--nd-border-strong)",
                        color: "var(--nd-text2)",
                      }}
                    >
                      <Plus size={13} /> 添加 ACL 规则链
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}

      {/* 6. PRIMARY RUN / STOP NETWORK CTA */}
      <div className="flex items-center justify-center pt-1">
        <button
          disabled={runningBusy}
          onClick={handleRunClick}
          className="px-6 py-2 rounded-lg text-[13px] font-semibold cursor-pointer border-none flex items-center gap-2 transition hover:brightness-110"
          style={{
            background: isThisRunning ? "var(--nd-error)" : "#10B981",
            color: "#FFFFFF",
            opacity: runningBusy ? 0.6 : 1,
          }}
        >
          {isThisRunning ? (
            <>
              <Square size={13} fill="currentColor" /> 停止网络
            </>
          ) : (
            <>
              <Play size={13} fill="currentColor" /> {runningBusy ? "启动中..." : "运行网络"}
            </>
          )}
        </button>
      </div>
    </div>
  );
};

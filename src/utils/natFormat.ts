export interface NatLabelInfo {
  short: string;      // e.g. "NAT3"
  detail: string;     // e.g. "NAT3（端口受限锥形）"
  raw: string;        // e.g. "PortRestricted"
  level: "good" | "normal" | "warn" | "unknown";
}

/**
 * Maps EasyTier / RFC 3489 NAT type strings into intuitive NAT0–NAT4 labels.
 */
export function formatNatType(raw?: string | null): NatLabelInfo {
  const s = (raw || "").trim();
  const k = s.toLowerCase().replace(/[\s_-]+/g, "");

  if (!k || k === "-" || k === "unknown") {
    return { short: "未知", detail: "未知（检测中或未连接）", raw: s || "Unknown", level: "unknown" };
  }
  if (k === "openinternet" || k === "nopat") {
    return { short: "NAT0", detail: "NAT0（公网直连）", raw: s, level: "good" };
  }
  if (k === "fullcone") {
    return { short: "NAT1", detail: "NAT1（完全锥形 · 极易直连）", raw: s, level: "good" };
  }
  if (k === "restricted" || k === "addressrestricted") {
    return { short: "NAT2", detail: "NAT2（IP 受限锥形 · 较易直连）", raw: s, level: "good" };
  }
  if (k === "portrestricted") {
    return { short: "NAT3", detail: "NAT3（端口受限锥形 · 可直连多数节点）", raw: s, level: "normal" };
  }
  if (k === "symmetriceasyinc") {
    return { short: "NAT4", detail: "NAT4（对称型·端口递增 · 可尝试打洞）", raw: s, level: "warn" };
  }
  if (k === "symmetriceasydec") {
    return { short: "NAT4", detail: "NAT4（对称型·端口递减 · 可尝试打洞）", raw: s, level: "warn" };
  }
  if (k === "symmetric" || k === "symudpfirewall") {
    return { short: "NAT4", detail: "NAT4（对称型 · 打洞较难）", raw: s, level: "warn" };
  }
  if (k === "blocked") {
    return { short: "受阻", detail: "UDP 被阻断（无法 STUN 探测）", raw: s, level: "warn" };
  }
  return { short: s, detail: s, raw: s, level: "unknown" };
}

/**
 * Formats raw `easytier-cli stun` output into a direct, human-readable NAT1–NAT4 report.
 */
export function formatStunDiagnosticOutput(raw: string): string {
  const udpMatch = raw.match(/udp_nat_type:\s*([A-Za-z0-9_]+)/i);
  const tcpMatch = raw.match(/tcp_nat_type:\s*([A-Za-z0-9_]+)/i);

  if (!udpMatch && !tcpMatch) {
    return raw;
  }

  const udp = formatNatType(udpMatch?.[1]);
  const tcp = formatNatType(tcpMatch?.[1]);

  const ipBlockMatch = raw.match(/public_ip:\s*\[([\s\S]*?)\]/i);
  const publicIps: string[] = [];
  if (ipBlockMatch) {
    const quoted = ipBlockMatch[1].match(/"([^"]+)"/g);
    if (quoted) {
      for (const q of quoted) {
        publicIps.push(q.replace(/"/g, ""));
      }
    }
  }

  const ipv6Match = raw.match(/public_ip_v6:\s*Some\(\s*"([^"]+)"\s*\)/i);

  const lines: string[] = [
    `UDP 检测结果：${udp.detail} [${udp.raw}]`,
    `TCP 检测结果：${tcp.detail} [${tcp.raw}]`,
  ];
  if (publicIps.length > 0) {
    lines.push(`公网 IPv4：${publicIps.join("，")}`);
  }
  if (ipv6Match?.[1]) {
    lines.push(`公网 IPv6：${ipv6Match[1]}`);
  }
  return lines.join("\n");
}

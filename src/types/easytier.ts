export interface PeerEntry {
  protocol: string;
  host: string;
  port: number;
  peerPublicKey: string;
}

export interface ProxyNetworkEntry {
  cidr: string;
  mappedCidr: string;
}

export interface PortForwardEntry {
  proto: string;
  bindAddr: string;
  dstAddr: string;
}

export interface AclRuleEntry {
  name: string;
  protocol: string;
  action: string;
  priority: number;
  ports: string[];
  sourceIps: string[];
  destinationIps: string[];
  stateful: boolean;
}

export interface AclChainEntry {
  name: string;
  chainType: string;
  defaultAction: string;
  enabled: boolean;
  rules: AclRuleEntry[];
}

export interface NetworkProfile {
  id: string;
  name: string;
  hostname: string;

  dhcp: boolean;
  virtualIpv4: string;
  networkLength: number;
  networkName: string;
  networkSecret: string;
  secureModeEnabled: boolean;
  credentialSecret: string;
  peers: PeerEntry[];

  defaultProtocol: string;
  devName: string;
  mtu: number | null;
  rpcPortal: string;
  listeners: string[];
  mappedListeners: string[];
  proxyNetworks: ProxyNetworkEntry[];
  enableManualRoutes: boolean;
  routes: string[];
  exitNodes: string[];
  enableSocks5: boolean;
  socks5Port: number;
  vpnPortalEnabled: boolean;
  vpnPortalClientCidr: string;
  vpnPortalListen: string;
  enableRelayNetworkWhitelist: boolean;
  relayNetworkWhitelist: string[];
  tcpWhitelist: string[];
  udpWhitelist: string[];
  stunServers: string[];
  dataCompressAlgo: string;
  encryptionAlgorithm: string;
  tldDnsZone: string;

  latencyFirst: boolean;
  enableKcpProxy: boolean;
  disableKcpInput: boolean;
  enableQuicProxy: boolean;
  disableQuicInput: boolean;
  disableRelayKcp: boolean;
  multiThread: boolean;
  enableExitNode: boolean;
  noTun: boolean;
  useSmoltcp: boolean;
  enableEncryption: boolean;
  enableIpv6: boolean;
  disableP2p: boolean;
  p2pOnly: boolean;
  relayAllPeerRpc: boolean;
  disableUdpHolePunching: boolean;
  disableSymHolePunching: boolean;
  bindDevice: boolean;
  proxyForwardBySystem: boolean;
  acceptDns: boolean;
  enableMagicDns: boolean;
  privateMode: boolean;

  portForwards: PortForwardEntry[];
  aclEnabled: boolean;
  aclChains: AclChainEntry[];

  rawTomlMode: boolean;
  rawToml: string;
}

export interface AppSettings {
  themeMode: "system" | "light" | "dark";
  backdrop: "mica" | "tabbed" | "acrylic" | "solid";
  accent: "cyan" | "blue" | "indigo" | "teal" | "rose";
  hubIcon: "auto" | "desktop" | "laptop";
  windowSizeMode: "fixed" | "free";
  windowLockPosition: boolean;
  autoStart: boolean;
  autoConnect: boolean;
  closeToTray: boolean;
  coreMirror: string;
  coreChannel: "stable" | "prerelease";
  customCoreDir: string;
  activeCoreVersion: string;
  activeProfileId: string;
  profiles: NetworkProfile[];
}

export interface InstalledCore {
  version: string;
  path: string;
  coreExe: string;
  cliExe: string;
  hasWintun: boolean;
  detectedVersion: string;
  isActive: boolean;
}

export interface RemoteRelease {
  tag: string;
  name: string;
  prerelease: boolean;
  assetName: string;
  downloadUrl: string;
  publishedAt: string;
}

export interface CoreOverview {
  coreRootDir: string;
  portableMode: boolean;
  activeVersion: string;
  installed: InstalledCore[];
  arch: string;
}

export interface CoreDownloadProgress {
  tag: string;
  stage: string;
  progress: number;
  message: string;
}

export interface PeerNode {
  id: string;
  hostname: string;
  ipv4: string;
  cidr: string;
  cost: string;
  latMs: string;
  lossRate: string;
  rxBytes: string;
  txBytes: string;
  tunnelProto: string;
  natType: string;
  version: string;
  isLocal: boolean;
}

export interface RunnerSnapshot {
  running: boolean;
  starting: boolean;
  profileId: string;
  profileName: string;
  networkName: string;
  coreVersion: string;
  localIpv4: string;
  localHostname: string;
  localNat: string;
  peers: PeerNode[];
  lastError: string;
  isAdmin: boolean;
  serviceReady: boolean;
}

export interface LogEntry {
  time: string;
  level: string;
  message: string;
}

export const PEER_PROTOCOL_DEFAULTS: Record<string, number> = {
  tcp: 11010,
  udp: 11010,
  wg: 11011,
  ws: 11011,
  wss: 11012,
  quic: 11012,
  faketcp: 11013,
  http: 80,
  https: 443,
  txt: 0,
  srv: 0,
};

export function createEmptyProfile(name = "新组网"): NetworkProfile {
  return {
    id: crypto.randomUUID(),
    name,
    hostname: "",
    dhcp: true,
    virtualIpv4: "10.144.144.1",
    networkLength: 24,
    networkName: "easytier",
    networkSecret: "",
    secureModeEnabled: false,
    credentialSecret: "",
    peers: [{ protocol: "tcp", host: "public.easytier.top", port: 11010, peerPublicKey: "" }],
    defaultProtocol: "tcp",
    devName: "",
    mtu: null,
    rpcPortal: "127.0.0.1:15888",
    listeners: ["tcp://0.0.0.0:11010", "udp://0.0.0.0:11010", "wg://0.0.0.0:11011"],
    mappedListeners: [],
    proxyNetworks: [],
    enableManualRoutes: false,
    routes: [],
    exitNodes: [],
    enableSocks5: false,
    socks5Port: 1080,
    vpnPortalEnabled: false,
    vpnPortalClientCidr: "10.14.14.0/24",
    vpnPortalListen: "0.0.0.0:22022",
    enableRelayNetworkWhitelist: false,
    relayNetworkWhitelist: [],
    tcpWhitelist: [],
    udpWhitelist: [],
    stunServers: [],
    dataCompressAlgo: "None",
    encryptionAlgorithm: "aes-gcm",
    tldDnsZone: "et.net.",
    latencyFirst: false,
    enableKcpProxy: false,
    disableKcpInput: false,
    enableQuicProxy: false,
    disableQuicInput: false,
    disableRelayKcp: false,
    multiThread: true,
    enableExitNode: false,
    noTun: false,
    useSmoltcp: false,
    enableEncryption: true,
    enableIpv6: true,
    disableP2p: false,
    p2pOnly: false,
    relayAllPeerRpc: false,
    disableUdpHolePunching: false,
    disableSymHolePunching: false,
    bindDevice: true,
    proxyForwardBySystem: false,
    acceptDns: false,
    enableMagicDns: false,
    privateMode: false,
    portForwards: [],
    aclEnabled: false,
    aclChains: [],
    rawTomlMode: false,
    rawToml: "",
  };
}

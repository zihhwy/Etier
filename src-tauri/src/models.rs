use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerEntry {
    pub protocol: String,
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub peer_public_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyNetworkEntry {
    pub cidr: String,
    #[serde(default)]
    pub mapped_cidr: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortForwardEntry {
    pub proto: String, // "tcp" | "udp"
    pub bind_addr: String,
    pub dst_addr: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AclRuleEntry {
    pub name: String,
    pub protocol: String, // "Any" | "Tcp" | "Udp" | "Icmp"
    pub action: String,   // "Allow" | "Deny"
    pub priority: u32,
    #[serde(default)]
    pub ports: Vec<String>,
    #[serde(default)]
    pub source_ips: Vec<String>,
    #[serde(default)]
    pub destination_ips: Vec<String>,
    #[serde(default)]
    pub stateful: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AclChainEntry {
    pub name: String,
    pub chain_type: String,     // "Inbound" | "Outbound" | "Forward"
    pub default_action: String, // "Allow" | "Deny"
    pub enabled: bool,
    #[serde(default)]
    pub rules: Vec<AclRuleEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkProfile {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub hostname: String,

    // Basic settings (mirrors official EasyTier GUI v2.7)
    #[serde(default = "default_true")]
    pub dhcp: bool,
    #[serde(default)]
    pub virtual_ipv4: String,
    #[serde(default = "default_net_len")]
    pub network_length: u8,
    #[serde(default = "default_net_name")]
    pub network_name: String,
    #[serde(default)]
    pub network_secret: String,
    #[serde(default)]
    pub secure_mode_enabled: bool,
    #[serde(default)]
    pub credential_secret: String,
    #[serde(default)]
    pub peers: Vec<PeerEntry>,

    // Advanced settings
    #[serde(default = "default_proto")]
    pub default_protocol: String,
    #[serde(default)]
    pub dev_name: String,
    #[serde(default)]
    pub mtu: Option<u32>,
    #[serde(default = "default_rpc_portal")]
    pub rpc_portal: String,
    #[serde(default = "default_listeners")]
    pub listeners: Vec<String>,
    #[serde(default)]
    pub mapped_listeners: Vec<String>,
    #[serde(default)]
    pub proxy_networks: Vec<ProxyNetworkEntry>,
    #[serde(default)]
    pub enable_manual_routes: bool,
    #[serde(default)]
    pub routes: Vec<String>,
    #[serde(default)]
    pub exit_nodes: Vec<String>,
    #[serde(default)]
    pub enable_socks5: bool,
    #[serde(default = "default_socks5_port")]
    pub socks5_port: u16,
    #[serde(default)]
    pub vpn_portal_enabled: bool,
    #[serde(default = "default_vpn_portal_cidr")]
    pub vpn_portal_client_cidr: String,
    #[serde(default = "default_vpn_portal_listen")]
    pub vpn_portal_listen: String,
    #[serde(default)]
    pub enable_relay_network_whitelist: bool,
    #[serde(default)]
    pub relay_network_whitelist: Vec<String>,
    #[serde(default)]
    pub tcp_whitelist: Vec<String>,
    #[serde(default)]
    pub udp_whitelist: Vec<String>,
    #[serde(default)]
    pub stun_servers: Vec<String>,
    #[serde(default = "default_compress")]
    pub data_compress_algo: String,
    #[serde(default = "default_enc_algo")]
    pub encryption_algorithm: String,
    #[serde(default = "default_dns_zone")]
    pub tld_dns_zone: String,

    // All official EasyTier boolean flags
    #[serde(default)]
    pub latency_first: bool,
    #[serde(default)]
    pub enable_kcp_proxy: bool,
    #[serde(default)]
    pub disable_kcp_input: bool,
    #[serde(default = "default_true")]
    pub enable_quic_proxy: bool,
    #[serde(default)]
    pub disable_quic_input: bool,
    #[serde(default)]
    pub disable_relay_kcp: bool,
    #[serde(default = "default_true")]
    pub multi_thread: bool,
    #[serde(default)]
    pub enable_exit_node: bool,
    #[serde(default)]
    pub no_tun: bool,
    #[serde(default)]
    pub use_smoltcp: bool,
    #[serde(default = "default_true")]
    pub enable_encryption: bool,
    #[serde(default = "default_true")]
    pub enable_ipv6: bool,
    #[serde(default)]
    pub disable_p2p: bool,
    #[serde(default)]
    pub p2p_only: bool,
    #[serde(default)]
    pub relay_all_peer_rpc: bool,
    #[serde(default)]
    pub disable_udp_hole_punching: bool,
    #[serde(default)]
    pub disable_sym_hole_punching: bool,
    #[serde(default = "default_true")]
    pub bind_device: bool,
    #[serde(default)]
    pub proxy_forward_by_system: bool,
    #[serde(default)]
    pub accept_dns: bool,
    #[serde(default)]
    pub enable_magic_dns: bool,
    #[serde(default)]
    pub private_mode: bool,

    // Port forwards & ACL
    #[serde(default)]
    pub port_forwards: Vec<PortForwardEntry>,
    #[serde(default)]
    pub acl_enabled: bool,
    #[serde(default)]
    pub acl_chains: Vec<AclChainEntry>,

    // Optional raw TOML editing mode
    #[serde(default)]
    pub raw_toml_mode: bool,
    #[serde(default)]
    pub raw_toml: String,
}

fn default_true() -> bool { true }
fn default_net_len() -> u8 { 24 }
fn default_net_name() -> String { "easytier".to_string() }
fn default_proto() -> String { "tcp".to_string() }
fn default_rpc_portal() -> String { "127.0.0.1:15888".to_string() }
fn default_socks5_port() -> u16 { 1080 }
fn default_vpn_portal_cidr() -> String { "10.14.14.0/24".to_string() }
fn default_vpn_portal_listen() -> String { "0.0.0.0:22022".to_string() }
fn default_compress() -> String { "None".to_string() }
fn default_enc_algo() -> String { "aes-gcm".to_string() }
fn default_dns_zone() -> String { "et.net.".to_string() }
fn default_listeners() -> Vec<String> {
    vec![
        "tcp://0.0.0.0:11010".to_string(),
        "udp://0.0.0.0:11010".to_string(),
        "wg://0.0.0.0:11011".to_string(),
    ]
}

impl Default for NetworkProfile {
    fn default() -> Self {
        let host = hostname::get()
            .ok()
            .and_then(|s| s.into_string().ok())
            .unwrap_or_else(|| "Windows-PC".to_string());
        Self {
            id: Uuid::new_v4().to_string(),
            name: "默认组网".to_string(),
            hostname: host,
            dhcp: true,
            virtual_ipv4: "10.144.144.1".to_string(),
            network_length: 24,
            network_name: "easytier".to_string(),
            network_secret: String::new(),
            secure_mode_enabled: false,
            credential_secret: String::new(),
            peers: vec![PeerEntry {
                protocol: "tcp".to_string(),
                host: "public.easytier.top".to_string(),
                port: 11010,
                peer_public_key: String::new(),
            }],
            default_protocol: "tcp".to_string(),
            dev_name: String::new(),
            mtu: None,
            rpc_portal: "127.0.0.1:15888".to_string(),
            listeners: default_listeners(),
            mapped_listeners: vec![],
            proxy_networks: vec![],
            enable_manual_routes: false,
            routes: vec![],
            exit_nodes: vec![],
            enable_socks5: false,
            socks5_port: 1080,
            vpn_portal_enabled: false,
            vpn_portal_client_cidr: "10.14.14.0/24".to_string(),
            vpn_portal_listen: "0.0.0.0:22022".to_string(),
            enable_relay_network_whitelist: false,
            relay_network_whitelist: vec![],
            tcp_whitelist: vec![],
            udp_whitelist: vec![],
            stun_servers: vec![],
            data_compress_algo: "None".to_string(),
            encryption_algorithm: "aes-gcm".to_string(),
            tld_dns_zone: "et.net.".to_string(),
            latency_first: false,
            enable_kcp_proxy: false,
            disable_kcp_input: false,
            enable_quic_proxy: true,
            disable_quic_input: false,
            disable_relay_kcp: false,
            multi_thread: true,
            enable_exit_node: false,
            no_tun: false,
            use_smoltcp: false,
            enable_encryption: true,
            enable_ipv6: true,
            disable_p2p: false,
            p2p_only: false,
            relay_all_peer_rpc: false,
            disable_udp_hole_punching: false,
            disable_sym_hole_punching: false,
            bind_device: true,
            proxy_forward_by_system: false,
            accept_dns: false,
            enable_magic_dns: false,
            private_mode: false,
            port_forwards: vec![],
            acl_enabled: false,
            acl_chains: vec![],
            raw_toml_mode: false,
            raw_toml: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default = "default_theme_mode")]
    pub theme_mode: String, // "system" | "light" | "dark"
    #[serde(default = "default_backdrop")]
    pub backdrop: String, // "mica" | "tabbed" | "acrylic" | "solid"
    #[serde(default = "default_accent")]
    pub accent: String, // "cyan" | "blue" | "indigo" | "teal" | "rose"
    #[serde(default = "default_hub_icon")]
    pub hub_icon: String, // "auto" | "desktop" | "laptop"
    #[serde(default = "default_window_size_mode")]
    pub window_size_mode: String, // "fixed" (9:16) | "free"
    #[serde(default = "default_true")]
    pub window_lock_position: bool, // true = dock bottom-right, false = free drag
    #[serde(default)]
    pub auto_start: bool,
    #[serde(default)]
    pub auto_connect: bool,
    #[serde(default = "default_true")]
    pub close_to_tray: bool,
    #[serde(default)]
    pub core_mirror: String, // "" = GitHub direct, or "https://ghfast.top/"
    #[serde(default = "default_channel")]
    pub core_channel: String, // "stable" | "prerelease"
    #[serde(default)]
    pub custom_core_dir: String,
    #[serde(default)]
    pub active_core_version: String,
    #[serde(default)]
    pub active_profile_id: String,
    #[serde(default)]
    pub profiles: Vec<NetworkProfile>,
}

fn default_theme_mode() -> String { "system".to_string() }
fn default_backdrop() -> String { "mica".to_string() }
fn default_accent() -> String { "cyan".to_string() }
fn default_hub_icon() -> String { "auto".to_string() }
fn default_window_size_mode() -> String { "fixed".to_string() }
fn default_channel() -> String { "stable".to_string() }

impl Default for AppSettings {
    fn default() -> Self {
        let p = NetworkProfile::default();
        let pid = p.id.clone();
        Self {
            theme_mode: "system".to_string(),
            backdrop: "mica".to_string(),
            accent: "cyan".to_string(),
            hub_icon: "auto".to_string(),
            window_size_mode: "fixed".to_string(),
            window_lock_position: true,
            auto_start: false,
            auto_connect: false,
            close_to_tray: true,
            core_mirror: String::new(),
            core_channel: "stable".to_string(),
            custom_core_dir: String::new(),
            active_core_version: String::new(),
            active_profile_id: pid,
            profiles: vec![p],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledCore {
    pub version: String,
    pub path: String,
    pub core_exe: String,
    pub cli_exe: String,
    pub has_wintun: bool,
    pub detected_version: String,
    pub is_active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteRelease {
    pub tag: String,
    pub name: String,
    pub prerelease: bool,
    pub asset_name: String,
    pub download_url: String,
    pub published_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoreOverview {
    pub core_root_dir: String,
    pub portable_mode: bool,
    pub active_version: String,
    pub installed: Vec<InstalledCore>,
    pub arch: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoreDownloadProgress {
    pub tag: String,
    pub stage: String, // "downloading" | "extracting" | "verifying" | "switching" | "done" | "error"
    pub progress: u8,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeerNode {
    pub id: String,
    pub hostname: String,
    pub ipv4: String,
    pub cidr: String,
    pub cost: String, // "Local" | "p2p" | "relay" | "relay(N)"
    pub lat_ms: String,
    pub loss_rate: String,
    pub rx_bytes: String,
    pub tx_bytes: String,
    pub tunnel_proto: String,
    pub nat_type: String,
    pub version: String,
    pub is_local: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunnerSnapshot {
    pub running: bool,
    pub starting: bool,
    pub profile_id: String,
    pub profile_name: String,
    pub network_name: String,
    pub core_version: String,
    pub local_ipv4: String,
    pub local_hostname: String,
    pub local_nat: String,
    pub peers: Vec<PeerNode>,
    pub last_error: String,
    pub is_admin: bool,
    pub service_ready: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    pub time: String,
    pub level: String,
    pub message: String,
}

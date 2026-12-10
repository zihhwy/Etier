use crate::backdrop::is_process_elevated;
use crate::core_manager::{resolve_data_root, scan_installed_cores};
use crate::models::{AppSettings, LogEntry, NetworkProfile, PeerNode, RunnerSnapshot};
use crate::service_mode::{
    is_service_available, service_poll_logs, service_start_core, service_stop_core,
};
use crate::toml_gen::profile_to_toml;
use chrono::Local;
use std::collections::VecDeque;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::Mutex as AsyncMutex;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

pub struct EtRunner {
    child: AsyncMutex<Option<Child>>,
    using_service: AsyncMutex<bool>,
    poll_abort: AsyncMutex<Option<tokio::task::AbortHandle>>,
    snapshot: Arc<Mutex<RunnerSnapshot>>,
    logs: Arc<Mutex<VecDeque<LogEntry>>>,
    cli_path: Arc<Mutex<String>>,
    rpc_portal: Arc<Mutex<String>>,
}

impl EtRunner {
    pub fn new() -> Self {
        Self {
            child: AsyncMutex::new(None),
            using_service: AsyncMutex::new(false),
            poll_abort: AsyncMutex::new(None),
            snapshot: Arc::new(Mutex::new(RunnerSnapshot {
                running: false,
                starting: false,
                profile_id: String::new(),
                profile_name: String::new(),
                network_name: String::new(),
                core_version: String::new(),
                local_ipv4: String::new(),
                local_hostname: String::new(),
                local_nat: String::new(),
                peers: vec![],
                last_error: String::new(),
                is_admin: is_process_elevated(),
                service_ready: false,
            })),
            logs: Arc::new(Mutex::new(VecDeque::with_capacity(500))),
            cli_path: Arc::new(Mutex::new(String::new())),
            rpc_portal: Arc::new(Mutex::new("127.0.0.1:15888".to_string())),
        }
    }

    pub fn get_snapshot(&self) -> RunnerSnapshot {
        self.snapshot.lock().unwrap().clone()
    }

    pub async fn refresh_service_state(&self, app: &AppHandle) -> bool {
        let ready = is_service_available().await;
        {
            let mut snap = self.snapshot.lock().unwrap();
            snap.service_ready = ready;
            snap.is_admin = is_process_elevated();
        }
        let _ = app.emit("et-status-update", self.get_snapshot());
        ready
    }

    pub fn get_logs(&self) -> Vec<LogEntry> {
        self.logs.lock().unwrap().iter().cloned().collect()
    }

    pub fn clear_logs(&self) {
        self.logs.lock().unwrap().clear();
    }

    fn push_log(logs: &Arc<Mutex<VecDeque<LogEntry>>>, app: &AppHandle, level: &str, msg: String) {
        let entry = LogEntry {
            time: Local::now().format("%H:%M:%S").to_string(),
            level: level.to_string(),
            message: msg,
        };
        {
            let mut q = logs.lock().unwrap();
            if q.len() >= 500 {
                q.pop_front();
            }
            q.push_back(entry.clone());
        }
        let _ = app.emit("et-log", entry);
    }

    pub async fn stop(&self, app: &AppHandle) -> Result<(), String> {
        if let Some(handle) = self.poll_abort.lock().await.take() {
            handle.abort();
        }

        let was_svc = {
            let mut flag = self.using_service.lock().await;
            let cur = *flag;
            *flag = false;
            cur
        };

        if was_svc {
            let _ = service_stop_core().await;
            Self::push_log(
                &self.logs,
                app,
                "INFO",
                "已通知后台服务停止 EasyTier 核心".to_string(),
            );
        }

        if let Some(mut child) = self.child.lock().await.take() {
            let _ = child.kill().await;
            let _ = child.wait().await;
            Self::push_log(&self.logs, app, "INFO", "EasyTier 核心已停止运行".to_string());
        }

        {
            let mut snap = self.snapshot.lock().unwrap();
            snap.running = false;
            snap.starting = false;
            snap.peers.clear();
            snap.local_ipv4.clear();
        }
        let _ = app.emit("et-status-update", self.get_snapshot());
        Ok(())
    }

    pub async fn start(
        &self,
        app: &AppHandle,
        settings: &AppSettings,
        profile: &NetworkProfile,
    ) -> Result<RunnerSnapshot, String> {
        // Stop any running instance cleanly first
        self.stop(app).await?;

        let overview = scan_installed_cores(&settings.custom_core_dir, &settings.active_core_version);
        let active_core = overview
            .installed
            .iter()
            .find(|c| c.version == overview.active_version)
            .ok_or_else(|| {
                "尚未安装 EasyTier 核心！请先在「设置 → 核心管理」下载或导入独立核心包。"
                    .to_string()
            })?;

        let core_exe = PathBuf::from(&active_core.core_exe);
        let core_dir = core_exe
            .parent()
            .ok_or_else(|| "无法定位核心目录".to_string())?
            .to_path_buf();

        // Write runtime TOML config file
        let (data_root, _) = resolve_data_root();
        let runtime_dir = data_root.join("runtime");
        let _ = std::fs::create_dir_all(&runtime_dir);
        let config_path = runtime_dir.join(format!("{}.toml", profile.id));
        let toml_content = profile_to_toml(profile);
        std::fs::write(&config_path, &toml_content)
            .map_err(|e| format!("写入运行时配置失败: {}", e))?;

        let rpc = if profile.rpc_portal.trim().is_empty() {
            "127.0.0.1:15888".to_string()
        } else {
            profile.rpc_portal.trim().to_string()
        };

        let svc_ready = is_service_available().await;

        *self.cli_path.lock().unwrap() = active_core.cli_exe.clone();
        *self.rpc_portal.lock().unwrap() = rpc.clone();

        {
            let mut snap = self.snapshot.lock().unwrap();
            snap.running = false;
            snap.starting = true;
            snap.profile_id = profile.id.clone();
            snap.profile_name = profile.name.clone();
            snap.network_name = profile.network_name.clone();
            snap.core_version = active_core.version.clone();
            snap.local_hostname = profile.hostname.clone();
            snap.last_error.clear();
            snap.peers.clear();
            snap.is_admin = is_process_elevated();
            snap.service_ready = svc_ready;
        }
        let _ = app.emit("et-status-update", self.get_snapshot());

        let use_service = svc_ready;
        if use_service {
            Self::push_log(
                &self.logs,
                app,
                "INFO",
                format!(
                    "通过后台免提权服务启动核心 {} (网络: {}, RPC: {})",
                    active_core.version, profile.network_name, rpc
                ),
            );
            service_start_core(
                &core_exe.to_string_lossy(),
                &config_path.to_string_lossy(),
                &rpc,
            )
            .await
            .map_err(|e| {
                self.snapshot.lock().unwrap().starting = false;
                self.snapshot.lock().unwrap().last_error = e.clone();
                let _ = app.emit("et-status-update", self.get_snapshot());
                e
            })?;
            *self.using_service.lock().await = true;
        } else {
            Self::push_log(
                &self.logs,
                app,
                "INFO",
                format!(
                    "正在直接启动独立核心 {} (网络: {}, RPC: {})",
                    active_core.version, profile.network_name, rpc
                ),
            );

            let mut cmd = Command::new(&core_exe);
            cmd.current_dir(&core_dir)
                .arg("-c")
                .arg(&config_path)
                .arg("--rpc-portal")
                .arg(&rpc)
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());

            #[cfg(target_os = "windows")]
            cmd.creation_flags(CREATE_NO_WINDOW);

            let mut child = cmd.spawn().map_err(|e| {
                let err = format!("启动 easytier-core.exe 失败: {}", e);
                self.snapshot.lock().unwrap().starting = false;
                self.snapshot.lock().unwrap().last_error = err.clone();
                let _ = app.emit("et-status-update", self.get_snapshot());
                err
            })?;

            let stdout = child.stdout.take();
            let stderr = child.stderr.take();
            *self.child.lock().await = Some(child);

            if let Some(out) = stdout {
                let logs_ref = Arc::clone(&self.logs);
                let app_clone = app.clone();
                tokio::spawn(async move {
                    let mut reader = BufReader::new(out).lines();
                    while let Ok(Some(line)) = reader.next_line().await {
                        let level = if line.contains("ERROR") {
                            "ERROR"
                        } else if line.contains("WARN") {
                            "WARN"
                        } else {
                            "INFO"
                        };
                        Self::push_log(&logs_ref, &app_clone, level, line);
                    }
                });
            }

            if let Some(err_stream) = stderr {
                let logs_ref = Arc::clone(&self.logs);
                let snap_ref = Arc::clone(&self.snapshot);
                let app_clone = app.clone();
                tokio::spawn(async move {
                    let mut reader = BufReader::new(err_stream).lines();
                    while let Ok(Some(line)) = reader.next_line().await {
                        if line.to_ascii_lowercase().contains("error")
                            || line.to_ascii_lowercase().contains("access is denied")
                        {
                            snap_ref.lock().unwrap().last_error = line.clone();
                        }
                        Self::push_log(&logs_ref, &app_clone, "WARN", line);
                    }
                });
            }
        }

        {
            let mut snap = self.snapshot.lock().unwrap();
            snap.running = true;
            snap.starting = false;
        }
        let _ = app.emit("et-status-update", self.get_snapshot());

        // Background poller: easytier-cli JSON peers + (if service mode) service logs
        let snap_ref = Arc::clone(&self.snapshot);
        let logs_ref = Arc::clone(&self.logs);
        let cli_ref = Arc::clone(&self.cli_path);
        let rpc_ref = Arc::clone(&self.rpc_portal);
        let app_poll = app.clone();

        let poll_task = tokio::spawn(async move {
            let mut interval = tokio::time::interval(std::time::Duration::from_secs(2));
            let mut last_log_id: u64 = 0;
            loop {
                interval.tick().await;
                let running = snap_ref.lock().unwrap().running;
                if !running {
                    break;
                }

                if use_service {
                    if let Ok((svc_running, svc_err, items)) = service_poll_logs(last_log_id).await {
                        for item in items {
                            if item.id > last_log_id {
                                last_log_id = item.id;
                            }
                            {
                                let mut q = logs_ref.lock().unwrap();
                                if q.len() >= 500 {
                                    q.pop_front();
                                }
                                q.push_back(item.entry.clone());
                            }
                            let _ = app_poll.emit("et-log", item.entry);
                        }
                        if !svc_err.is_empty() {
                            snap_ref.lock().unwrap().last_error = svc_err;
                        }
                        if !svc_running {
                            snap_ref.lock().unwrap().running = false;
                            let _ = app_poll.emit(
                                "et-status-update",
                                snap_ref.lock().unwrap().clone(),
                            );
                            break;
                        }
                    }
                }

                let cli_exe = cli_ref.lock().unwrap().clone();
                let rpc_addr = rpc_ref.lock().unwrap().clone();
                if cli_exe.is_empty() || !PathBuf::from(&cli_exe).is_file() {
                    continue;
                }

                if let Ok(peers) = query_cli_peers(&cli_exe, &rpc_addr).await {
                    let mut snap = snap_ref.lock().unwrap();
                    if let Some(local) = peers.iter().find(|p| p.is_local) {
                        snap.local_ipv4 = local.ipv4.clone();
                        if !local.hostname.is_empty() {
                            snap.local_hostname = local.hostname.clone();
                        }
                        snap.local_nat = local.nat_type.clone();
                    }
                    snap.peers = peers;
                    let clone = snap.clone();
                    drop(snap);
                    let _ = app_poll.emit("et-status-update", clone);
                }
            }
        });

        *self.poll_abort.lock().await = Some(poll_task.abort_handle());
        Ok(self.get_snapshot())
    }

    pub async fn run_cli_raw(&self, subcommand: &str) -> Result<String, String> {
        let cli_exe = self.cli_path.lock().unwrap().clone();
        let rpc_addr = self.rpc_portal.lock().unwrap().clone();
        if cli_exe.is_empty() || !PathBuf::from(&cli_exe).is_file() {
            return Err("未找到 easytier-cli.exe".to_string());
        }
        let mut cmd = Command::new(&cli_exe);
        cmd.arg("-p").arg(&rpc_addr).arg(subcommand);
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);
        let out = cmd.output().await.map_err(|e| e.to_string())?;
        let text = String::from_utf8_lossy(&out.stdout).to_string();
        if text.trim().is_empty() {
            Ok(String::from_utf8_lossy(&out.stderr).to_string())
        } else {
            Ok(text)
        }
    }
}

async fn query_cli_peers(cli_exe: &str, rpc_addr: &str) -> Result<Vec<PeerNode>, String> {
    let mut cmd = Command::new(cli_exe);
    cmd.args(["-p", rpc_addr, "-o", "json", "peer"]);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = cmd.output().await.map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).to_string());
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    let parsed: serde_json::Value =
        serde_json::from_str(stdout.trim()).map_err(|e| e.to_string())?;

    let arr_opt = if let Some(arr) = parsed.as_array() {
        Some(arr.clone())
    } else if let Some(obj) = parsed.as_object() {
        obj.values().find_map(|v| v.as_array().cloned())
    } else {
        None
    };

    let Some(items) = arr_opt else {
        return Ok(vec![]);
    };

    let mut result = Vec::new();
    for item in items {
        let s = |k: &str| {
            item.get(k)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string()
        };
        let cost = s("cost");
        let is_local = cost.eq_ignore_ascii_case("local");
        let cidr = s("cidr");
        let mut ipv4 = s("ipv4");
        if ipv4.is_empty() && !cidr.is_empty() {
            ipv4 = cidr.split('/').next().unwrap_or("").to_string();
        }
        result.push(PeerNode {
            id: s("id"),
            hostname: s("hostname"),
            ipv4,
            cidr,
            cost,
            lat_ms: s("lat_ms"),
            loss_rate: s("loss_rate"),
            rx_bytes: s("rx_bytes"),
            tx_bytes: s("tx_bytes"),
            tunnel_proto: s("tunnel_proto"),
            nat_type: s("nat_type"),
            version: s("version"),
            is_local,
        });
    }
    Ok(result)
}

pub async fn ping_target(ip: &str) -> Result<String, String> {
    let target = ip.trim();
    if target.is_empty() {
        return Err("无效 IP".to_string());
    }
    let mut cmd = Command::new("ping");
    #[cfg(target_os = "windows")]
    {
        cmd.args(["-n", "1", "-w", "1500", target]);
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(target_os = "windows"))]
    {
        cmd.args(["-c", "1", "-W", "2", target]);
    }
    let out = cmd.output().await.map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&out.stdout).to_string();
    if out.status.success() {
        if let Some(idx) = text.find("ms") {
            let prefix = &text[..idx];
            if let Some(eq) = prefix.rfind(|c| c == '=' || c == '<') {
                return Ok(format!("{}ms", prefix[eq + 1..].trim()));
            }
        }
        Ok("可达".to_string())
    } else {
        Err("超时不可达".to_string())
    }
}

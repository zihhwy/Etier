use crate::models::LogEntry;
use chrono::Local;
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;

pub const SERVICE_NAME: &str = "EtierService";
pub const SERVICE_DISPLAY: &str = "Etier Core Helper Service";
pub const SERVICE_ADDR: &str = "127.0.0.1:29876";

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServiceRequest {
    token: String,
    cmd: String,
    #[serde(default)]
    core_exe: String,
    #[serde(default)]
    config_path: String,
    #[serde(default)]
    rpc_portal: String,
    #[serde(default)]
    since_id: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceLogItem {
    pub id: u64,
    pub entry: LogEntry,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ServiceResponse {
    ok: bool,
    #[serde(default)]
    error: String,
    #[serde(default)]
    running: bool,
    #[serde(default)]
    last_error: String,
    #[serde(default)]
    logs: Vec<ServiceLogItem>,
}

fn token_file_path() -> PathBuf {
    let base = std::env::var_os("ProgramData")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\ProgramData"));
    base.join("Etier").join("service.token")
}

fn read_or_create_token() -> Result<String, String> {
    let path = token_file_path();
    if let Ok(existing) = std::fs::read_to_string(&path) {
        let t = existing.trim().to_string();
        if t.len() >= 32 {
            return Ok(t);
        }
    }
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let token = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    std::fs::write(&path, &token).map_err(|e| e.to_string())?;
    Ok(token)
}

fn read_token() -> Option<String> {
    std::fs::read_to_string(token_file_path())
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| s.len() >= 32)
}

async fn send_request(req: &ServiceRequest) -> Result<ServiceResponse, String> {
    let stream = tokio::time::timeout(
        std::time::Duration::from_millis(600),
        TcpStream::connect(SERVICE_ADDR),
    )
    .await
    .map_err(|_| "连接后台服务超时".to_string())?
    .map_err(|e| format!("后台服务未运行: {}", e))?;

    let (reader, mut writer) = stream.into_split();
    let mut payload = serde_json::to_string(req).map_err(|e| e.to_string())?;
    payload.push('\n');
    writer
        .write_all(payload.as_bytes())
        .await
        .map_err(|e| e.to_string())?;
    let _ = writer.flush().await;

    let mut line = String::new();
    let mut br = BufReader::new(reader);
    tokio::time::timeout(std::time::Duration::from_secs(8), br.read_line(&mut line))
        .await
        .map_err(|_| "后台服务响应超时".to_string())?
        .map_err(|e| e.to_string())?;

    serde_json::from_str::<ServiceResponse>(line.trim())
        .map_err(|e| format!("解析后台服务响应失败: {}", e))
}

/// Checks whether EtierService is running and responding with valid token.
pub async fn is_service_available() -> bool {
    let Some(token) = read_token() else {
        return false;
    };
    let req = ServiceRequest {
        token,
        cmd: "ping".to_string(),
        core_exe: String::new(),
        config_path: String::new(),
        rpc_portal: String::new(),
        since_id: 0,
    };
    matches!(send_request(&req).await, Ok(r) if r.ok)
}

pub async fn service_start_core(
    core_exe: &str,
    config_path: &str,
    rpc_portal: &str,
) -> Result<(), String> {
    let token = read_token().ok_or_else(|| "未找到后台服务鉴权凭据".to_string())?;
    let req = ServiceRequest {
        token,
        cmd: "start".to_string(),
        core_exe: core_exe.to_string(),
        config_path: config_path.to_string(),
        rpc_portal: rpc_portal.to_string(),
        since_id: 0,
    };
    let resp = send_request(&req).await?;
    if resp.ok {
        Ok(())
    } else {
        Err(resp.error)
    }
}

pub async fn service_stop_core() -> Result<(), String> {
    let token = read_token().ok_or_else(|| "未找到后台服务鉴权凭据".to_string())?;
    let req = ServiceRequest {
        token,
        cmd: "stop".to_string(),
        core_exe: String::new(),
        config_path: String::new(),
        rpc_portal: String::new(),
        since_id: 0,
    };
    let resp = send_request(&req).await?;
    if resp.ok {
        Ok(())
    } else {
        Err(resp.error)
    }
}

pub async fn service_poll_logs(
    since_id: u64,
) -> Result<(bool, String, Vec<ServiceLogItem>), String> {
    let token = read_token().ok_or_else(|| "未找到后台服务鉴权凭据".to_string())?;
    let req = ServiceRequest {
        token,
        cmd: "logs".to_string(),
        core_exe: String::new(),
        config_path: String::new(),
        rpc_portal: String::new(),
        since_id,
    };
    let resp = send_request(&req).await?;
    if resp.ok {
        Ok((resp.running, resp.last_error, resp.logs))
    } else {
        Err(resp.error)
    }
}

/// Triggers a single UAC prompt to install & start EtierService (runs `etier.exe --install-service`).
pub fn request_install_service_uac() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        run_self_elevated("--install-service")
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(())
    }
}

/// Triggers UAC to stop & remove EtierService (runs `etier.exe --uninstall-service`).
pub fn request_uninstall_service_uac() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        run_self_elevated("--uninstall-service")
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(())
    }
}

#[cfg(target_os = "windows")]
fn run_self_elevated(arg: &str) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_HIDE;

    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let verb: Vec<u16> = OsStr::new("runas").encode_wide().chain(Some(0)).collect();
    let file: Vec<u16> = exe.as_os_str().encode_wide().chain(Some(0)).collect();
    let params: Vec<u16> = OsStr::new(arg).encode_wide().chain(Some(0)).collect();
    let res = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            file.as_ptr(),
            params.as_ptr(),
            std::ptr::null(),
            SW_HIDE,
        )
    };
    if (res as isize) <= 32 {
        return Err("授权请求被取消或启动失败".to_string());
    }
    Ok(())
}

/// Executed in elevated `--install-service` mode. Registers and starts Windows service `EtierService`.
pub fn run_install_service_cli() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;

        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let _ = read_or_create_token();

        // Stop & delete any previous registration cleanly
        let _ = Command::new("sc.exe")
            .args(["stop", SERVICE_NAME])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        std::thread::sleep(std::time::Duration::from_millis(400));
        let _ = Command::new("sc.exe")
            .args(["delete", SERVICE_NAME])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        std::thread::sleep(std::time::Duration::from_millis(400));

        let bin_path = format!("\"{}\" --service", exe.display());
        let create_out = Command::new("sc.exe")
            .args([
                "create",
                SERVICE_NAME,
                "binPath=",
                &bin_path,
                "start=",
                "auto",
                "DisplayName=",
                SERVICE_DISPLAY,
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| e.to_string())?;
        if !create_out.status.success() {
            return Err(String::from_utf8_lossy(&create_out.stderr).to_string());
        }

        let _ = Command::new("sc.exe")
            .args([
                "description",
                SERVICE_NAME,
                "Etier 后台核心托管服务：一次性授权后免 UAC 弹窗启动 EasyTier 虚拟网卡。",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output();

        let _ = Command::new("sc.exe")
            .args(["start", SERVICE_NAME])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }
    Ok(())
}

/// Executed in elevated `--uninstall-service` mode.
pub fn run_uninstall_service_cli() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        use std::process::Command;

        let _ = Command::new("sc.exe")
            .args(["stop", SERVICE_NAME])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        std::thread::sleep(std::time::Duration::from_millis(400));
        let _ = Command::new("sc.exe")
            .args(["delete", SERVICE_NAME])
            .creation_flags(CREATE_NO_WINDOW)
            .output();
        let _ = std::fs::remove_file(token_file_path());
    }
    Ok(())
}

// ============================================================================
// Windows Service Daemon Implementation (`etier.exe --service`)
// ============================================================================

#[cfg(target_os = "windows")]
pub fn run_windows_service() {
    use windows_service::define_windows_service;
    use windows_service::service_dispatcher;

    define_windows_service!(ffi_service_main, etier_service_main);
    let _ = service_dispatcher::start(SERVICE_NAME, ffi_service_main);
}

#[cfg(not(target_os = "windows"))]
pub fn run_windows_service() {}

#[cfg(target_os = "windows")]
fn etier_service_main(_arguments: Vec<std::ffi::OsString>) {
    use std::time::Duration;
    use tokio::sync::Notify;
    use windows_service::service::{
        ServiceControl, ServiceControlAccept, ServiceExitCode, ServiceState, ServiceStatus,
        ServiceType,
    };
    use windows_service::service_control_handler::{self, ServiceControlHandlerResult};

    let shutdown = Arc::new(Notify::new());
    let shutdown_for_handler = Arc::clone(&shutdown);

    let status_handle = match service_control_handler::register(SERVICE_NAME, move |evt| match evt {
        ServiceControl::Stop | ServiceControl::Shutdown => {
            shutdown_for_handler.notify_waiters();
            ServiceControlHandlerResult::NoError
        }
        ServiceControl::Interrogate => ServiceControlHandlerResult::NoError,
        _ => ServiceControlHandlerResult::NotImplemented,
    }) {
        Ok(h) => h,
        Err(_) => return,
    };

    let _ = status_handle.set_service_status(ServiceStatus {
        service_type: ServiceType::OWN_PROCESS,
        current_state: ServiceState::Running,
        controls_accepted: ServiceControlAccept::STOP | ServiceControlAccept::SHUTDOWN,
        exit_code: ServiceExitCode::Win32(0),
        checkpoint: 0,
        wait_hint: Duration::default(),
        process_id: None,
    });

    if let Ok(rt) = tokio::runtime::Runtime::new() {
        rt.block_on(run_ipc_server(Arc::clone(&shutdown)));
    }

    let _ = status_handle.set_service_status(ServiceStatus {
        service_type: ServiceType::OWN_PROCESS,
        current_state: ServiceState::Stopped,
        controls_accepted: ServiceControlAccept::empty(),
        exit_code: ServiceExitCode::Win32(0),
        checkpoint: 0,
        wait_hint: Duration::default(),
        process_id: None,
    });
}

#[cfg(target_os = "windows")]
struct DaemonState {
    child: tokio::sync::Mutex<Option<tokio::process::Child>>,
    running: Arc<Mutex<bool>>,
    last_error: Arc<Mutex<String>>,
    logs: Arc<Mutex<VecDeque<ServiceLogItem>>>,
    next_id: Arc<Mutex<u64>>,
}

#[cfg(target_os = "windows")]
impl DaemonState {
    fn new() -> Self {
        Self {
            child: tokio::sync::Mutex::new(None),
            running: Arc::new(Mutex::new(false)),
            last_error: Arc::new(Mutex::new(String::new())),
            logs: Arc::new(Mutex::new(VecDeque::with_capacity(500))),
            next_id: Arc::new(Mutex::new(1)),
        }
    }

    fn push_log(
        logs: &Arc<Mutex<VecDeque<ServiceLogItem>>>,
        next_id: &Arc<Mutex<u64>>,
        level: &str,
        msg: String,
    ) {
        let id = {
            let mut n = next_id.lock().unwrap();
            let cur = *n;
            *n += 1;
            cur
        };
        let item = ServiceLogItem {
            id,
            entry: LogEntry {
                time: Local::now().format("%H:%M:%S").to_string(),
                level: level.to_string(),
                message: msg,
            },
        };
        let mut q = logs.lock().unwrap();
        if q.len() >= 500 {
            q.pop_front();
        }
        q.push_back(item);
    }

    async fn stop_child(&self) {
        if let Some(mut c) = self.child.lock().await.take() {
            let _ = c.kill().await;
            let _ = c.wait().await;
            Self::push_log(
                &self.logs,
                &self.next_id,
                "INFO",
                "后台服务已停止 easytier-core".to_string(),
            );
        }
        *self.running.lock().unwrap() = false;
    }

    async fn start_child(
        &self,
        core_exe: &str,
        config_path: &str,
        rpc_portal: &str,
    ) -> Result<(), String> {
        let exe_path = PathBuf::from(core_exe);
        let cfg_path = PathBuf::from(config_path);

        // Security validation: only execute genuine easytier-core.exe + .toml config
        let fname = exe_path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if fname != "easytier-core.exe" || !exe_path.is_file() {
            return Err("核心路径校验失败：仅允许运行 easytier-core.exe".to_string());
        }
        let ext = cfg_path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if ext != "toml" || !cfg_path.is_file() {
            return Err("配置文件校验失败：仅允许加载 .toml 配置".to_string());
        }

        self.stop_child().await;
        self.last_error.lock().unwrap().clear();

        let core_dir = exe_path.parent().unwrap_or_else(|| Path::new("."));
        let mut cmd = tokio::process::Command::new(&exe_path);
        cmd.current_dir(core_dir)
            .arg("-c")
            .arg(&cfg_path)
            .arg("--rpc-portal")
            .arg(rpc_portal)
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .creation_flags(CREATE_NO_WINDOW);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("后台服务启动核心失败: {}", e))?;

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        *self.child.lock().await = Some(child);
        *self.running.lock().unwrap() = true;

        Self::push_log(
            &self.logs,
            &self.next_id,
            "INFO",
            format!("EtierService 已以系统权限启动核心 (RPC: {})", rpc_portal),
        );

        if let Some(out) = stdout {
            let logs_ref = Arc::clone(&self.logs);
            let id_ref = Arc::clone(&self.next_id);
            tokio::spawn(async move {
                let mut lines = BufReader::new(out).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    let level = if line.contains("ERROR") {
                        "ERROR"
                    } else if line.contains("WARN") {
                        "WARN"
                    } else {
                        "INFO"
                    };
                    Self::push_log(&logs_ref, &id_ref, level, line);
                }
            });
        }

        if let Some(err_s) = stderr {
            let logs_ref = Arc::clone(&self.logs);
            let id_ref = Arc::clone(&self.next_id);
            let err_ref = Arc::clone(&self.last_error);
            tokio::spawn(async move {
                let mut lines = BufReader::new(err_s).lines();
                while let Ok(Some(line)) = lines.next_line().await {
                    if line.to_ascii_lowercase().contains("error") {
                        *err_ref.lock().unwrap() = line.clone();
                    }
                    Self::push_log(&logs_ref, &id_ref, "WARN", line);
                }
            });
        }

        Ok(())
    }
}

#[cfg(target_os = "windows")]
async fn run_ipc_server(shutdown: Arc<tokio::sync::Notify>) {
    let token = match read_or_create_token() {
        Ok(t) => t,
        Err(_) => return,
    };
    let listener = match tokio::net::TcpListener::bind(SERVICE_ADDR).await {
        Ok(l) => l,
        Err(_) => return,
    };
    let state = Arc::new(DaemonState::new());

    loop {
        tokio::select! {
            _ = shutdown.notified() => {
                state.stop_child().await;
                break;
            }
            accepted = listener.accept() => {
                let Ok((stream, _)) = accepted else { continue };
                let st = Arc::clone(&state);
                let tok = token.clone();
                tokio::spawn(async move {
                    let (reader, mut writer) = stream.into_split();
                    let mut line = String::new();
                    let mut br = BufReader::new(reader);
                    if br.read_line(&mut line).await.is_err() {
                        return;
                    }
                    let resp = match serde_json::from_str::<ServiceRequest>(line.trim()) {
                        Ok(req) if req.token == tok => {
                            // Refresh child exit status
                            {
                                let mut guard = st.child.lock().await;
                                if let Some(ch) = guard.as_mut() {
                                    if let Ok(Some(_)) = ch.try_wait() {
                                        *guard = None;
                                        *st.running.lock().unwrap() = false;
                                    }
                                }
                            }
                            match req.cmd.as_str() {
                                "ping" => ServiceResponse {
                                    ok: true,
                                    error: String::new(),
                                    running: *st.running.lock().unwrap(),
                                    last_error: st.last_error.lock().unwrap().clone(),
                                    logs: vec![],
                                },
                                "start" => match st
                                    .start_child(&req.core_exe, &req.config_path, &req.rpc_portal)
                                    .await
                                {
                                    Ok(()) => ServiceResponse {
                                        ok: true,
                                        error: String::new(),
                                        running: true,
                                        last_error: String::new(),
                                        logs: vec![],
                                    },
                                    Err(e) => ServiceResponse {
                                        ok: false,
                                        error: e,
                                        running: false,
                                        last_error: String::new(),
                                        logs: vec![],
                                    },
                                },
                                "stop" => {
                                    st.stop_child().await;
                                    ServiceResponse {
                                        ok: true,
                                        error: String::new(),
                                        running: false,
                                        last_error: String::new(),
                                        logs: vec![],
                                    }
                                }
                                "logs" => {
                                    let items: Vec<ServiceLogItem> = st
                                        .logs
                                        .lock()
                                        .unwrap()
                                        .iter()
                                        .filter(|i| i.id > req.since_id)
                                        .cloned()
                                        .collect();
                                    ServiceResponse {
                                        ok: true,
                                        error: String::new(),
                                        running: *st.running.lock().unwrap(),
                                        last_error: st.last_error.lock().unwrap().clone(),
                                        logs: items,
                                    }
                                }
                                _ => ServiceResponse {
                                    ok: false,
                                    error: "unknown command".to_string(),
                                    running: false,
                                    last_error: String::new(),
                                    logs: vec![],
                                },
                            }
                        }
                        _ => ServiceResponse {
                            ok: false,
                            error: "unauthorized".to_string(),
                            running: false,
                            last_error: String::new(),
                            logs: vec![],
                        },
                    };
                    if let Ok(mut s) = serde_json::to_string(&resp) {
                        s.push('\n');
                        let _ = writer.write_all(s.as_bytes()).await;
                    }
                });
            }
        }
    }
}

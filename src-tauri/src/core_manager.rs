use crate::models::{CoreDownloadProgress, CoreOverview, InstalledCore, RemoteRelease};
use futures_util::StreamExt;
use regex::Regex;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

pub fn target_arch() -> &'static str {
    #[cfg(target_arch = "aarch64")]
    {
        "arm64"
    }
    #[cfg(target_arch = "x86")]
    {
        "i686"
    }
    #[cfg(not(any(target_arch = "aarch64", target_arch = "x86")))]
    {
        "x86_64"
    }
}

/// Resolves the app data root directory (portable mode if `portable.flag` or sibling `core/` exists).
pub fn resolve_data_root() -> (PathBuf, bool) {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if dir.join("portable.flag").exists() || dir.join("core").is_dir() {
                return (dir.to_path_buf(), true);
            }
        }
    }
    let base = dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Etier");
    let _ = fs::create_dir_all(&base);
    (base, false)
}

/// Resolves the independent EasyTier core root directory (NEVER bundled inside the GUI binary).
pub fn resolve_core_root(custom_dir: &str) -> (PathBuf, bool) {
    if !custom_dir.trim().is_empty() {
        let p = PathBuf::from(custom_dir.trim());
        let _ = fs::create_dir_all(&p);
        return (p, false);
    }
    let (data_root, portable) = resolve_data_root();
    let core_dir = data_root.join("core");
    let _ = fs::create_dir_all(&core_dir);
    (core_dir, portable)
}

pub fn probe_binary_version(core_exe: &Path) -> String {
    if !core_exe.exists() {
        return String::new();
    }
    let mut cmd = std::process::Command::new(core_exe);
    cmd.arg("--version");
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    if let Ok(out) = cmd.output() {
        let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if !text.is_empty() {
            return text;
        }
    }
    String::new()
}

/// If this build was installed via the bundled-core installer, copies any pre-packaged
/// `bundled-core/<version>/*` files next to `etier.exe` into the independent writable `core/`
/// directory on first run, so the app works immediately out of the box while still allowing
/// independent core hot-updates, version switching, and rollbacks.
pub fn seed_bundled_cores_if_needed(custom_dir: &str) {
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let Some(exe_dir) = exe.parent() else {
        return;
    };

    let candidates = [
        exe_dir.join("bundled-core"),
        exe_dir.join("resources").join("bundled-core"),
    ];
    let Some(bundled_root) = candidates.into_iter().find(|p| p.is_dir()) else {
        return;
    };

    let (core_root, _) = resolve_core_root(custom_dir);
    let Ok(entries) = fs::read_dir(&bundled_root) else {
        return;
    };

    for entry in entries.flatten() {
        let src_ver_dir = entry.path();
        if !src_ver_dir.is_dir() {
            continue;
        }
        if find_file_in_dir(&src_ver_dir, "easytier-core.exe").is_none() {
            continue;
        }
        let ver_name = entry.file_name();
        let dst_ver_dir = core_root.join(&ver_name);
        if find_file_in_dir(&dst_ver_dir, "easytier-core.exe").is_some() {
            continue;
        }
        let _ = fs::create_dir_all(&dst_ver_dir);
        copy_dir_recursive(&src_ver_dir, &dst_ver_dir);
    }
}

fn copy_dir_recursive(src: &Path, dst: &Path) {
    let Ok(entries) = fs::read_dir(src) else {
        return;
    };
    for entry in entries.flatten() {
        let from = entry.path();
        let to = dst.join(entry.file_name());
        if from.is_dir() {
            let _ = fs::create_dir_all(&to);
            copy_dir_recursive(&from, &to);
        } else if from.is_file() {
            let _ = fs::copy(&from, &to);
        }
    }
}

pub fn scan_installed_cores(custom_dir: &str, active_version: &str) -> CoreOverview {
    seed_bundled_cores_if_needed(custom_dir);
    let (core_root, portable) = resolve_core_root(custom_dir);
    let mut installed = Vec::new();

    if let Ok(entries) = fs::read_dir(&core_root) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let version_name = entry.file_name().to_string_lossy().to_string();
            let core_exe = find_file_in_dir(&path, "easytier-core.exe");
            if let Some(core_exe_path) = core_exe {
                let cli_exe_path = find_file_in_dir(&path, "easytier-cli.exe")
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_default();
                let has_wintun = find_file_in_dir(&path, "wintun.dll").is_some();
                let detected_version = probe_binary_version(&core_exe_path);
                installed.push(InstalledCore {
                    version: version_name.clone(),
                    path: path.to_string_lossy().to_string(),
                    core_exe: core_exe_path.to_string_lossy().to_string(),
                    cli_exe: cli_exe_path,
                    has_wintun,
                    detected_version,
                    is_active: version_name == active_version,
                });
            }
        }
    }

    // Sort descending by version string (newer first)
    installed.sort_by(|a, b| compare_semver_desc(&a.version, &b.version));

    // Auto-select first available if active_version is empty or missing
    let effective_active = if installed.iter().any(|c| c.version == active_version) {
        active_version.to_string()
    } else if let Some(first) = installed.first_mut() {
        first.is_active = true;
        first.version.clone()
    } else {
        String::new()
    };

    CoreOverview {
        core_root_dir: core_root.to_string_lossy().to_string(),
        portable_mode: portable,
        active_version: effective_active,
        installed,
        arch: target_arch().to_string(),
    }
}

fn find_file_in_dir(dir: &Path, filename: &str) -> Option<PathBuf> {
    let direct = dir.join(filename);
    if direct.is_file() {
        return Some(direct);
    }
    if let Ok(entries) = fs::read_dir(dir) {
        for e in entries.flatten() {
            let p = e.path();
            if p.is_dir() {
                let nested = p.join(filename);
                if nested.is_file() {
                    return Some(nested);
                }
            }
        }
    }
    None
}

fn compare_semver_desc(a: &str, b: &str) -> std::cmp::Ordering {
    let parse = |s: &str| -> Vec<u32> {
        s.trim_start_matches('v')
            .split(|c: char| !c.is_ascii_digit())
            .filter_map(|p| p.parse::<u32>().ok())
            .collect()
    };
    parse(b).cmp(&parse(a)).then_with(|| b.cmp(a))
}

fn apply_mirror(url: &str, mirror: &str) -> String {
    let m = mirror.trim();
    if m.is_empty() {
        return url.to_string();
    }
    if m.ends_with('/') {
        format!("{}{}", m, url)
    } else {
        format!("{}/{}", m, url)
    }
}

/// Fetches recent EasyTier official releases.
/// Uses GitHub API first, and falls back to rate-limit-free GitHub Releases HTML tags if rate-limited!
pub async fn fetch_remote_releases(
    mirror: &str,
    include_prerelease: bool,
) -> Result<Vec<RemoteRelease>, String> {
    let arch = target_arch();
    let expected_prefix = format!("easytier-windows-{}-", arch);

    let client = reqwest::Client::builder()
        .user_agent("Etier-GUI/1.0")
        .timeout(std::time::Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;

    // 1. Try GitHub REST API
    if let Ok(resp) = client
        .get("https://api.github.com/repos/EasyTier/EasyTier/releases?per_page=12")
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<serde_json::Value>().await {
                if let Some(arr) = json.as_array() {
                    let mut releases = Vec::new();
                    for item in arr {
                        let prerelease = item
                            .get("prerelease")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false);
                        if prerelease && !include_prerelease {
                            continue;
                        }
                        let tag = item
                            .get("tag_name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        if tag.is_empty() {
                            continue;
                        }
                        let name = item
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or(&tag)
                            .to_string();
                        let published_at = item
                            .get("published_at")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .chars()
                            .take(10)
                            .collect::<String>();

                        let mut found_asset: Option<(String, String)> = None;
                        if let Some(assets) = item.get("assets").and_then(|v| v.as_array()) {
                            for a in assets {
                                let aname = a.get("name").and_then(|v| v.as_str()).unwrap_or("");
                                let dl = a
                                    .get("browser_download_url")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or("");
                                if aname.starts_with(&expected_prefix) && aname.ends_with(".zip") {
                                    found_asset = Some((aname.to_string(), dl.to_string()));
                                    break;
                                }
                            }
                        }
                        if let Some((asset_name, dl)) = found_asset {
                            releases.push(RemoteRelease {
                                tag,
                                name,
                                prerelease,
                                asset_name,
                                download_url: apply_mirror(&dl, mirror),
                                published_at,
                            });
                        }
                    }
                    if !releases.is_empty() {
                        return Ok(releases);
                    }
                }
            }
        }
    }

    // 2. Fallback: scrape GitHub Releases HTML (zero API rate limit!)
    let html_url = apply_mirror("https://github.com/EasyTier/EasyTier/releases", mirror);
    let html = client
        .get(&html_url)
        .send()
        .await
        .map_err(|e| format!("无法访问 EasyTier Releases: {}", e))?
        .text()
        .await
        .map_err(|e| e.to_string())?;

    let tag_re = Regex::new(r#"/EasyTier/EasyTier/releases/tag/(v[0-9]+\.[0-9]+\.[0-9]+[^"<\s]*)"#)
        .map_err(|e| e.to_string())?;

    let mut seen = std::collections::HashSet::new();
    let mut releases = Vec::new();

    for cap in tag_re.captures_iter(&html) {
        let tag = cap[1].to_string();
        if !seen.insert(tag.clone()) {
            continue;
        }
        let is_pre = tag.contains('-');
        if is_pre && !include_prerelease {
            continue;
        }
        let asset_name = format!("easytier-windows-{}-{}.zip", arch, tag);
        let raw_dl = format!(
            "https://github.com/EasyTier/EasyTier/releases/download/{}/{}",
            tag, asset_name
        );
        releases.push(RemoteRelease {
            name: format!("EasyTier {}", tag),
            prerelease: is_pre,
            asset_name,
            download_url: apply_mirror(&raw_dl, mirror),
            published_at: String::new(),
            tag,
        });
        if releases.len() >= 10 {
            break;
        }
    }

    if releases.is_empty() {
        return Err("未获取到 EasyTier 核心发布列表，请检查网络或配置下载镜像源".to_string());
    }
    Ok(releases)
}

/// Downloads and extracts an official EasyTier Windows core zip into `<core_root>/<tag>/`.
pub async fn download_and_install_core(
    app: &AppHandle,
    custom_dir: &str,
    tag: &str,
    download_url: &str,
) -> Result<InstalledCore, String> {
    let (core_root, _) = resolve_core_root(custom_dir);
    let safe_tag: String = tag
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
        .collect();
    if safe_tag.is_empty() {
        return Err("无效的版本号".to_string());
    }

    let emit_prog = |stage: &str, progress: u8, message: &str| {
        let _ = app.emit(
            "core-download-progress",
            CoreDownloadProgress {
                tag: safe_tag.clone(),
                stage: stage.to_string(),
                progress,
                message: message.to_string(),
            },
        );
    };

    emit_prog("downloading", 5, &format!("正在连接下载 {} ...", safe_tag));

    let client = reqwest::Client::builder()
        .user_agent("Etier-GUI/1.0")
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client
        .get(download_url)
        .send()
        .await
        .map_err(|e| format!("下载失败: {}", e))?;

    if !resp.status().is_success() {
        let msg = format!("下载服务器返回错误状态: {}", resp.status());
        emit_prog("error", 0, &msg);
        return Err(msg);
    }

    let total = resp.content_length().unwrap_or(0);
    let tmp_zip = core_root.join(format!(".download-{}.zip.tmp", safe_tag));
    let mut file = fs::File::create(&tmp_zip).map_err(|e| e.to_string())?;
    let mut downloaded: u64 = 0;
    let mut stream = resp.bytes_stream();
    let mut last_pct: u8 = 5;

    while let Some(chunk) = stream.next().await {
        let data = chunk.map_err(|e| format!("下载中断: {}", e))?;
        file.write_all(&data).map_err(|e| e.to_string())?;
        downloaded += data.len() as u64;
        if total > 0 {
            let pct = (5 + (downloaded * 65 / total)) as u8;
            if pct > last_pct {
                last_pct = pct;
                emit_prog(
                    "downloading",
                    pct.min(70),
                    &format!(
                        "正在下载 {} ({:.1} / {:.1} MB)...",
                        safe_tag,
                        downloaded as f64 / 1_048_576.0,
                        total as f64 / 1_048_576.0
                    ),
                );
            }
        }
    }
    drop(file);

    emit_prog("extracting", 75, "正在解压核心二进制文件...");
    let target_dir = core_root.join(&safe_tag);
    let staging_dir = core_root.join(format!(".staging-{}", safe_tag));
    if staging_dir.exists() {
        let _ = fs::remove_dir_all(&staging_dir);
    }
    fs::create_dir_all(&staging_dir).map_err(|e| e.to_string())?;

    extract_core_zip(&tmp_zip, &staging_dir)?;
    let _ = fs::remove_file(&tmp_zip);

    emit_prog("verifying", 90, "正在校验 easytier-core.exe 完整性...");
    let staged_core = find_file_in_dir(&staging_dir, "easytier-core.exe")
        .ok_or_else(|| "压缩包内未找到 easytier-core.exe".to_string())?;
    let detected = probe_binary_version(&staged_core);

    if target_dir.exists() {
        let _ = fs::remove_dir_all(&target_dir);
    }
    fs::rename(&staging_dir, &target_dir).map_err(|e| format!("替换核心目录失败: {}", e))?;

    let final_core = find_file_in_dir(&target_dir, "easytier-core.exe")
        .ok_or_else(|| "安装后未找到 easytier-core.exe".to_string())?;
    let final_cli = find_file_in_dir(&target_dir, "easytier-cli.exe")
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    let has_wintun = find_file_in_dir(&target_dir, "wintun.dll").is_some();

    emit_prog("done", 100, &format!("EasyTier 核心 {} 已就绪！", safe_tag));

    Ok(InstalledCore {
        version: safe_tag,
        path: target_dir.to_string_lossy().to_string(),
        core_exe: final_core.to_string_lossy().to_string(),
        cli_exe: final_cli,
        has_wintun,
        detected_version: detected,
        is_active: true,
    })
}

/// Imports a local EasyTier `.zip` archive or standalone `easytier-core.exe` into the independent core directory.
pub fn import_local_core(custom_dir: &str, file_path: &str) -> Result<InstalledCore, String> {
    let src = PathBuf::from(file_path);
    if !src.is_file() {
        return Err("所选文件不存在".to_string());
    }
    let (core_root, _) = resolve_core_root(custom_dir);
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    let staging = core_root.join(format!(".import-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&staging).map_err(|e| e.to_string())?;

    if ext == "zip" {
        extract_core_zip(&src, &staging)?;
    } else if ext == "exe" {
        fs::copy(&src, staging.join("easytier-core.exe")).map_err(|e| e.to_string())?;
        // Copy sibling easytier-cli.exe / wintun.dll / Packet.dll if present alongside the exe
        if let Some(parent) = src.parent() {
            for sibling in ["easytier-cli.exe", "wintun.dll", "Packet.dll"] {
                let sp = parent.join(sibling);
                if sp.is_file() {
                    let _ = fs::copy(&sp, staging.join(sibling));
                }
            }
        }
    } else {
        let _ = fs::remove_dir_all(&staging);
        return Err("仅支持导入 .zip 官方核心压缩包或 easytier-core.exe".to_string());
    }

    let core_exe = match find_file_in_dir(&staging, "easytier-core.exe") {
        Some(p) => p,
        None => {
            let _ = fs::remove_dir_all(&staging);
            return Err("导入文件中未包含 easytier-core.exe".to_string());
        }
    };

    let detected = probe_binary_version(&core_exe);
    let ver_re = Regex::new(r"([0-9]+\.[0-9]+\.[0-9]+[^\s]*)").unwrap();
    let tag = ver_re
        .captures(&detected)
        .map(|c| format!("v{}", &c[1]))
        .unwrap_or_else(|| {
            format!(
                "local-{}",
                chrono::Local::now().format("%Y%m%d-%H%M%S")
            )
        });

    let target_dir = core_root.join(&tag);
    if target_dir.exists() {
        let _ = fs::remove_dir_all(&target_dir);
    }
    fs::rename(&staging, &target_dir).map_err(|e| e.to_string())?;

    let final_core = find_file_in_dir(&target_dir, "easytier-core.exe").unwrap();
    let final_cli = find_file_in_dir(&target_dir, "easytier-cli.exe")
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    let has_wintun = find_file_in_dir(&target_dir, "wintun.dll").is_some();

    Ok(InstalledCore {
        version: tag,
        path: target_dir.to_string_lossy().to_string(),
        core_exe: final_core.to_string_lossy().to_string(),
        cli_exe: final_cli,
        has_wintun,
        detected_version: detected,
        is_active: true,
    })
}

pub fn delete_installed_core(custom_dir: &str, version: &str) -> Result<(), String> {
    let (core_root, _) = resolve_core_root(custom_dir);
    let target = core_root.join(version);
    if !target.starts_with(&core_root) || !target.exists() {
        return Err("核心版本目录不存在".to_string());
    }
    fs::remove_dir_all(&target).map_err(|e| format!("删除核心目录失败: {}", e))
}

fn extract_core_zip(zip_path: &Path, dest_dir: &Path) -> Result<(), String> {
    let f = fs::File::open(zip_path).map_err(|e| format!("无法打开压缩包: {}", e))?;
    let mut archive = zip::ZipArchive::new(f).map_err(|e| format!("无效的 ZIP 压缩包: {}", e))?;

    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        if entry.is_dir() {
            continue;
        }
        let fname = match Path::new(entry.name()).file_name().and_then(|s| s.to_str()) {
            Some(s) => s.to_string(),
            None => continue,
        };
        // Flatten core binaries cleanly into dest_dir so dll loading works effortlessly
        let lower = fname.to_ascii_lowercase();
        if lower.ends_with(".exe") || lower.ends_with(".dll") {
            let out_path = dest_dir.join(&fname);
            let mut out = fs::File::create(&out_path).map_err(|e| e.to_string())?;
            std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

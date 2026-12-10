use tauri::WebviewWindow;

/// Applies authentic Windows 11 DWM Mica / Mica Alt (Tabbed) / Acrylic / Solid backdrop
/// plus native Win11 rounded window corners, matching NekoDrop's fluent glass aesthetics.
pub fn apply_window_backdrop(window: &WebviewWindow, material: &str, dark: bool) {
    #[cfg(target_os = "windows")]
    {
        use window_vibrancy::{
            apply_acrylic, apply_mica, apply_tabbed, clear_acrylic, clear_mica, clear_tabbed,
        };
        use windows_sys::Win32::Graphics::Dwm::{
            DwmSetWindowAttribute, DWMWA_USE_IMMERSIVE_DARK_MODE, DWMWA_WINDOW_CORNER_PREFERENCE,
            DWMWCP_ROUND,
        };

        // Clear any existing vibrancy material first to prevent DWM artifacts on live switch
        let _ = clear_mica(window);
        let _ = clear_tabbed(window);
        let _ = clear_acrylic(window);

        if let Ok(hwnd) = window.hwnd() {
            let hwnd_raw = hwnd.0;
            unsafe {
                // Native Win11 rounded corners
                let corner_pref: u32 = DWMWCP_ROUND as u32;
                let _ = DwmSetWindowAttribute(
                    hwnd_raw,
                    DWMWA_WINDOW_CORNER_PREFERENCE as u32,
                    &corner_pref as *const u32 as *const _,
                    std::mem::size_of::<u32>() as u32,
                );
                // Native dark/light titlebar & DWM tint hint
                let dark_val: i32 = if dark { 1 } else { 0 };
                let _ = DwmSetWindowAttribute(
                    hwnd_raw,
                    DWMWA_USE_IMMERSIVE_DARK_MODE as u32,
                    &dark_val as *const i32 as *const _,
                    std::mem::size_of::<i32>() as u32,
                );
            }
        }

        match material {
            "mica" => {
                if apply_mica(window, Some(dark)).is_err() {
                    // Fallback to acrylic on older Windows 10/11 builds
                    let tint = if dark {
                        (24, 26, 30, 185)
                    } else {
                        (248, 249, 252, 180)
                    };
                    let _ = apply_acrylic(window, Some(tint));
                }
            }
            "tabbed" => {
                if apply_tabbed(window, Some(dark)).is_err() {
                    let _ = apply_mica(window, Some(dark));
                }
            }
            "acrylic" => {
                let tint = if dark {
                    (24, 26, 32, 165)
                } else {
                    (250, 250, 252, 155)
                };
                let _ = apply_acrylic(window, Some(tint));
            }
            _ => {
                // "solid" — keep cleared so CSS solid background renders cleanly
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, material, dark);
    }
}

/// Checks if the current Windows process is running with Administrator privileges
/// (required by EasyTier to create WinTun adapters unless no_tun is enabled).
pub fn is_process_elevated() -> bool {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
        use windows_sys::Win32::Security::{
            GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
        };
        use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

        unsafe {
            let mut token: HANDLE = std::ptr::null_mut();
            if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
                return false;
            }
            let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
            let mut ret_len: u32 = 0;
            let ok = GetTokenInformation(
                token,
                TokenElevation,
                &mut elevation as *mut _ as *mut _,
                std::mem::size_of::<TOKEN_ELEVATION>() as u32,
                &mut ret_len,
            );
            let _ = CloseHandle(token);
            ok != 0 && elevation.TokenIsElevated != 0
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        true
    }
}

/// Relaunches the current executable with UAC elevation (`runas`).
pub fn relaunch_as_admin() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let verb: Vec<u16> = OsStr::new("runas").encode_wide().chain(Some(0)).collect();
        let file: Vec<u16> = exe.as_os_str().encode_wide().chain(Some(0)).collect();
        let res = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                verb.as_ptr(),
                file.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            )
        };
        if (res as isize) <= 32 {
            return Err("无法启动管理员提权请求（可能被用户取消）".to_string());
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(())
    }
}

/// Configures Windows HKCU Run registry key for launch-at-login.
pub fn set_windows_autostart(enabled: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::process::Command;
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
        let name = "Etier";
        if enabled {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            let val = format!("\"{}\" --minimized", exe.display());
            let status = Command::new("reg")
                .args(["add", key, "/v", name, "/t", "REG_SZ", "/d", &val, "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .status()
                .map_err(|e| e.to_string())?;
            if !status.success() {
                return Err("写入开机自启注册表失败".to_string());
            }
        } else {
            let _ = Command::new("reg")
                .args(["delete", key, "/v", name, "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .status();
        }
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = enabled;
        Ok(())
    }
}

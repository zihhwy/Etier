use tauri::WebviewWindow;

/// Returns the Windows OS build number (e.g. 19045 for Win10, 20348 for Server 2022, 22631+ for Win11).
pub fn windows_build_number() -> u32 {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::System::Registry::{
            RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ,
        };
        let subkey: Vec<u16> = "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\0"
            .encode_utf16()
            .collect();
        let value_name: Vec<u16> = "CurrentBuildNumber\0".encode_utf16().collect();
        let mut buf = [0u16; 32];
        let mut buf_bytes = (buf.len() * 2) as u32;
        let status = unsafe {
            RegGetValueW(
                HKEY_LOCAL_MACHINE,
                subkey.as_ptr(),
                value_name.as_ptr(),
                RRF_RT_REG_SZ,
                std::ptr::null_mut(),
                buf.as_mut_ptr() as *mut _,
                &mut buf_bytes,
            )
        };
        if status == 0 {
            let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
            if let Ok(s) = String::from_utf16(&buf[..len]) {
                if let Ok(n) = s.trim().parse::<u32>() {
                    return n;
                }
            }
        }
        0
    }
    #[cfg(not(target_os = "windows"))]
    {
        0
    }
}

/// True on Windows 11 (build >= 22000); false on Windows 10 / Windows Server 2019 & 2022.
pub fn is_windows_11() -> bool {
    windows_build_number() >= 22000
}

/// Applies authentic Windows 11 DWM Mica / Mica Alt (Tabbed) / Acrylic / Solid backdrop
/// plus native Win11 rounded window corners. On Windows 10 / Windows Server (build < 22000),
/// disables tao's undecorated shadow frame insets (preventing the 7px double gray border bug)
/// and falls back Mica/Tabbed cleanly to opaque Solid.
///
/// Returns the effective backdrop actually applied ("mica" | "tabbed" | "acrylic" | "solid").
pub fn apply_window_backdrop(window: &WebviewWindow, material: &str, dark: bool) -> String {
    #[cfg(target_os = "windows")]
    {
        use window_vibrancy::{
            apply_acrylic, apply_mica, apply_tabbed, clear_acrylic, clear_blur, clear_mica,
            clear_tabbed,
        };
        use windows_sys::Win32::Graphics::Dwm::{
            DwmSetWindowAttribute, DWMWA_USE_IMMERSIVE_DARK_MODE, DWMWA_WINDOW_CORNER_PREFERENCE,
            DWMWCP_ROUND,
        };

        let win11 = is_windows_11();

        // Clear any existing vibrancy material first to prevent DWM artifacts on live switch
        let _ = clear_mica(window);
        let _ = clear_tabbed(window);
        let _ = clear_acrylic(window);
        let _ = clear_blur(window);

        if !win11 {
            // On Win10 & Windows Server 2022 (build < 22000), tao's undecorated shadow shrinks
            // WM_NCCALCSIZE client_rect by 7px insets, producing a visible gray double-border.
            // Disabling undecorated shadow restores edge-to-edge 0px insets cleanly.
            let _ = window.set_shadow(false);
        }

        if let Ok(hwnd) = window.hwnd() {
            let hwnd_raw = hwnd.0;
            unsafe {
                if win11 {
                    // Native Win11 rounded corners
                    let corner_pref: u32 = DWMWCP_ROUND as u32;
                    let _ = DwmSetWindowAttribute(
                        hwnd_raw,
                        DWMWA_WINDOW_CORNER_PREFERENCE as u32,
                        &corner_pref as *const u32 as *const _,
                        std::mem::size_of::<u32>() as u32,
                    );
                }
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
                if win11 && apply_mica(window, Some(dark)).is_ok() {
                    "mica".to_string()
                } else {
                    "solid".to_string()
                }
            }
            "tabbed" => {
                if win11 && apply_tabbed(window, Some(dark)).is_ok() {
                    "tabbed".to_string()
                } else if win11 && apply_mica(window, Some(dark)).is_ok() {
                    "mica".to_string()
                } else {
                    "solid".to_string()
                }
            }
            "acrylic" => {
                let tint = if dark {
                    (24, 26, 32, 165)
                } else {
                    (250, 250, 252, 155)
                };
                if apply_acrylic(window, Some(tint)).is_ok() {
                    "acrylic".to_string()
                } else {
                    "solid".to_string()
                }
            }
            _ => {
                // "solid" — keep cleared so opaque CSS solid background renders cleanly
                "solid".to_string()
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, material, dark);
        "solid".to_string()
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

/// Docks a window to the primary monitor's bottom-right work area with pixel-identical
/// visible margins on both the right screen edge and the top of the Windows taskbar,
/// compensating for Win11 DWM extended frame / invisible shadow borders.
pub fn dock_window_bottom_right(window: &WebviewWindow) {
    let scale = window.scale_factor().unwrap_or(1.0).max(0.5);
    let margin_phys = (20.0 * scale).round() as i32;

    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Foundation::RECT;
        use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetWindowRect, SystemParametersInfoW, SPI_GETWORKAREA,
        };

        let work_area: Option<RECT> = unsafe {
            let mut rc = RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            };
            if SystemParametersInfoW(SPI_GETWORKAREA, 0, &mut rc as *mut RECT as *mut _, 0) != 0 {
                Some(rc)
            } else {
                None
            }
        };

        let Some(wa) = work_area else {
            return;
        };

        if let Ok(hwnd) = window.hwnd() {
            let hwnd_raw = hwnd.0;
            let mut wr = RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            };
            let mut dr = RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            };
            let got_wr = unsafe { GetWindowRect(hwnd_raw, &mut wr) != 0 };
            let got_dr = unsafe {
                DwmGetWindowAttribute(
                    hwnd_raw,
                    DWMWA_EXTENDED_FRAME_BOUNDS as u32,
                    &mut dr as *mut RECT as *mut _,
                    std::mem::size_of::<RECT>() as u32,
                ) == 0
            };

            if got_wr && got_dr && (dr.right > dr.left) && (dr.bottom > dr.top) {
                let vis_w = dr.right - dr.left;
                let vis_h = dr.bottom - dr.top;
                let pad_left = dr.left - wr.left;
                let pad_top = dr.top - wr.top;

                let target_vis_x = (wa.right - vis_w - margin_phys).max(wa.left + margin_phys);
                let target_vis_y = (wa.bottom - vis_h - margin_phys).max(wa.top + margin_phys);

                let x = target_vis_x - pad_left;
                let y = target_vis_y - pad_top;
                let _ = window.set_position(tauri::Position::Physical(
                    tauri::PhysicalPosition::new(x, y),
                ));
                return;
            }
        }

        // Fallback before window is realized by DWM
        let (win_w, win_h) = if let Ok(sz) = window.outer_size() {
            (sz.width as i32, sz.height as i32)
        } else {
            ((378.0 * scale) as i32, (672.0 * scale) as i32)
        };
        let x = (wa.right - win_w - margin_phys).max(wa.left + margin_phys);
        let y = (wa.bottom - win_h - margin_phys).max(wa.top + margin_phys);
        let _ = window.set_position(tauri::Position::Physical(tauri::PhysicalPosition::new(
            x, y,
        )));
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (window, margin_phys);
    }
}

/// Applies the main window's aspect ratio / resizability ("fixed" = 9:16 portrait, "free" = resizable)
/// and optional bottom-right docking right above the Windows taskbar (like a native Win11 tray flyout).
pub fn apply_main_window_layout(window: &WebviewWindow, size_mode: &str, lock_position: bool) {
    let scale = window.scale_factor().unwrap_or(1.0).max(0.5);
    let is_fixed = size_mode != "free";
    let margin_phys = (20.0 * scale).round();

    // Obtain primary monitor work area (excludes taskbar) in physical pixels
    #[cfg(target_os = "windows")]
    let work_area: Option<(i32, i32, i32, i32)> = {
        use windows_sys::Win32::Foundation::RECT;
        use windows_sys::Win32::UI::WindowsAndMessaging::{SystemParametersInfoW, SPI_GETWORKAREA};
        unsafe {
            let mut rc = RECT {
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
            };
            if SystemParametersInfoW(SPI_GETWORKAREA, 0, &mut rc as *mut RECT as *mut _, 0) != 0 {
                Some((rc.left, rc.top, rc.right, rc.bottom))
            } else {
                None
            }
        }
    };
    #[cfg(not(target_os = "windows"))]
    let work_area: Option<(i32, i32, i32, i32)> = None;

    if is_fixed {
        // Default portrait 9:16 flyout: 378 x 672 logical px, clamped cleanly into screen work area
        let mut target_h = (672.0 * scale).round();
        if let Some((_, top, _, bottom)) = work_area {
            let work_h = (bottom - top) as f64;
            let max_h = (work_h - margin_phys * 2.0).max(480.0 * scale);
            if target_h > max_h {
                target_h = max_h.floor();
            }
        }
        let target_w = (target_h * 9.0 / 16.0).round();
        let _ = window.set_resizable(true);
        let _ = window.set_size(tauri::Size::Physical(tauri::PhysicalSize::new(
            target_w as u32,
            target_h as u32,
        )));
        let _ = window.set_resizable(false);
    } else {
        let _ = window.set_resizable(true);
    }

    if lock_position {
        dock_window_bottom_right(window);
    }
}

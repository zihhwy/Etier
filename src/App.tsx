import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { MainWindow } from "./components/MainWindow";
import { SettingsWindow } from "./components/SettingsWindow";
import { AppSettings, createEmptyProfile } from "./types/easytier";

const INITIAL_DEFAULT_PROFILE = createEmptyProfile("默认组网");

const FALLBACK_SETTINGS: AppSettings = {
  themeMode: "system",
  backdrop: "mica",
  accent: "cyan",
  hubIcon: "auto",
  windowSizeMode: "fixed",
  windowLockPosition: true,
  autoStart: false,
  autoConnect: false,
  closeToTray: true,
  coreMirror: "",
  coreChannel: "stable",
  customCoreDir: "",
  activeCoreVersion: "",
  activeProfileId: INITIAL_DEFAULT_PROFILE.id,
  profiles: [INITIAL_DEFAULT_PROFILE],
};

function resolveIsDark(mode: AppSettings["themeMode"]): boolean {
  if (mode === "dark") return true;
  if (mode === "light") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

function detectWindowKind(): "main" | "settings" {
  try {
    const label = getCurrentWindow().label;
    if (label === "settings") return "settings";
  } catch {
    // fallback for browser preview
  }
  const params = new URLSearchParams(window.location.search);
  return params.get("window") === "settings" ? "settings" : "main";
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: string | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(err: unknown) {
    return { error: String(err) };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="h-full w-full p-5 flex flex-col items-center justify-center text-center gap-2">
          <div className="text-sm font-semibold">页面渲染异常</div>
          <div className="text-xs opacity-75 break-all">{this.state.error}</div>
          <button
            onClick={() => window.location.reload()}
            className="nd-btn-primary mt-2"
          >
            重新加载
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export const App: React.FC = () => {
  const [windowKind] = useState<"main" | "settings">(() => detectWindowKind());
  const [initialTab, setInitialTab] = useState<string>("network");
  const [settings, setSettings] = useState<AppSettings>(FALLBACK_SETTINGS);
  const [isDark, setIsDark] = useState<boolean>(() => resolveIsDark("system"));

  const applyThemeAttributes = (s: AppSettings, dark: boolean, effectiveBackdrop?: string, isWin11?: boolean) => {
    const html = document.documentElement;
    html.classList.toggle("dark", dark);
    html.setAttribute("data-accent", s.accent || "cyan");
    html.setAttribute("data-backdrop", effectiveBackdrop || s.backdrop || "mica");
    if (isWin11 !== undefined) {
      html.setAttribute("data-win-legacy", isWin11 ? "false" : "true");
    }
  };

  useEffect(() => {
    applyThemeAttributes(FALLBACK_SETTINGS, resolveIsDark("system"));

    if (windowKind === "settings") {
      invoke<string>("get_pending_settings_tab")
        .then((t) => {
          if (t) setInitialTab(t);
        })
        .catch(() => {});
    }

    invoke<AppSettings>("get_settings")
      .then((s) => {
        setSettings(s);
        const dark = resolveIsDark(s.themeMode);
        setIsDark(dark);
        applyThemeAttributes(s, dark);
        invoke<{ effectiveBackdrop?: string; isWin11?: boolean }>("apply_backdrop_all", {
          material: s.backdrop,
          dark,
          themeMode: s.themeMode,
          accent: s.accent,
          hubIcon: s.hubIcon,
        })
          .then((res) => {
            if (res) {
              applyThemeAttributes(s, dark, res.effectiveBackdrop, res.isWin11);
            }
          })
          .catch(() => {});
      })
      .catch(() => {});

    const unlisten = listen<AppSettings>("settings-updated", (e) => {
      const next = e.payload;
      setSettings(next);
      const dark = resolveIsDark(next.themeMode);
      setIsDark(dark);
      applyThemeAttributes(next, dark);
    });

    const unlistenAppearance = listen<{
      backdrop?: AppSettings["backdrop"];
      effectiveBackdrop?: string;
      themeMode?: AppSettings["themeMode"];
      accent?: AppSettings["accent"];
      hubIcon?: AppSettings["hubIcon"];
      isWin11?: boolean;
    }>("appearance-preview", (e) => {
      const p = e.payload;
      setSettings((cur) => {
        const next: AppSettings = {
          ...cur,
          backdrop: p.backdrop ?? cur.backdrop,
          themeMode: p.themeMode ?? cur.themeMode,
          accent: p.accent ?? cur.accent,
          hubIcon: p.hubIcon ?? cur.hubIcon,
        };
        const dark = resolveIsDark(next.themeMode);
        setIsDark(dark);
        applyThemeAttributes(next, dark, p.effectiveBackdrop, p.isWin11);
        return next;
      });
    });

    const unlistenLayout = listen<{
      windowSizeMode: AppSettings["windowSizeMode"];
      windowLockPosition: boolean;
    }>("window-layout-updated", (e) => {
      setSettings((cur) => ({
        ...cur,
        windowSizeMode: e.payload.windowSizeMode,
        windowLockPosition: e.payload.windowLockPosition,
      }));
    });

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onMediaChange = () => {
      setSettings((cur) => {
        if (cur.themeMode === "system") {
          const dark = media.matches;
          setIsDark(dark);
          applyThemeAttributes(cur, dark);
          invoke("apply_backdrop_all", { material: cur.backdrop, dark }).catch(() => {});
        }
        return cur;
      });
    };
    media.addEventListener("change", onMediaChange);

    return () => {
      unlisten.then((f) => f());
      unlistenAppearance.then((f) => f());
      unlistenLayout.then((f) => f());
      media.removeEventListener("change", onMediaChange);
    };
  }, [windowKind]);

  const handleSettingsChange = (next: AppSettings) => {
    setSettings(next);
    const dark = resolveIsDark(next.themeMode);
    setIsDark(dark);
    applyThemeAttributes(next, dark);
  };

  return (
    <AppErrorBoundary>
      {windowKind === "settings" ? (
        <SettingsWindow
          settings={settings}
          isDark={isDark}
          initialTab={initialTab}
          onSettingsChange={handleSettingsChange}
        />
      ) : (
        <MainWindow
          settings={settings}
          isDark={isDark}
          onSettingsChange={handleSettingsChange}
        />
      )}
    </AppErrorBoundary>
  );
};

export default App;

import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { MainWindow } from "./components/MainWindow";
import { SettingsWindow } from "./components/SettingsWindow";
import { AppSettings, createEmptyProfile } from "./types/easytier";

const FALLBACK_SETTINGS: AppSettings = {
  themeMode: "system",
  backdrop: "mica",
  accent: "cyan",
  hubIcon: "auto",
  autoStart: false,
  autoConnect: false,
  closeToTray: true,
  coreMirror: "",
  coreChannel: "stable",
  customCoreDir: "",
  activeCoreVersion: "",
  activeProfileId: "default",
  profiles: [{ ...createEmptyProfile("默认组网"), id: "default" }],
};

function resolveIsDark(mode: AppSettings["themeMode"]): boolean {
  if (mode === "dark") return true;
  if (mode === "light") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export const App: React.FC = () => {
  const params = new URLSearchParams(window.location.search);
  const windowKind = params.get("window") || "main";
  const initialTab = params.get("tab") || "network";

  const [settings, setSettings] = useState<AppSettings>(FALLBACK_SETTINGS);
  const [isDark, setIsDark] = useState<boolean>(() => resolveIsDark("system"));
  const [loaded, setLoaded] = useState(false);

  const applyThemeAttributes = (s: AppSettings, dark: boolean) => {
    const html = document.documentElement;
    html.classList.toggle("dark", dark);
    html.setAttribute("data-accent", s.accent || "cyan");
    html.setAttribute("data-backdrop", s.backdrop || "mica");
  };

  useEffect(() => {
    invoke<AppSettings>("get_settings")
      .then((s) => {
        setSettings(s);
        const dark = resolveIsDark(s.themeMode);
        setIsDark(dark);
        applyThemeAttributes(s, dark);
        invoke("apply_backdrop_all", { material: s.backdrop, dark }).catch(() => {});
        setLoaded(true);
      })
      .catch(() => setLoaded(true));

    const unlisten = listen<AppSettings>("settings-updated", (e) => {
      const next = e.payload;
      setSettings(next);
      const dark = resolveIsDark(next.themeMode);
      setIsDark(dark);
      applyThemeAttributes(next, dark);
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
      media.removeEventListener("change", onMediaChange);
    };
  }, []);

  const handleSettingsChange = (next: AppSettings) => {
    setSettings(next);
    const dark = resolveIsDark(next.themeMode);
    setIsDark(dark);
    applyThemeAttributes(next, dark);
  };

  if (!loaded) {
    return <div className="h-full w-full" />;
  }

  return windowKind === "settings" ? (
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
  );
};

export default App;

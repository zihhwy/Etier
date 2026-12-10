# Etier

一款仿照 [nekodrop](https://github.com/zheznanohana/nekodrop) Windows 11 Fluent 雷达美学风格二开的 **EasyTier** 桌面客户端，基于 **Rust + Tauri 2 + React + TypeScript** 构建。

## 核心特色

- **极致轻快**：Rust 后端 + Windows 系统原生 Edge WebView2，无 Chromium 打包负担，单文件主程序仅约 5.7 MB。
- **Windows 11 原生透明材质**：调用 Windows DWM API 实时切换 **Mica 云母 / Mica Alt / Acrylic 亚克力 / 纯色** 及浅色/深色/多款主题强调色。
- **纯净设备主界面**：主窗口专注展示组网设备（**雷达视图 / 列表视图**无缝切换，点击节点弹出详情气泡，一键复制虚拟 IP 与 Ping 测速）。
- **EasyTier 核心完全独立托管与热更新**：GUI 安装包**不内置打包** `easytier-core.exe` / `easytier-cli.exe`：
  - 独立存放于 `%LOCALAPPDATA%\Etier\core\<version>\`（或在 `etier.exe` 同级创建 `core\` 目录 / `portable.flag` 自动启用绿色便携模式）。
  - 支持直接从 `EasyTier/EasyTier` GitHub Releases 拉取更新（支持直连、国内镜像源与自定义代理前缀）、一键热切换（运行中平滑重启核心，无需重装或重启 GUI）、多版本共存回滚与离线导入 `.zip` / `.exe`。
- **完整官方网络配置与高级能力**：涵盖基础设置（虚拟 IPv4 / DHCP / 安全模式 / 临时凭证 / 初始节点）、全部 EasyTier 核心高级选项（子网代理、监听地址、KCP/QUIC 代理、延迟优先、SOCKS5、WireGuard VPN 门户、Magic DNS、加密/压缩算法等）、端口转发、访问控制 ACL 以及 TOML 直接编辑与导入导出。

## 本地开发与构建

```powershell
# 安装前端依赖
npm install

# 开发模式运行
npm run tauri dev

# 构建 Windows Release 可执行程序
.\scripts\build-release.ps1
```

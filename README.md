# Lanflow · 局域网协作项目工作台

**简体中文** | [English](README.en.md)

一款基于 Electron 的通用项目管理工作台（早期名为「制片工作台」）。客户端通过局域网自动发现「数据中心」，实现账号、任务、排期、审批等数据的多人实时协作，不依赖公网与第三方云服务。

## 一个人用，也可以一个团队用

Lanflow 不强制多人协作。它以「数据中心 + 客户端」运行，同一台电脑同时跑两者就是完整的单人工作台；多台电脑连上同一个数据中心，就自动变成团队协作平台。

| 个人使用 | 团队使用 |
| --- | --- |
| 单人本机运行，任务、排期、审批都在本地库里，完全离线可用 | 一台机器作为数据中心，局域网内其他人自动发现并加入 |
| 当作个人项目看板 / 待办清单，不需要注册云账号 | 部门、成员、权限分层管理，多人实时同步 |
| 数据保存在本机 `%APPDATA%\制片工作台\data`，自己完全掌控 | 支持在线人数统计、版本记录与工作空间备份 |
| 之后想协作，无需迁移，直接让别人加入即可 | 内网部署，数据不出局域网 |

## 功能

- **任务与排期**：任务创建、分配、状态跟踪，排期日历视图
- **组织与权限**：部门、成员、基于 JWT 的登录鉴权，超管默认账号 `admin / admin123`（首次启动自动创建）
- **协作细节**：标签、评论、提醒、审批流
- **工作台管理**：工作空间备份、版本记录、客户端心跳与在线人数统计
- **实时同步**：WebSocket 推送 + 在线状态
- **局域网自动发现**：UDP 3723 广播，客户端无需手动填服务器地址
- **多套皮肤**：极简白、极简黑、终末地、明日方舟、原神、崩坏星穹铁道、鸣潮
- **系统托盘常驻**：显示本机数据中心状态与在线人数

## 技术栈

| 层 | 技术 |
| --- | --- |
| 桌面壳 | Electron 28 + electron-packager |
| 前端 | 原生 HTML / CSS / JavaScript，ECharts 图表 |
| 后端 | Node.js + Express、ws（WebSocket）、dgram（UDP） |
| 数据 | SQLite（better-sqlite3 / sql.js） |
| 鉴权 | JWT + bcryptjs |

## 目录结构

```
main.js                 Electron 主进程（窗口、托盘、主题切换、IPC）
preload.js              渲染进程安全桥接
dc-child.js             数据中心子进程入口（同一 EXE 以 --dc-child 启动）
dc-control.js           子进程启停与状态控制
index.html              数据中心管理面板
server/                 后端服务
  index.js              服务入口（HTTP + WS + UDP 广播，默认端口 8899）
  routes/               users / tasks / departments / schedules / tags /
                        comments / reminders / approvals / workstations / workspace
  models/database.js    SQLite 初始化与默认数据
  middleware/           JWT 鉴权、登录保护
  utils/xlsx-lite.js    轻量表格导入导出
  ws.js / udp.js        WebSocket 与 UDP 发现
UI/<主题>/              7 套界面主题，各自独立 index.html + css + js + assets
```

## 本地运行

依赖已随仓库提供，克隆后可直接运行；如需重新安装再执行 `npm install`。

```bash
# 1. 启动后端数据中心
cd server
npm start          # http://localhost:8899

# 2. 另开终端启动桌面客户端（项目根目录）
npm start
```

运行数据保存在 `%APPDATA%\制片工作台\data`（`workbench.db`、`settings.json`）。

## 打包

```bash
npm run pack       # electron-packager 输出到 dist/（win32-x64）
```

仓库根目录的 `快速打包.bat` 为 Windows 一键打包脚本。

## 说明

- 仓库包含源码与 `node_modules` 依赖；其中 `electron` 运行时（约 226 MB）由 **Git LFS** 托管，克隆前请先安装 [Git LFS](https://git-lfs.com/)，否则需执行一次 `git lfs pull`。
- 不含打包产物与运行时数据库（`data/`、`*.db`）。
- 可执行版（免安装 win32-x64）请在 **Releases** 页面下载。

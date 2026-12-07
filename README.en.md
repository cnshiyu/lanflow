# Lanflow · LAN Collaborative Project Workbench

[简体中文](README.md) | **English**

A general-purpose project management workbench built on Electron (originally named "Producer Workbench"). Clients automatically discover the "Data Center" on the local network, enabling real-time collaboration on accounts, tasks, schedules and approvals — with no public internet or third-party cloud service required.

## For one person — or for a whole team

Lanflow does not force you into multi-user mode. It runs as **Data Center + Client**: run both on a single machine and you get a complete single-user workbench; point several machines at the same Data Center and it becomes a team collaboration platform.

| Personal use | Team use |
| --- | --- |
| Runs entirely on one machine; tasks, schedules and approvals live in a local database | One machine acts as the Data Center; teammates join automatically over the LAN |
| Use it as a personal project board or to-do list — no cloud account needed | Departments, members and role-based permissions, synced in real time |
| Your data stays in `%APPDATA%\制片工作台\data` under your own control | Online-user stats, version history and workspace backup |
| Want to collaborate later? Others simply join — no migration needed | Deployed on the intranet; data never leaves your network |

## Features

- **Tasks & scheduling**: create, assign and track tasks, with a calendar-style schedule view
- **Organization & permissions**: departments and members with JWT authentication; a default super-admin `admin / admin123` is created on first launch
- **Collaboration**: tags, comments, reminders and an approval workflow
- **Workbench management**: workspace backup, version history, client heartbeat and online-user counts
- **Real-time sync**: WebSocket push plus online presence
- **LAN auto-discovery**: UDP broadcast on port 3723 — clients never need to type a server address
- **Multiple themes**: Minimal Light, Minimal Dark, Endfield, Arknights, Genshin Impact, Honkai: Star Rail, Wuthering Waves
- **Tray resident**: shows Data Center status and online-user count

## Tech stack

| Layer | Technology |
| --- | --- |
| Desktop shell | Electron 28 + electron-packager |
| Frontend | Vanilla HTML / CSS / JavaScript, ECharts |
| Backend | Node.js + Express, ws (WebSocket), dgram (UDP) |
| Storage | SQLite (better-sqlite3 / sql.js) |
| Auth | JWT + bcryptjs |

## Project structure

```
main.js                 Electron main process (window, tray, theme switching, IPC)
preload.js              Secure bridge for the renderer
dc-child.js             Data Center child-process entry (same EXE started with --dc-child)
dc-control.js           Child-process start/stop and status control
index.html              Data Center admin panel
server/                 Backend service
  index.js              Entry (HTTP + WS + UDP broadcast, default port 8899)
  routes/               users / tasks / departments / schedules / tags /
                        comments / reminders / approvals / workstations / workspace
  models/database.js    SQLite initialization and seed data
  middleware/           JWT auth and login guard
  utils/xlsx-lite.js    Lightweight spreadsheet import/export
  ws.js / udp.js        WebSocket and UDP discovery
UI/<theme>/             7 UI themes, each with its own index.html + css + js + assets
```

## Run locally

Dependencies are committed to the repository, so you can run the app right after cloning; run `npm install` only if you need to reinstall them.

```bash
# 1. Start the backend Data Center
cd server
npm start          # http://localhost:8899

# 2. In another terminal, start the desktop client (project root)
npm start
```

Runtime data is stored in `%APPDATA%\制片工作台\data` (`workbench.db`, `settings.json`).

## Build

```bash
npm run pack       # electron-packager output in dist/ (win32-x64)
```

`快速打包.bat` in the repo root is a one-click Windows build script.

## Notes

- This repository ships both source code and `node_modules`; the `electron` runtime (~226 MB) is stored with **Git LFS** — install [Git LFS](https://git-lfs.com/) before cloning, or run `git lfs pull` afterwards.
- Build artifacts and runtime databases (`data/`, `*.db`) are not included.
- A portable win32-x64 build is available on the **Releases** page.

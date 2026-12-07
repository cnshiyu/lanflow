/**
 * 数据中心子进程入口（detached child）
 *
 * 启动方式：工作台主进程 spawn(process.execPath, ['--dc-child'], { detached:true })
 * 同一 EXE 被再次启动 → main.js 顶部检测 --dc-child 参数 → 调用本文件 start()
 *
 * 职责：
 *   1) 复用 数据中心/main.js 的 setupEnv（便携模式 + JWT 落盘）
 *   2) 启动 server/index.js（HTTP/WS/UDP 广播）
 *   3) 创建托盘（无 BrowserWindow）
 *   4) 监听命名管道 \\.\pipe\findflow-dc-control 接收控制指令
 */
const { app, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const net = require('net');
const http = require('http');

const PIPE_NAME = '\\\\.\\pipe\\findflow-dc-control';
let tray = null;
let serverModule = null;
let pipeServer = null;

// 环境初始化：必须与工作台主进程 main.js 的 DATA_DIR 完全一致，
// 否则子进程会连到一个全新的空库（用户/部门/token 全对不上）。
// main.js: DATA_DIR = app.getPath('appData') + '/制片工作台/data'
// 注意：不能用 app.getPath('userData')，其目录名取 package.json 的 name（producer-workbench），
//       会落到 %APPDATA%/producer-workbench/.data，与真实数据 %APPDATA%/制片工作台/data 不一致。
function setupEnv() {
  // 工作台真实数据根目录：%APPDATA%/制片工作台/data
  let appDataRoot;
  try { appDataRoot = app.getPath('appData'); }
  catch (e) { appDataRoot = process.env.APPDATA || path.join(require('os').homedir(), 'AppData', 'Roaming'); }

  const dataDir = path.join(appDataRoot, '制片工作台', 'data');
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

  process.env.DATACENTER_DATA_DIR = dataDir;
  process.env.DATACENTER_DB = path.join(dataDir, 'workbench.db');

  // JWT 密钥：不覆盖。auth.js 在未设置 JWT_SECRET 时使用固定常量，
  // 与旧内嵌工作台服务器签发 token 的方式一致，现有登录态可无缝继续使用。
  // （不在这里生成随机密钥落盘，否则旧 token 会全部失效导致“token无效”。）
}

function createTray() {
  const iconPath = path.join(__dirname, 'icon.ico');
  const icon = nativeImage.createFromPath(iconPath);
  tray = new Tray(icon.resize({ width: 16, height: 16 }));
  tray.setToolTip('FindFlow 数据中心 - 运行中');
  tray.on('double-click', () => { /* 无窗口，双击无操作 */ });
  updateTrayMenu();
}

function updateTrayMenu(onlineCount) {
  if (!tray) return;
  const contextMenu = Menu.buildFromTemplate([
    { label: 'FindFlow 数据中心（服务运行中）', enabled: false },
    { label: `端口 8899 · 在线 ${onlineCount || 0} 人`, enabled: false },
    { type: 'separator' },
    { label: '退出数据中心', click: () => gracefulQuit() }
  ]);
  tray.setContextMenu(contextMenu);
}

// 获取本机局域网 IP（用于状态查询返回）
function getLanIPs() {
  const os = require('os');
  const result = [];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) result.push(iface.address);
    }
  }
  return result;
}

// 查询在线人数（HTTP 调本机 /api/online）
function queryOnlineCount() {
  return new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:8899/api/online', { timeout: 1000 }, (res) => {
      let data = '';
      res.on('data', (c) => data += c);
      res.on('end', () => {
        try { const r = JSON.parse(data); resolve((r.users || []).length); }
        catch (e) { resolve(0); }
      });
    });
    req.on('error', () => resolve(0));
    req.on('timeout', () => { req.destroy(); resolve(0); });
  });
}

// 命名管道控制服务
function startPipeServer() {
  pipeServer = net.createServer((client) => {
    let buf = '';
    client.on('data', (chunk) => {
      buf += chunk.toString();
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 1);
        handleCommand(line, client);
      }
    });
    client.on('error', () => {});
  });
  pipeServer.on('error', (e) => {
    console.error('[dc-child] 管道服务错误:', e.message);
  });
  try {
    pipeServer.listen(PIPE_NAME);
    console.log('[dc-child] 控制管道已监听:', PIPE_NAME);
  } catch (e) {
    console.error('[dc-child] 管道监听失败:', e.message);
  }
}

async function handleCommand(line, client) {
  let msg;
  try { msg = JSON.parse(line); } catch (e) { return; }
  if (msg.cmd === 'status') {
    const online = await queryOnlineCount();
    client.write(JSON.stringify({
      running: true,
      port: 8899,
      onlineCount: online,
      ips: getLanIPs(),
      pid: process.pid
    }) + '\n');
    updateTrayMenu(online);
  } else if (msg.cmd === 'stop') {
    client.write(JSON.stringify({ ok: true, message: 'stopping' }) + '\n');
    setTimeout(() => gracefulQuit(), 100);
  }
}

function gracefulQuit() {
  try {
    if (serverModule) serverModule.stopServer();
  } catch (e) {}
  try { if (pipeServer) pipeServer.close(); } catch (e) {}
  app.isQuitting = true;
  app.quit();
}

// 对外启动入口（由 main.js 顶部 --dc-child 检测后调用）
// 注意：子进程与工作台是同一 exe / 同一应用标识，不能再调 requestSingleInstanceLock，
// 否则会因父工作台已持锁而拿到 false 直接退出。重复实例由命名管道 / 8899 端口占用天然防重。
function start() {
  app.whenReady().then(async () => {
    setupEnv();

    // 先自查 8899 是否已被占用（最后一道防线：即使 spawnChild 探活没拦住也不创建托盘）
    try {
      const http = require('http');
      const up = await new Promise((resolve) => {
        const req = http.get('http://127.0.0.1:8899/api/health', { timeout: 800 }, (res) => {
          res.resume();
          resolve(true);
        });
        req.on('error', () => resolve(false));
        req.on('timeout', () => { req.destroy(); resolve(false); });
      });
      if (up) {
        console.log('[dc-child] 8899 已被占用，退出（不创建托盘）');
        app.quit();
        return;
      }
    } catch (e) {}

    try {
      serverModule = require('./server/index.js');
      const ok = await serverModule.startServer((err) => {
        console.error('[dc-child] 启动失败:', err && err.message);
        app.quit();
      });
      if (!ok) { app.quit(); return; }
      // 服务器启动成功后才创建托盘（避免 bind 8899 失败仍多出托盘图标）
      createTray();
      startPipeServer();
      console.log('[dc-child] 数据中心子进程已启动, PID=', process.pid);
    } catch (e) {
      console.error('[dc-child] 启动异常:', e);
      app.quit();
    }
  });

  app.on('before-quit', () => { gracefulQuit(); });
  app.on('window-all-closed', () => { /* 驻留托盘 */ });
}

module.exports = { start };

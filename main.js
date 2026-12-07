const { app, BrowserWindow, ipcMain, dialog, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');

// 子进程模式入口：同一 EXE 带 --dc-child 参数启动 → 调用 dc-child.js 的 start()
if (process.argv.includes('--dc-child')) {
  require('./dc-child.js').start();
} else {
  // 主进程模式（工作台主程序）
  (function mainWorkbench() {
    // ↓ 原工作台主进程全部逻辑包在此 IIFE 中 ↓
let mainWindow;
let tray = null;
let onlineCount = 1;
let username = '';
let dcRunning = false; // 数据中心子进程运行状态（由 IPC handler 维护）

// 数据目录改到 %APPDATA%\制片工作台\data：重新打包/移动程序文件夹不再丢数据
const DATA_DIR = (function () {
  try { return path.join(app.getPath('appData'), '制片工作台', 'data'); }
  catch (e) { return path.join(process.env.APPDATA || path.join(require('os').homedir(), 'AppData', 'Roaming'), '制片工作台', 'data'); }
})();
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
// 一次性迁移：老版本数据在 exe 同级 data 目录（存在且新位置为空才拷贝）
try {
  const legacyData = path.join(path.dirname(process.execPath || __dirname), 'data');
  if (legacyData !== DATA_DIR && fs.existsSync(legacyData)) {
    for (const name of ['workbench.db', 'settings.json', 'modules.json']) {
      const src = path.join(legacyData, name);
      const dst = path.join(DATA_DIR, name);
      if (fs.existsSync(src) && !fs.existsSync(dst)) fs.copyFileSync(src, dst);
    }
  }
} catch (e) {}

// 单实例锁（WB_NO_SINGLETON=1 时跳过，便于同机双开联调）
const gotTheLock = process.env.WB_NO_SINGLETON === '1' ? true : app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

/* ---------- 数据中心 UDP 自动发现（监听 3723 广播） ---------- */
let discoveredServer = null; // { ip, httpPort, at }
function startUdpDiscovery() {
  try {
    const dgram = require('dgram');
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    sock.on('message', (buf) => {
      try {
        const msg = JSON.parse(buf.toString('utf-8'));
        if (msg && msg.app === 'findflow-datacenter' && msg.ip) {
          discoveredServer = { ip: msg.ip, httpPort: msg.httpPort || 8899, at: Date.now() };
        }
      } catch (e) {}
    });
    sock.on('error', () => {});
    sock.bind(3723, () => {
      try { sock.setBroadcast(true); } catch (e) {}
    });
  } catch (e) {
    console.warn('UDP 发现启动失败:', e.message);
  }
}
startUdpDiscovery();

function createTray() {
  // 使用本地图标文件
  const iconPath = path.join(__dirname, 'icon.ico');
  const icon = nativeImage.createFromPath(iconPath);
  
  tray = new Tray(icon.resize({ width: 16, height: 16 }));
  updateTrayMenu();
  
  tray.on('double-click', () => {
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

function updateTrayMenu() {
  if (!tray) return;
  const contextMenu = Menu.buildFromTemplate([
    { label: '制片工作台', enabled: false },
    { type: 'separator' },
    { label: `🟢 局域网已连接 · ${username || '未设置'} · 在线: ${onlineCount}`, enabled: false },
    { label: `🖥 本机数据中心: ${dcRunning ? '运行中 (端口 8899)' : '未运行'}`, enabled: false },
    { type: 'separator' },
    { label: '打开主窗口', click: () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } else { createWindow(); } } },
    { label: '退出', click: () => { app.isQuitting = true; app.quit(); } }
  ]);
  tray.setContextMenu(contextMenu);
  tray.setToolTip(`制片工作台 - ${username || '未设置'} - 在线: ${onlineCount}${dcRunning ? ' - 本机数据中心运行中' : ''}`);
}

// 异步刷新数据中心子进程状态到托盘菜单
async function refreshDcStatus() {
  try {
    const st = await dcControl.getChildStatus();
    dcRunning = !!(st && st.running);
  } catch (e) { dcRunning = false; }
  updateTrayMenu();
}

const THEMES = ['极简白', '极简黑', '终末地', '明日方舟', '原神', '崩坏星穹铁道', '鸣潮'];
function getSavedTheme() {
  try {
    const f = path.join(DATA_DIR, 'settings.json');
    if (fs.existsSync(f)) {
      const s = JSON.parse(fs.readFileSync(f, 'utf-8') || '{}');
      if (THEMES.includes(s && s.theme)) return s.theme;
    }
  } catch (e) {}
  return '极简白';
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1200, height: 800,
    icon: path.join(__dirname, 'icon.ico'),
    autoHideMenuBar: true, // 隐藏顶部 File/Edit/View/Window/Help 默认菜单栏（按 Alt 可临时呼出）
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, 'preload.js')
    },
    title: '制片工作台'
  });
  mainWindow.loadFile(path.join(__dirname, 'UI', getSavedTheme(), 'index.html'));
  
  // 开发者工具：仅开发环境自动开（设 environment: 'development' 时生效）
  if (process.env.NODE_ENV === 'development') {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }
  
  mainWindow.on('close', (event) => {
    if (!app.isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });
  mainWindow.on('closed', () => mainWindow = null);
}

ipcMain.handle('dialog:pickFolder', async () => {
  const r = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('dialog:pickFile', async (event, filters) => {
  const r = await dialog.showOpenDialog(mainWindow, { properties: ['openFile'], filters: filters || [] });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('app:getDataDir', () => DATA_DIR);

/* ---------- 桌面级通知（自定义悬浮窗，不依赖 Windows 通知注册表，100% 可靠） ---------- */
// 所有通知窗口统一管理：屏幕右下角堆叠、始终置顶、自动滑出消失、点击呼出工作台
const notifyWindows = [];
const NOTIFY_W = 360;
const NOTIFY_H = 92;
const NOTIFY_GAP = 12;
const NOTIFY_MARGIN = 16;

function getNotifyAnchor() {
  // 取主窗口所在屏幕，没有就取主屏幕
  let screen;
  try { screen = require('electron').screen; } catch (e) { return { x: 0, y: 0, w: 1920, h: 1080 }; }
  let display;
  if (mainWindow) {
    try { display = screen.getDisplayMatching(mainWindow.getBounds()); } catch (e) {}
  }
  if (!display) display = screen.getPrimaryDisplay();
  const wa = display.workArea; // 不含任务栏
  return { x: wa.x + wa.width, y: wa.y + wa.height, w: wa.width, h: wa.height };
}

function layoutNotifyWindows() {
  const anchor = getNotifyAnchor();
  let bottom = anchor.y - NOTIFY_MARGIN;
  // 从下往上堆叠
  for (let i = notifyWindows.length - 1; i >= 0; i--) {
    const w = notifyWindows[i];
    if (w.isDestroyed()) continue;
    const x = anchor.x - NOTIFY_W - NOTIFY_MARGIN;
    const y = bottom - NOTIFY_H;
    try { w.setBounds({ x, y, width: NOTIFY_W, height: NOTIFY_H }); } catch (e) {}
    bottom = y - NOTIFY_GAP;
  }
}

function removeNotifyWindow(win) {
  const idx = notifyWindows.indexOf(win);
  if (idx >= 0) notifyWindows.splice(idx, 1);
  if (!win.isDestroyed()) {
    try { win.close(); } catch (e) {}
  }
  layoutNotifyWindows();
}

function notifyShow(title, body, opts) {
  opts = opts || {};
  // 始终弹桌面级悬浮窗（用户要求通知出现在工作台外，即使前台聚焦也弹）
  try {
    const win = new BrowserWindow({
      width: NOTIFY_W, height: NOTIFY_H,
      x: 0, y: 0,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      show: false,
      autoHideMenuBar: true,
      backgroundColor: '#1a1d21',
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        preload: path.join(__dirname, 'notify-preload.js')
      }
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    const accent = opts.type === 'error' ? '#ff4d4f' : opts.type === 'ok' ? '#5fb96a' : '#f5a623';
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      *{margin:0;padding:0;box-sizing:border-box;}
      body{width:100%;height:100%;overflow:hidden;background:#1a1d21;color:#e0e0e0;font-family:"Microsoft YaHei","HarmonyOS Sans SC",sans-serif;border:1px solid #3a3a3a;border-top:3px solid ${accent};cursor:pointer;user-select:none;}
      .c{display:flex;gap:10px;padding:10px 12px;height:100%;align-items:flex-start;}
      .ic{flex:none;width:28px;height:28px;border-radius:6px;background:${accent};color:#000;font-weight:700;font-size:14px;display:flex;align-items:center;justify-content:center;margin-top:1px;}
      .t{flex:1;min-width:0;}
      .tt{font-size:13px;font-weight:700;color:#fff;line-height:1.3;}
      .bd{margin-top:4px;font-size:12px;color:#b8bec4;line-height:1.4;word-break:break-all;max-height:40px;overflow:hidden;}
      .x{flex:none;width:18px;height:18px;line-height:16px;text-align:center;color:#7a8088;font-size:13px;border:1px solid #3a3a3a;border-radius:3px;cursor:pointer;}
      .x:hover{color:#fff;border-color:#555;}
    </style></head><body>
      <div class="c">
        <div class="ic">📋</div>
        <div class="t"><div class="tt">${(title || '').replace(/[<>&"]/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c]))}</div><div class="bd">${(body || '').replace(/[<>&"]/g, c => ({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;'}[c]))}</div></div>
        <div class="x" id="nx">×</div>
      </div>
      <script>
        document.getElementById('nx').addEventListener('click', function(e){ e.stopPropagation(); window.notifyAPI && window.notifyAPI.close(); });
        document.body.addEventListener('click', function(){ window.notifyAPI && window.notifyAPI.activate(); });
      </script>
    </body></html>`;
    win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));

    notifyWindows.push(win);
    layoutNotifyWindows();
    win.showInactive(); // 不抢焦点

    const onActivate = (event) => {
      if (event.sender.id !== win.webContents.id) return;
      if (!mainWindow) { createWindow(); }
      else {
        if (!mainWindow.isVisible()) mainWindow.show();
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
      // 点击通知 → 导航到对应页面（待办/项目审批）
      if (opts.page && mainWindow && !mainWindow.isDestroyed()) {
        try { mainWindow.webContents.send('notify:navigate', opts.page); } catch (e) {}
      }
      removeNotifyWindow(win);
    };
    const onClose = (event) => {
      if (event.sender.id !== win.webContents.id) return;
      removeNotifyWindow(win);
    };
    ipcMain.on('notify:activate', onActivate);
    ipcMain.on('notify:close', onClose);
    win.on('closed', () => {
      ipcMain.removeListener('notify:activate', onActivate);
      ipcMain.removeListener('notify:close', onClose);
    });

    const ms = opts.ms || 7000;
    setTimeout(() => removeNotifyWindow(win), ms);
    return { ok: true, shown: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

ipcMain.handle('notify:show', (event, payload) => {
  return notifyShow(payload && payload.title, payload && payload.body, payload || {});
});

// 数据中心 UDP 发现结果（renderer 探活用）
ipcMain.handle('server:getDiscovered', () => discoveredServer);

ipcMain.handle('updateLanStatus', (event, data) => {
  if (data.username) username = data.username;
  if (data.onlineCount) onlineCount = data.onlineCount;
  updateTrayMenu();
  return { ok: true };
});


// 文件系统IPC处理
const pathModule = require('path');

ipcMain.handle('fs:scanTree', async (event, rootPath, maxDepth = 6) => {
  try {
    const IGNORED = new Set(['node_modules', '.git', '.svn', 'dist', 'build', '__pycache__', '.idea', '.vscode']);
    
    function scan(dir, depth) {
      if (depth > maxDepth) return null;
      const stats = fs.statSync(dir);
      const node = {
        name: pathModule.basename(dir) || dir,
        path: dir,
        type: stats.isDirectory() ? 'dir' : 'file',
        children: []
      };
      if (!stats.isDirectory()) return node;
      
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      entries
        .filter(e => !(e.isDirectory() && IGNORED.has(e.name)))
        .filter(e => !e.name.startsWith('.'))
        .sort((a, b) => (a.isDirectory() === b.isDirectory() ? a.name.localeCompare(b.name) : a.isDirectory() ? -1 : 1))
        .forEach(e => {
          try {
            const child = scan(pathModule.join(dir, e.name), depth + 1);
            if (child) node.children.push(child);
          } catch (err) {}
        });
      return node;
    }
    
    const tree = scan(rootPath, 0);
    return { ok: true, tree };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('fs:buildGraph', async (event, rootPath) => {
  try {
    const IGNORED = new Set(['node_modules', '.git', '.svn', 'dist', 'build', '__pycache__']);
    const nodes = [];
    const links = [];
    const idMap = new Map();
    
    function walk(dir, parentId, depth) {
      if (depth > 4) return;
      try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        entries
          .filter(e => !(e.isDirectory() && IGNORED.has(e.name)))
          .filter(e => !e.name.startsWith('.'))
          .slice(0, 50) // 限制每层最多50个
          .forEach(e => {
            const fullPath = pathModule.join(dir, e.name);
            const nodeId = 'n' + nodes.length;
            const isDir = e.isDirectory();
            
            nodes.push({
              id: nodeId,
              name: e.name,
              path: fullPath,
              symbolSize: isDir ? Math.max(15, 25 - depth * 2) : 8,
              category: isDir ? 0 : 1
            });
            
            idMap.set(fullPath, nodeId);
            
            if (parentId) {
              links.push({ source: parentId, target: nodeId });
            }
            
            if (isDir) {
              walk(fullPath, nodeId, depth + 1);
            }
          });
      } catch (err) {}
    }
    
    // 根节点
    const rootNodeId = 'n0';
    nodes.push({
      id: rootNodeId,
      name: pathModule.basename(rootPath) || rootPath,
      path: rootPath,
      symbolSize: 30,
      category: 0
    });
    idMap.set(rootPath, rootNodeId);
    
    walk(rootPath, rootNodeId, 1);
    
    return { ok: true, graph: { nodes, links } };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('fs:readTextFile', async (event, filePath) => {
  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    const truncated = content.length > 50000;
    return { ok: true, content: truncated ? content.slice(0, 50000) : content, truncated };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('fs:pathInfo', async (event, filePath) => {
  try {
    const stats = fs.statSync(filePath);
    return { ok: true, name: pathModule.basename(filePath), isDir: stats.isDirectory(), size: stats.size };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});

ipcMain.handle('fs:readImage', async (event, filePath) => {
  try {
    const data = fs.readFileSync(filePath);
    const base64 = data.toString('base64');
    const ext = pathModule.extname(filePath).toLowerCase().slice(1);
    const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[ext] || 'application/octet-stream';
    return { ok: true, dataUri: `data:${mime};base64,${base64}` };
  } catch (error) {
    return { ok: false, error: error.message };
  }
});


/* ---------- Settings 持久化（JSON + 原子写） ---------- */
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const MODULES_FILE = path.join(DATA_DIR, 'modules.json');

function readJson(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    const raw = fs.readFileSync(file, 'utf-8');
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) { return fallback; }
}

function writeJsonAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, file);
}

ipcMain.handle('store:getSettings', () => readJson(SETTINGS_FILE, {}));
ipcMain.handle('store:saveSettings', (event, data) => {
  try { writeJsonAtomic(SETTINGS_FILE, data || {}); return { ok: true }; }
  catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('store:getModules', () => readJson(MODULES_FILE, []));
ipcMain.handle('store:saveModules', (event, list) => {
  try { writeJsonAtomic(MODULES_FILE, list || []); return { ok: true }; }
  catch (e) { return { ok: false, error: e.message }; }
});

ipcMain.handle('app:relaunch', () => {
  try { app.relaunch({ args: process.argv.slice(1) }); } catch (e) {}
  app.isQuitting = true;
  app.exit(0);
});

/* ---------- 数据中心子进程（detached，独立托盘，工作台主进程只做客户端） ----------
 * 旧逻辑：工作台同进程 require('./server/index.js')，关窗即死、多实例抢端口、数据隔离
 * 新逻辑：spawn(process.execPath, [dcChildPath, '--dc-child'], { detached:true })
 *         子进程独立托盘 + 命名管道控制；工作台主进程不再持有服务器
 * 仅 admin（role === 'admin'）通过账户管理页 UI 启动/停止
 */
const dcControl = require('./dc-control');
// 注意：path / fs 已在文件顶部 require，此处不可重复 const 声明（否则触发 TDZ）

// 启动数据中心子进程
ipcMain.handle('server:startChild', async () => {
  try {
    // 先探活：8899 已在运行（可能是独立数据中心.exe 或前次子进程未清理）
    const status = await dcControl.getChildStatus();
    if (status.running) {
      return { ok: true, alreadyRunning: true, status };
    }
    // spawn 同一 EXE 进入 --dc-child 模式
    const electronExe = process.execPath;
    const dcChildPath = path.join(__dirname, 'dc-child.js');
    if (!fs.existsSync(dcChildPath)) {
      return { ok: false, error: '子进程入口文件缺失：dc-child.js' };
    }
    const r = await dcControl.spawnChild(electronExe, dcChildPath);
    if (r.ok) {
      dcRunning = true;
      onlineCount = 1; // 至少本机发现成功
      updateTrayMenu();
    }
    return r;
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

// 停止数据中心子进程（管道 stop + taskkill 兜底）
ipcMain.handle('server:stopChild', async () => {
  const r = await dcControl.stopChild();
  if (r.ok) {
    dcRunning = false;
    onlineCount = 1;
    updateTrayMenu();
  }
  return r;
});

// 查询子进程状态（用于 login.html 和账户管理页按钮显示）
ipcMain.handle('server:getChildStatus', async () => {
  return await dcControl.getChildStatus();
});

// 查询详情（IP/端口/在线人数/在线用户列表，供弹窗展示）
ipcMain.handle('server:getChildInfo', async () => {
  return await dcControl.getChildInfo();
});

// 全局兜底：主进程任何未捕获异常都弹窗 + 写日志，避免静默“无反应”
process.on('uncaughtException', (err) => {
  console.error('[uncaughtException]', err);
  try {
    dialog.showErrorBox('工作台主进程异常', (err && err.stack) ? err.stack : String(err));
  } catch (e) {}
});
process.on('unhandledRejection', (err) => {
  console.error('[unhandledRejection]', err);
});

app.whenReady().then(() => {
  try {
    // Windows 10/11 系统 toast 通知必需的 AppUserModelID，否则通知可能不弹出
    app.setAppUserModelId('com.findflow.workbench');
    createTray();
    createWindow();
    refreshDcStatus(); // 启动时探测数据中心子进程状态并刷新托盘
  } catch (e) {
    console.error('[whenReady] 启动失败:', e);
    dialog.showErrorBox('工作台启动失败', (e && e.stack) ? e.stack : String(e));
  }
});

app.on('window-all-closed', () => {});
app.on('before-quit', () => {
  app.isQuitting = true;
  // 工作台退出不影响数据中心子进程（detached + unref）
});
  })(); // mainWorkbench IIFE 结束
}

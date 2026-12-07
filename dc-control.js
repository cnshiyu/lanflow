/**
 * 跨进程控制通道封装（命名管道客户端）
 * 工作台主进程通过此模块与数据中心子进程通信
 *
 * 协议：JSON 行（每条消息以 \n 结尾）
 * 发送：{ cmd: 'status' } / { cmd: 'stop' }
 * 接收：{ running, port, onlineCount, ips, pid } / { ok, message }
 */
const net = require('net');
const child_process = require('child_process');
const path = require('path');
const http = require('http');

const PIPE_NAME = '\\\\.\\pipe\\findflow-dc-control';
const HTTP_PORT = 8899;

let childProc = null;
let childPid = null;

// 发送单条指令到管道并等待响应（带超时）
function sendCommand(cmd, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (r) => { if (!settled) { settled = true; resolve(r); } };
    const client = net.createConnection(PIPE_NAME, () => {
      client.write(JSON.stringify(cmd) + '\n');
    });
    let buf = '';
    client.on('data', (chunk) => {
      buf += chunk.toString();
      const idx = buf.indexOf('\n');
      if (idx >= 0) {
        try { done(JSON.parse(buf.slice(0, idx))); }
        catch (e) { done(null); }
        client.end();
      }
    });
    client.on('error', () => done(null));
    setTimeout(() => { try { client.destroy(); } catch (e) {} done(null); }, timeoutMs || 2000);
  });
}

// HTTP 探活 8899（判断数据中心是否在跑，无论是子进程还是独立 EXE）
function probeHttp() {
  return new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:' + HTTP_PORT + '/api/health', { timeout: 1000 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

// 启动 detached 子进程
// electronExe = process.execPath（打包后是制片工作台.exe）
// dcChildPath = dc-child.js 绝对路径
// 同一 EXE 启动带 --dc-child 参数 → Electron 主入口识别该参数并加载 dc-child.js
function spawnChild(electronExe, dcChildPath) {
  return new Promise(async (resolve, reject) => {
    try {
      // 启动前先探活：8899 已被占用 → 不 spawn，直接返回
      const alreadyUp = await probeHttp();
      if (alreadyUp) {
        return resolve({ ok: true, alreadyRunning: true });
      }

      const args = ['--dc-child'];
      childProc = child_process.spawn(electronExe, args, {
        cwd: path.dirname(dcChildPath),
        detached: true,
        stdio: 'ignore',
        windowsHide: false
      });
      childPid = childProc.pid;
      childProc.unref();
      // 等 3 秒让子进程启动并监听 8899
      setTimeout(async () => {
        const up = await probeHttp();
        if (up) resolve({ ok: true, pid: childPid });
        else resolve({ ok: false, error: '子进程已启动但 8899 端口未就绪（可能端口被占用或启动失败）' });
      }, 3000);
    } catch (e) {
      reject(e);
    }
  });
}

// 停止子进程：先管道发 stop，3 秒无响应直接 taskkill
async function stopChild() {
  // 优先管道
  const r = await sendCommand({ cmd: 'stop' }, 3000);
  if (r && r.ok) {
    // 等待 1 秒让子进程优雅退出
    await new Promise((res) => setTimeout(res, 1000));
    const stillUp = await probeHttp();
    if (!stillUp) { childProc = null; childPid = null; return { ok: true }; }
  }
  // 兜底 taskkill
  if (childPid) {
    try {
      child_process.execSync('taskkill /F /PID ' + childPid, { stdio: 'ignore' });
    } catch (e) {}
    childProc = null;
    childPid = null;
  }
  return { ok: true };
}

// 查询状态：优先管道 status，失败则用 HTTP 探活（独立 EXE 场景）
async function getChildStatus() {
  // 1. 尝试管道
  const pipeStatus = await sendCommand({ cmd: 'status' }, 1500);
  if (pipeStatus && pipeStatus.running) return pipeStatus;
  // 2. HTTP 探活（可能是独立数据中心.exe 或 8899 被其他程序占用）
  const up = await probeHttp();
  if (up) return { running: true, port: HTTP_PORT, onlineCount: 0, external: true };
  return { running: false };
}

// 查询详情（IP/端口/在线人数，也支持独立 EXE 场景）
async function getChildInfo() {
  const status = await getChildStatus();
  if (!status.running) return { running: false };
  // HTTP 获取在线用户列表
  const onlineInfo = await new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:' + HTTP_PORT + '/api/online', { timeout: 1500 }, (res) => {
      let data = '';
      res.on('data', (c) => data += c);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { resolve({ users: [] }); }
      });
    });
    req.on('error', () => resolve({ users: [] }));
    req.on('timeout', () => { req.destroy(); resolve({ users: [] }); });
  });
  // 本机局域网 IP 列表（工作台视角）
  const os = require('os');
  const ips = [];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) ips.push(iface.address);
    }
  }
  return {
    running: true,
    port: HTTP_PORT,
    onlineCount: (onlineInfo.users || []).length,
    onlineUsers: onlineInfo.users || [],
    ips,
    pid: status.pid || null,
    external: !!status.external
  };
}

module.exports = {
  spawnChild,
  stopChild,
  getChildStatus,
  getChildInfo,
  probeHttp,
  getChildPid: () => childPid
};

/**
 * 工作空间路由 —— 原 数据中心/server.js 的功能整体迁入
 * - .findflow 工作空间 JSON 读写 / 版本备份 / 客户端心跳
 * - 数据目录可用 DATACENTER_DATA_DIR 环境变量覆盖（Electron 壳使用）
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const { getOnlineUsers } = require('../ws');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();

// 工作空间类接口（含整体覆盖/版本恢复等危险写操作）鉴权策略：
// - 本机回环（127.0.0.1 / ::1）放行：供数据中心托盘、dc-control、本机管理面板 / 无 token 调用
// - 局域网远程访问必须携带有效 JWT（Authorization: Bearer），杜绝匿名覆盖/恢复/探测
function isLoopback(req) {
  const ip = (req.socket && req.socket.remoteAddress) || req.ip || '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}
function localOrAuth(req, res, next) {
  if (isLoopback(req)) return next();
  return authenticateToken(req, res, next);
}

const DATA_DIR = process.env.DATACENTER_DATA_DIR || path.join(__dirname, '..', '..', '.findflow');
const WORKSPACE_FILE = path.join(DATA_DIR, 'workspace.json');
const VERSIONS_DIR = path.join(DATA_DIR, 'versions');
const ASSETS_DIR = path.join(DATA_DIR, 'assets');
const CLIENTS_FILE = path.join(DATA_DIR, 'clients.json');

[DATA_DIR, VERSIONS_DIR, ASSETS_DIR].forEach(d => { if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); });

// ========== 数据读写 ==========
function readJSON(filepath, fallback = null) {
  try { return JSON.parse(fs.readFileSync(filepath, 'utf-8')); }
  catch { return fallback; }
}

function writeJSON(filepath, data) {
  fs.writeFileSync(filepath, JSON.stringify(data, null, 2), 'utf-8');
}

// ========== 工作空间 ==========
function getWorkspace() {
  return readJSON(WORKSPACE_FILE, { users: [], projects: [], tasks: [], tags: [], settings: {} });
}

function saveWorkspace(ws) {
  writeJSON(WORKSPACE_FILE, ws);
  // 自动版本备份
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  writeJSON(path.join(VERSIONS_DIR, `auto-${ts}.json`), ws);
}

function getWorkspaceHead() {
  const ws = getWorkspace();
  const exists = fs.existsSync(WORKSPACE_FILE);
  return {
    userCount: (ws.users || []).length,
    projectCount: (ws.projects || []).length,
    taskCount: (ws.tasks || []).length,
    tagCount: (ws.tags || []).length,
    lastModified: exists ? fs.statSync(WORKSPACE_FILE).mtime.toISOString() : new Date().toISOString()
  };
}

// ========== 客户端心跳 ==========
function getClients() { return readJSON(CLIENTS_FILE, []); }
function saveClients(clients) { writeJSON(CLIENTS_FILE, clients); }

function heartbeat(clientInfo) {
  let clients = getClients();
  const existing = clients.findIndex(c => c.id === clientInfo.id);
  const entry = { ...clientInfo, lastSeen: new Date().toISOString() };
  if (existing >= 0) clients[existing] = entry;
  else clients.push(entry);
  // 清理超过5分钟未响应的客户端
  const cutoff = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  clients = clients.filter(c => c.lastSeen > cutoff);
  saveClients(clients);
  return { online: clients.length, clients };
}

// ========== 版本管理 ==========
function saveVersion(name, data) {
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const filename = `${name || 'manual'}-${ts}.json`;
  writeJSON(path.join(VERSIONS_DIR, filename), data);
  return filename;
}

function getVersions() {
  return fs.readdirSync(VERSIONS_DIR)
    .filter(f => f.endsWith('.json'))
    .sort().reverse().slice(0, 50);
}

function restoreVersion(filename) {
  const data = readJSON(path.join(VERSIONS_DIR, filename));
  if (data) saveWorkspace(data);
  return !!data;
}

// ========== 路由（路径与原 server.js 保持一致） ==========

// 健康检查（合并版：工作空间统计 + 在线用户数）——唯一对匿名（含局域网）公开的接口
router.get('/health', (req, res) => {
  const head = getWorkspaceHead();
  res.json({ ok: true, status: 'ok', ...head, onlineClients: getClients().length, onlineUsers: getOnlineUsers().length });
});

// 以下所有接口：本机回环放行，远程必须 JWT
router.use(localOrAuth);

// 工作空间读取/保存
router.get('/workspace', (req, res) => res.json(getWorkspace()));
router.post('/workspace', (req, res) => { saveWorkspace(req.body); res.json({ ok: true }); });

// 工作空间头信息
router.get('/workspace-head', (req, res) => res.json(getWorkspaceHead()));

// 心跳（客户端可携带 userId/username 身份）
router.post('/heartbeat', (req, res) => res.json(heartbeat(req.body || {})));

// 在线用户（WS）
router.get('/online', (req, res) => res.json({ users: getOnlineUsers() }));

// 版本管理
router.post('/save-project-version', (req, res) => {
  const filename = saveVersion(req.body.name, req.body.data || getWorkspace());
  res.json({ ok: true, filename });
});
router.get('/versions', (req, res) => res.json({ versions: getVersions() }));
router.post('/restore-version', (req, res) => {
  const ok = restoreVersion(req.body.filename);
  res.status(ok ? 200 : 404).json({ ok });
});

// 数据目录信息（管理面板服务器信息卡片用）
router.get('/datacenter-info', (req, res) => {
  const os = require('os');
  const ips = [];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) ips.push(iface.address);
    }
  }
  res.json({
    ips, port: Number(process.env.DATACENTER_PORT || 8899),
    dataDir: DATA_DIR, dbPath: process.env.DATACENTER_DB || path.join(__dirname, '..', '..', '.data', 'workbench.db'),
    hostname: os.hostname(), version: '2.0'
  });
});

module.exports = router;

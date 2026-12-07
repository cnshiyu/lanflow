/**
 * 项目审批路由
 * 字段：名称(name) / 制作者(maker/maker_id) / 任务状态(status) / 审批备注(review_note)
 *       附件(files 元数据) / 项目文件夹(project_path 绝对路径快照)
 * 状态：pending 待审 · approved 通过 · rejected 驳回
 *
 * 目录规则：
 * - 项目文件根目录（projectsRoot）持久化在 <数据目录>/approval-config.json
 * - 创建根项目时在根目录下按项目名新建独立文件夹（重名自动加序号），路径快照写入 project_path
 * - 创建子项目时在父项目文件夹内按子项目名新建子文件夹（父目录缺失自动补建，不在根目录产生孤儿文件夹）
 * - 上传文件以原始文件名直接写入该条目自己的文件夹（重名自动加序号），元数据存 approvals.files JSON
 * - 旧版本附件（内部 approval-files/<id>/<fileId>）仍可下载/删除，向后兼容
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { getDb, saveDatabase } = require('../models/database');
const { authenticateToken, verifyTokenUser } = require('../middleware/auth');
const { broadcast } = require('../ws');

const router = express.Router();

const STATUSES = ['pending', 'approved', 'rejected'];
const SAFE_ID = /^[a-zA-Z0-9_-]+$/;

// 数据目录（与 database.js 的默认落盘位置一致）
const DATA_DIR = process.env.DATACENTER_DB
  ? path.dirname(process.env.DATACENTER_DB)
  : path.join(__dirname, '..', '..', '.data');
const CONFIG_PATH = path.join(DATA_DIR, 'approval-config.json');

// 旧版附件目录（兼容历史数据）
const FILES_DIR = path.join(DATA_DIR, 'approval-files');

// Electron 桥：数据中心 EXE 中与主进程同进程运行，可直接弹原生目录框 / 打开目录；纯 node 环境降级
let electronMod = null;
try { electronMod = require('electron'); } catch (e) { electronMod = null; }
function pickerAvailable() {
  return !!(electronMod && electronMod.dialog && typeof electronMod.dialog.showOpenDialog === 'function');
}

/* ---------------- 根目录配置 ---------------- */

function readConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8')) || {}; }
  catch (e) { return {}; }
}
function writeConfig(cfg) {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(cfg, null, 2), 'utf-8');
}
// 项目文件根目录必须由管理员显式选择；未配置时返回空串（不提供默认目录）
function getProjectsRoot() {
  const p = String(readConfig().projectsRoot || '').trim();
  return p ? path.resolve(p) : '';
}
// 校验目录可创建、可写入
function assertWritableDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const probe = path.join(dir, '.write-probe-' + process.pid + '-' + Date.now());
  fs.writeFileSync(probe, '1');
  fs.unlinkSync(probe);
}

/* ---------------- 名称清洗 / 路径工具 ---------------- */

// Windows 非法字符替换；去掉首尾点/空格（资源管理器不允许）
function sanitizeFolderName(name) {
  let s = String(name || '').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  s = s.replace(/^[.\s]+/, '').replace(/[.\s]+$/, '').trim();
  if (!s) s = '项目';
  return s.slice(0, 120);
}
function sanitizeFileName(name) {
  let s = String(name || '未命名文件').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  s = s.replace(/^[.\s]+/, '').trim();
  if (!s) s = '未命名文件';
  return s.slice(0, 180);
}
// 在 dir 下生成不重名的路径：name.txt -> name (2).txt
function uniquePath(dir, baseName) {
  let candidate = path.join(dir, baseName);
  if (!fs.existsSync(candidate)) return candidate;
  const ext = path.extname(baseName);
  const stem = baseName.slice(0, baseName.length - ext.length);
  for (let i = 2; i < 9999; i++) {
    candidate = path.join(dir, stem + ' (' + i + ')' + ext);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return path.join(dir, stem + '-' + uuidv4().slice(0, 8) + ext);
}
// 防止文件名越界（必须留在项目目录内）
function isInsideDir(dir, target) {
  const rel = path.relative(dir, target);
  return rel === '' || (rel.indexOf('..') !== 0 && !path.isAbsolute(rel));
}

// 确保条目文件夹存在（根项目与子项目通用）：
// - project_path 已有快照：直接确保存在
// - 根项目旧数据（快照为空）：projectsRoot/<项目名> 补建
// - 子项目旧数据（快照为空）：父项目文件夹/<子项目名>，父目录缺失时先递归补建
function ensureRowFolder(db, row) {
  const existing = String(row.project_path || '').trim();
  if (existing) {
    fs.mkdirSync(existing, { recursive: true });
    return existing;
  }
  let baseDir;
  if (row.parent_id) {
    const parent = getApprovalRow(db, row.parent_id);
    if (!parent) throw new Error('父项目不存在，无法定位子项目文件夹');
    baseDir = ensureRowFolder(db, parent);
  } else {
    const root = getProjectsRoot();
    if (!root) throw new Error('尚未设置项目文件根目录，请先选择项目存放路径');
    fs.mkdirSync(root, { recursive: true });
    baseDir = root;
  }
  const dir = uniquePath(baseDir, sanitizeFolderName(row.name));
  fs.mkdirSync(dir, { recursive: true });
  db.run('UPDATE approvals SET project_path = ? WHERE id = ?', [dir, row.id]);
  saveDatabase();
  row.project_path = dir;
  return dir;
}

// 项目改名时同步重命名磁盘文件夹（失败则保留旧快照，不阻断业务）
function renameProjectFolder(row, newName) {
  const oldDir = String(row.project_path || '').trim();
  if (!oldDir || !fs.existsSync(oldDir)) return null;
  const target = uniquePath(path.dirname(oldDir), sanitizeFolderName(newName));
  if (path.resolve(target) === path.resolve(oldDir)) return null;
  fs.renameSync(oldDir, target);
  row.project_path = target;
  return target;
}

// 附件磁盘路径：优先项目文件夹（diskName），回退旧版内部目录
function fileDiskPath(row, meta) {
  if (meta && meta.diskName) {
    const base = String(row.project_path || '').trim();
    if (base) {
      const p = path.join(base, path.basename(meta.diskName));
      if (isInsideDir(base, p) && fs.existsSync(p)) return p;
    }
  }
  return path.join(FILES_DIR, row.id, (meta && meta.id) || '');
}

function rowToApproval(row) {
  let files = [];
  try { files = JSON.parse(row.files || '[]'); } catch (e) {}
  // code 为空时自动生成（兼容旧数据）：取 rowid 序号
  let code = row.code || '';
  if (!code) {
    try {
      const num = (row.rowid && Number(row.rowid)) || 0;
      code = 'A' + String(num).padStart(3, '0');
    } catch (e) { code = 'A000'; }
  }
  return {
    id: row.id,
    code,
    name: row.name,
    maker: row.maker || '',
    makerId: row.maker_id || '',
    status: row.status || 'pending',
    reviewNote: row.review_note || '',
    files,
    projectPath: row.project_path || '',
    creatorId: row.creator_id || null,
    parentId: row.parent_id || null,
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || ''
  };
}

// 按账号 ID 解析制作者；返回 { id, name } 或 null（name 取显示名，回退登录名）
function resolveMaker(db, makerId) {
  const id = String(makerId || '').trim();
  if (!id || !SAFE_ID.test(id)) return null;
  const stmt = db.prepare('SELECT id, username, display_name FROM users WHERE id = ?');
  stmt.bind([id]);
  const found = stmt.step();
  const row = found ? stmt.getAsObject() : null;
  stmt.free();
  if (!row) return null;
  return { id: row.id, name: String(row.display_name || row.username || '').trim() };
}

function getApprovalRow(db, id) {
  const stmt = db.prepare('SELECT * FROM approvals WHERE id = ?');
  stmt.bind([id]);
  const exists = stmt.step();
  const row = exists ? stmt.getAsObject() : null;
  stmt.free();
  return row;
}

// 自动生成 code：取当前最大 rowid + 1（A001、A002…）
function nextCode(db) {
  try {
    const maxStmt = db.prepare('SELECT COALESCE(MAX(rowid), 0) + 1 AS n FROM approvals');
    maxStmt.step();
    const code = 'A' + String(Number(maxStmt.getAsObject().n) || 1).padStart(3, '0');
    maxStmt.free();
    return code;
  } catch (e) { return 'A999'; }
}

// 在已定位的父目录下创建一个子项目（建文件夹 + 写库），供单条 / 批量接口共用
// 注意：调用方负责权限校验与最终 saveDatabase()；重名文件夹自动加 (2)(3) 序号
function insertChild(db, parentRow, parentDir, name, creatorId) {
  const finalDir = uniquePath(parentDir, sanitizeFolderName(name));
  fs.mkdirSync(finalDir, { recursive: true });
  const id = uuidv4();
  db.run('INSERT INTO approvals (id, code, name, maker, maker_id, status, review_note, files, creator_id, project_path, parent_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, nextCode(db), name, '', '', 'pending', '', '[]', creatorId, finalDir, parentRow.id]);
  return { id, dir: finalDir };
}

// 是否可管理（改名称/制作者、删项目）：管理员或创建者本人
function canEdit(req, row) {
  return req.user.role === 'admin' || row.creator_id === req.user.id;
}

// 是否可审批（改任务状态：通过 / 驳回）：管理员、创建者，或被授予「项目审批」权限的用户
function canReview(req, row) {
  return canEdit(req, row) || Number(req.user.can_approve) === 1;
}

// 是否可审核（填写 / 编辑审批备注）：管理员、创建者，或被授予「项目审核」权限的用户
function canWriteNote(req, row) {
  return canEdit(req, row) || Number(req.user.can_review) === 1;
}

// 是否为被指派的制作者（优先按账号 ID 匹配，兼容旧数据按姓名匹配）
function isMaker(req, row) {
  if (row.maker_id && row.maker_id === req.user.id) return true;
  const maker = String(row.maker || '').trim();
  if (!maker) return false;
  const display = String(req.user.display_name || '').trim();
  const username = String(req.user.username || '').trim();
  return maker === display || maker === username;
}

// 是否可操作附件（上传/删除/打开目录）：管理员、创建者或被指派的制作者
function canManageFiles(req, row) {
  return canEdit(req, row) || isMaker(req, row);
}

/* ---------------- 根目录配置接口 ---------------- */

// 读取配置（所有登录用户）
router.get('/config', authenticateToken, (req, res) => {
  const root = getProjectsRoot();
  res.json({
    projectsRoot: root,
    configured: !!root,
    canConfigure: req.user.role === 'admin',
    pickerAvailable: pickerAvailable()
  });
});

// 手动设置根目录（管理员）
router.post('/projects-root', authenticateToken, (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '只有管理员可以设置项目路径' });
  const p = String((req.body && req.body.path) || '').trim();
  if (!p) return res.status(400).json({ error: '路径不能为空' });
  const dir = path.resolve(p);
  try {
    assertWritableDir(dir);
  } catch (e) {
    return res.status(400).json({ error: '目录无法创建或没有写入权限：' + e.message });
  }
  const cfg = readConfig();
  cfg.projectsRoot = dir;
  writeConfig(cfg);
  res.json({ success: true, projectsRoot: dir, pickerAvailable: pickerAvailable() });
});

// 弹原生目录选择框并设置（管理员，仅 Electron 数据中心内可用）
router.post('/pick-root', authenticateToken, async (req, res) => {
  if (req.user.role !== 'admin') return res.status(403).json({ error: '只有管理员可以设置项目路径' });
  if (!pickerAvailable()) return res.status(400).json({ error: '当前服务器环境不支持目录选择框，请手动输入路径' });
  try {
    const r = await electronMod.dialog.showOpenDialog({
      title: '选择项目文件根目录（每个项目会在此新建文件夹）',
      defaultPath: getProjectsRoot(),
      properties: ['openDirectory', 'createDirectory']
    });
    if (r.canceled || !r.filePaths || !r.filePaths.length) return res.json({ canceled: true });
    const dir = path.resolve(r.filePaths[0]);
    assertWritableDir(dir);
    const cfg = readConfig();
    cfg.projectsRoot = dir;
    writeConfig(cfg);
    res.json({ success: true, projectsRoot: dir });
  } catch (error) {
    console.error('选择项目根目录失败:', error);
    res.status(500).json({ error: '选择目录失败：' + error.message });
  }
});

// 在资源管理器中打开根目录
router.post('/open-root', authenticateToken, async (req, res) => {
  if (!electronMod || !electronMod.shell) return res.status(400).json({ error: '当前服务器环境不支持打开目录' });
  try {
    const dir = getProjectsRoot();
    if (!dir) return res.status(400).json({ error: '尚未设置项目文件根目录' });
    fs.mkdirSync(dir, { recursive: true });
    const err = await electronMod.shell.openPath(dir);
    if (err) return res.status(400).json({ error: '打开失败：' + err });
    res.json({ success: true, path: dir });
  } catch (error) {
    res.status(500).json({ error: '打开目录失败：' + error.message });
  }
});

/* ---------------- 项目 CRUD ---------------- */

// 列表（所有登录用户可见）。固定按创建先后升序（1、2、3…），新建的永远排在最后
// 查询参数：parent_id=xxx 只返回某项目的子条目；parent_id=null 只返回根项目
router.get('/', authenticateToken, (req, res) => {
  try {
    const db = getDb();
    const parentId = req.query.parent_id;
    let list = [];
    if (parentId === undefined) {
      // 全部
      const stmt = db.prepare('SELECT * FROM approvals ORDER BY datetime(created_at) ASC, rowid ASC');
      while (stmt.step()) list.push(rowToApproval(stmt.getAsObject()));
      stmt.free();
    } else if (parentId === 'null' || parentId === '') {
      // 只返回根项目（parent_id IS NULL）
      const stmt = db.prepare('SELECT * FROM approvals WHERE parent_id IS NULL ORDER BY datetime(created_at) ASC, rowid ASC');
      while (stmt.step()) list.push(rowToApproval(stmt.getAsObject()));
      stmt.free();
    } else {
      // 只返回某项目的子条目
      const stmt = db.prepare('SELECT * FROM approvals WHERE parent_id = ? ORDER BY datetime(created_at) ASC, rowid ASC');
      while (stmt.step()) list.push(rowToApproval(stmt.getAsObject()));
      stmt.free();
    }
    res.json({ approvals: list });
  } catch (error) {
    console.error('获取审批列表失败:', error);
    res.status(500).json({ error: '获取审批列表失败' });
  }
});

// 导出全部项目台账为 xlsx（仅项目信息与附件清单，不含文件本体）
router.get('/export', authenticateToken, (req, res) => {
  let buildXlsx;
  try { ({ buildXlsx } = require('../utils/xlsx-lite')); }
  catch (e) {
    console.error('xlsx-lite 不可用:', e);
    return res.status(500).json({ error: '导出组件不可用' });
  }
  try {
    const db = getDb();
    const stmt = db.prepare('SELECT * FROM approvals ORDER BY datetime(created_at) ASC, rowid ASC');
    const list = [];
    while (stmt.step()) list.push(rowToApproval(stmt.getAsObject()));
    stmt.free();

    // 账号 id -> 名称（创建者/最新制作者名）
    const nameMap = {};
    try {
      const us = db.prepare('SELECT id, username, display_name FROM users');
      while (us.step()) {
        const u = us.getAsObject();
        nameMap[u.id] = String(u.display_name || u.username || '');
      }
      us.free();
    } catch (e) {}

    const statusLabel = { pending: '待审', approved: '通过', rejected: '驳回' };
    const fmtTime = (s) => String(s || '').replace('T', ' ').slice(0, 19);

    const header = ['序号', '项目名称', '制作者', '任务状态', '审批备注', '附件数量',
      '附件清单（仅文件名，文件本体不包含在表格内）', '项目文件夹路径', '创建者', '创建时间', '最后更新时间'];
    const rows = [header];
    list.forEach(function (a, i) {
      const files = Array.isArray(a.files) ? a.files : [];
      const fileNames = files.map(function (f, n) { return (n + 1) + '. ' + (f.name || '未命名'); }).join('\n');
      rows.push([
        i + 1,
        a.name || '',
        a.maker || '未指派',
        statusLabel[a.status] || a.status || '',
        a.reviewNote || '',
        files.length,
        fileNames,
        a.projectPath || '',
        (a.creatorId && nameMap[a.creatorId]) || '',
        fmtTime(a.createdAt),
        fmtTime(a.updatedAt)
      ]);
    });

    const buf = buildXlsx(rows, [6, 24, 14, 10, 34, 8, 46, 50, 12, 20, 20], '项目审批台账');
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = '' + now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) +
      '-' + pad(now.getHours()) + pad(now.getMinutes());
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent('项目审批台账-' + stamp + '.xlsx'));
    res.send(buf);
  } catch (error) {
    console.error('导出台账失败:', error);
    res.status(500).json({ error: '导出失败：' + error.message });
  }
});

// 新建：
// - 根项目：在 projectsRoot 下按项目名新建文件夹
// - 子项目：在父项目文件夹内按子项目名新建子文件夹（不依赖根目录配置，不在根目录产生孤儿文件夹）
router.post('/', authenticateToken, (req, res) => {
  let createdDir = '';
  try {
    const name = String(req.body.name || '').trim();
    if (!name) return res.status(400).json({ error: '项目名称不能为空' });

    // 制作者必须来自已存在的账号；makerId 为空表示暂不指派
    let makerId = '';
    let maker = '';
    if (req.body.makerId !== undefined && String(req.body.makerId).trim()) {
      const m = resolveMaker(getDb(), String(req.body.makerId));
      if (!m) return res.status(400).json({ error: '指派的账号不存在，请从列表中选择' });
      makerId = m.id; maker = m.name;
    } else {
      maker = String(req.body.maker || '').trim(); // 兼容旧客户端手填
    }

    const db = getDb();
    const parentId = req.body.parentId || req.body.parent_id || null;

    // 建文件夹（先建目录再写库，失败整体失败；写库失败时回滚刚创建的空目录）
    let finalDir = '';
    try {
      if (parentId) {
        // 子项目：文件夹建在父项目文件夹内；父目录缺失（旧数据）时自动补建
        const parentRow = getApprovalRow(db, parentId);
        if (!parentRow) return res.status(400).json({ error: '父项目不存在，请刷新列表后重试' });
        const parentDir = ensureRowFolder(db, parentRow);
        finalDir = uniquePath(parentDir, sanitizeFolderName(name));
        fs.mkdirSync(finalDir, { recursive: true });
      } else {
        // 根项目：在根目录下新建项目文件夹
        const root = getProjectsRoot();
        if (!root) return res.status(400).json({ error: '尚未设置项目文件根目录，请先选择项目存放路径' });
        fs.mkdirSync(root, { recursive: true });
        finalDir = uniquePath(root, sanitizeFolderName(name));
        fs.mkdirSync(finalDir, { recursive: true });
      }
      createdDir = finalDir;
    } catch (e) {
      console.error('项目文件夹创建失败:', e);
      return res.status(500).json({ error: '项目文件夹创建失败，请检查项目路径是否可写：' + e.message });
    }

    // 自动生成 code：取当前最大 rowid + 1
    const nextCodeVal = nextCode(db);
    const id = uuidv4();
    db.run('INSERT INTO approvals (id, code, name, maker, maker_id, status, review_note, files, creator_id, project_path, parent_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, nextCodeVal, name, maker, makerId, 'pending', '', '[]', req.user.id, finalDir, parentId]);
    saveDatabase();
    broadcast({ type: 'approval:changed' });
    res.json({ success: true, approval: rowToApproval(getApprovalRow(db, id)) });
  } catch (error) {
    // 写库失败：回滚本次新建的空文件夹（非空则保留，避免误删用户文件）
    if (createdDir) { try { fs.rmSync(createdDir, { recursive: false, force: true }); } catch (e) {} }
    console.error('创建审批失败:', error);
    res.status(500).json({ error: '创建审批失败' });
  }
});

// 批量新建子项目：body { parentId, names: string[] }
// - 仅支持子项目（必须挂在某个根项目下）；权限与单条创建一致（管理员或父项目创建者）
// - 同批名称自动去空白/去重；与磁盘已有文件夹重名时自动加 (2)(3) 序号
// - 单条失败不影响其余条目，返回 created / failed 明细；全部完成后一次性落库并广播
router.post('/batch', authenticateToken, (req, res) => {
  try {
    const parentId = req.body.parentId || req.body.parent_id || null;
    if (!parentId) {
      return res.status(400).json({ error: '批量创建仅支持子项目，请在项目详情页内使用' });
    }
    const rawNames = Array.isArray(req.body.names) ? req.body.names : null;
    if (!rawNames) return res.status(400).json({ error: '缺少名称列表 names' });

    // 清洗 + 去重（Windows 文件夹大小写不敏感，按小写去重）
    const names = [];
    const seen = new Set();
    for (const item of rawNames) {
      const nm = String(item == null ? '' : item).trim();
      if (!nm) continue;
      if (nm.length > 120) continue;
      const key = nm.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      names.push(nm);
    }
    if (!names.length) return res.status(400).json({ error: '没有可创建的有效名称' });
    if (names.length > 1000) return res.status(400).json({ error: '单次最多批量创建 1000 个子项目' });

    const db = getDb();
    const parentRow = getApprovalRow(db, parentId);
    if (!parentRow) return res.status(400).json({ error: '父项目不存在，请刷新列表后重试' });
    if (!canEdit(req, parentRow)) {
      return res.status(403).json({ error: '只有创建者或管理员可以批量添加子项目' });
    }

    // 先确保父目录存在（根目录未配置/磁盘不可写时提前失败，一条都不会创建）
    const parentDir = ensureRowFolder(db, parentRow);

    const created = [];
    const failed = [];
    for (const name of names) {
      try {
        const r = insertChild(db, parentRow, parentDir, name, req.user.id);
        created.push({ id: r.id, name });
      } catch (e) {
        failed.push({ name, error: String((e && e.message) || '创建失败') });
      }
    }

    if (created.length) {
      saveDatabase();
      broadcast({ type: 'approval:changed' });
    }
    res.json({
      success: true,
      total: names.length,
      createdCount: created.length,
      failedCount: failed.length,
      created,
      failed
    });
  } catch (error) {
    console.error('批量创建子项目失败:', error);
    res.status(500).json({ error: '批量创建失败：' + (error.message || '') });
  }
});

// 更新（名称/制作者/状态/审批备注）
router.put('/:id', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;
    const db = getDb();
    const row = getApprovalRow(db, id);
    if (!row) return res.status(404).json({ error: '审批条目不存在' });

    // 字段级权限：名称/制作者仅管理员或创建者；任务状态需「项目审批」权限；审批备注需「项目审核」权限
    const wantsMeta = req.body.name !== undefined ||
      req.body.makerId !== undefined || req.body.maker !== undefined;
    const wantsStatus = req.body.status !== undefined;
    const wantsNote = req.body.reviewNote !== undefined;
    if (wantsMeta && !canEdit(req, row)) {
      return res.status(403).json({ error: '项目名称与制作者只有创建者或管理员可以修改' });
    }
    if (wantsStatus && !canReview(req, row)) {
      return res.status(403).json({ error: '修改任务状态（通过 / 驳回）需要「项目审批」权限' });
    }
    if (wantsNote && !canWriteNote(req, row)) {
      return res.status(403).json({ error: '填写 / 编辑审批备注需要「项目审核」权限' });
    }

    const fields = [];
    const params = [];
    let newName = null;
    if (req.body.name !== undefined) {
      newName = String(req.body.name).trim();
      if (!newName) return res.status(400).json({ error: '项目名称不能为空' });
      fields.push('name = ?'); params.push(newName);
    }
    if (req.body.makerId !== undefined) {
      const mid = String(req.body.makerId || '').trim();
      if (mid) {
        const m = resolveMaker(db, mid);
        if (!m) return res.status(400).json({ error: '指派的账号不存在，请从列表中选择' });
        fields.push('maker_id = ?'); params.push(m.id);
        fields.push('maker = ?'); params.push(m.name);
      } else {
        // 空值 = 取消指派
        fields.push('maker_id = ?'); params.push('');
        fields.push('maker = ?'); params.push('');
      }
    } else if (req.body.maker !== undefined) {
      fields.push('maker = ?'); params.push(String(req.body.maker).trim());
    }
    if (req.body.status !== undefined) {
      if (!STATUSES.includes(req.body.status)) return res.status(400).json({ error: '无效的任务状态' });
      fields.push('status = ?'); params.push(req.body.status);
    }
    if (req.body.reviewNote !== undefined) { fields.push('review_note = ?'); params.push(String(req.body.reviewNote)); }

    // 改名时同步重命名磁盘文件夹（失败不阻断，保留旧路径快照）
    if (newName && newName !== String(row.name || '').trim()) {
      try {
        const moved = renameProjectFolder(row, newName);
        if (moved) { fields.push('project_path = ?'); params.push(moved); }
      } catch (e) {
        console.warn('项目文件夹重命名失败（不影响保存）:', e.message);
      }
    }

    if (!fields.length) return res.status(400).json({ error: '没有要更新的字段' });

    fields.push("updated_at = datetime('now')");
    params.push(id);
    db.run(`UPDATE approvals SET ${fields.join(', ')} WHERE id = ?`, params);
    saveDatabase();
    broadcast({ type: 'approval:changed' });
    res.json({ success: true, approval: rowToApproval(getApprovalRow(db, id)) });
  } catch (error) {
    console.error('更新审批失败:', error);
    res.status(500).json({ error: '更新审批失败' });
  }
});

// 删除（仅清理旧版内部附件目录；用户可见的项目文件夹保留，不做删除）
router.delete('/:id', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;
    const db = getDb();
    const row = getApprovalRow(db, id);
    if (!row) return res.status(404).json({ error: '审批条目不存在' });
    if (!canEdit(req, row)) return res.status(403).json({ error: '只有创建者或管理员可以删除' });

    try { fs.rmSync(path.join(FILES_DIR, id), { recursive: true, force: true }); } catch (e) {}
    db.run('DELETE FROM approvals WHERE id = ?', [id]);
    saveDatabase();
    broadcast({ type: 'approval:changed' });
    res.json({ success: true, keptPath: row.project_path || '' });
  } catch (error) {
    console.error('删除审批失败:', error);
    res.status(500).json({ error: '删除审批失败' });
  }
});

/* ---------------- 附件 ---------------- */

// 上传附件：以原始文件名直接写入项目文件夹
router.post('/:id/upload', authenticateToken, express.raw({ type: '*/*', limit: '500mb' }), (req, res) => {
  try {
    const { id } = req.params;
    if (!SAFE_ID.test(id)) return res.status(400).json({ error: '无效的 ID' });
    const db = getDb();
    const row = getApprovalRow(db, id);
    if (!row) return res.status(404).json({ error: '审批条目不存在' });
    if (!canManageFiles(req, row)) return res.status(403).json({ error: '只有创建者、制作者或管理员可以上传' });

    const buf = req.body;
    if (!buf || !buf.length) return res.status(400).json({ error: '文件内容为空' });
    const fileName = String(req.query.name || '未命名文件').slice(0, 200);
    const fileType = String(req.query.type || 'application/octet-stream').slice(0, 100);

    let dir;
    try {
      dir = ensureRowFolder(db, row);
    } catch (e) {
      console.error('项目文件夹不可用:', e);
      return res.status(500).json({ error: '项目文件夹不可用，请检查项目路径：' + e.message });
    }

    const diskName = path.basename(uniquePath(dir, sanitizeFileName(fileName)));
    const fullPath = path.join(dir, diskName);
    if (!isInsideDir(dir, fullPath)) return res.status(400).json({ error: '非法文件名' });
    fs.writeFileSync(fullPath, buf);

    let files = [];
    try { files = JSON.parse(row.files || '[]'); } catch (e) {}
    const fileId = uuidv4();
    const meta = {
      id: fileId,
      name: fileName,
      diskName,
      size: buf.length,
      type: fileType,
      uploadedAt: new Date().toISOString(),
      uploaderId: req.user.id || '',
      uploaderName: String(req.user.display_name || req.user.username || '')
    };
    files.push(meta);
    db.run("UPDATE approvals SET files = ?, updated_at = datetime('now') WHERE id = ?", [JSON.stringify(files), id]);
    saveDatabase();
    broadcast({ type: 'approval:changed' });
    res.json({ success: true, file: meta, approval: rowToApproval(getApprovalRow(db, id)) });
  } catch (error) {
    console.error('上传附件失败:', error);
    res.status(500).json({ error: error.message || '上传附件失败' });
  }
});

// 删除附件（项目文件夹中的实体文件同步删除）
router.delete('/:id/files/:fileId', authenticateToken, (req, res) => {
  try {
    const { id, fileId } = req.params;
    if (!SAFE_ID.test(id) || !SAFE_ID.test(fileId)) return res.status(400).json({ error: '无效的 ID' });
    const db = getDb();
    const row = getApprovalRow(db, id);
    if (!row) return res.status(404).json({ error: '审批条目不存在' });
    if (!canManageFiles(req, row)) return res.status(403).json({ error: '只有创建者、制作者或管理员可以删除附件' });

    let files = [];
    try { files = JSON.parse(row.files || '[]'); } catch (e) {}
    const target = files.find((f) => f.id === fileId);
    if (!target) return res.status(404).json({ error: '附件不存在' });

    try { fs.unlinkSync(fileDiskPath(row, target)); } catch (e) {}
    files = files.filter((f) => f.id !== fileId);
    db.run("UPDATE approvals SET files = ?, updated_at = datetime('now') WHERE id = ?", [JSON.stringify(files), id]);
    saveDatabase();
    broadcast({ type: 'approval:changed' });
    res.json({ success: true, approval: rowToApproval(getApprovalRow(db, id)) });
  } catch (error) {
    console.error('删除附件失败:', error);
    res.status(500).json({ error: '删除附件失败' });
  }
});

// 在资源管理器中打开项目文件夹（管理员/创建者/制作者）
router.post('/:id/open-folder', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    if (!SAFE_ID.test(id)) return res.status(400).json({ error: '无效的 ID' });
    const row = getApprovalRow(getDb(), id);
    if (!row) return res.status(404).json({ error: '审批条目不存在' });
    if (!canManageFiles(req, row)) return res.status(403).json({ error: '无权打开该项目文件夹' });
    if (!electronMod || !electronMod.shell) return res.status(400).json({ error: '当前服务器环境不支持打开目录' });

    const dir = ensureRowFolder(getDb(), row);
    const err = await electronMod.shell.openPath(dir);
    if (err) return res.status(400).json({ error: '打开失败：' + err });
    res.json({ success: true, path: dir });
  } catch (error) {
    console.error('打开项目文件夹失败:', error);
    res.status(500).json({ error: '打开目录失败：' + error.message });
  }
});

// 下载/在线播放（video/audio/img 标签无法带 Authorization 头，token 走 query 校验）
// 校验与 HTTP 接口同等严格：签名有效 + 用户存在 + token_version 一致（改密后旧链接立即失效）
router.get('/:id/file/:fileId', (req, res) => {
  try {
    const { id, fileId } = req.params;
    if (!SAFE_ID.test(id) || !SAFE_ID.test(fileId)) return res.status(400).json({ error: '无效的 ID' });
    try {
      verifyTokenUser(String(req.query.token || ''));
    } catch (e) {
      return res.status(403).json({ error: e && e.code === 'TOKEN_VERSION_STALE' ? '登录状态已失效' : 'token无效' });
    }

    const db = getDb();
    const row = getApprovalRow(db, id);
    if (!row) return res.status(404).json({ error: '审批条目不存在' });
    let files = [];
    try { files = JSON.parse(row.files || '[]'); } catch (e) {}
    const meta = files.find((f) => f.id === fileId);
    if (!meta) return res.status(404).json({ error: '附件不存在' });

    const filePath = fileDiskPath(row, meta);
    if (!fs.existsSync(filePath)) return res.status(404).json({ error: '文件已丢失' });

    const inlineType = /^(video|audio|image)\//.test(meta.type || '');
    res.setHeader('Content-Type', meta.type || 'application/octet-stream');
    res.setHeader('Content-Disposition',
      (inlineType ? 'inline' : 'attachment') + "; filename*=UTF-8''" + encodeURIComponent(meta.name));
    fs.createReadStream(filePath).pipe(res);
  } catch (error) {
    console.error('下载附件失败:', error);
    res.status(500).json({ error: '下载附件失败' });
  }
});

module.exports = router;

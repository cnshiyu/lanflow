/**
 * 人员任务查看（工位看板）路由
 * 平面办公布局：每个工位可自定义摆放（pos_x/pos_y 为相对画布的百分比 0~100）
 * 字段：name 工位/人员名 · status 工作状态 · note 备注 · pos_x/pos_y 位置
 * 状态：working 工作中 · idle 闲置 · off 下班 · resigned 离职
 * 协作白板：所有登录用户可查看/编辑；删除仅管理员或创建者
 */
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb, saveDatabase } = require('../models/database');
const { authenticateToken } = require('../middleware/auth');
const { broadcast } = require('../ws');

const router = express.Router();

const STATUSES = ['working', 'idle', 'off', 'resigned'];
const ICONS = ['desk1', 'desk2', 'desk3', 'wall'];
const KINDS = ['station', 'wall'];
// 默认逻辑画布尺寸（与前端一致），实际尺寸可由 PUT /workstations/canvas 自定义并多端同步
const CANVAS_W = 2400;
const CANVAS_H = 1600;
const CANVAS_MIN = 800;
const CANVAS_MAX = 8000;
// 旋转 90° 后元素盒子原点可能为负 / 越界（图片绕盒中心旋转），预留充足坐标余量
const COORD_MARGIN = 2000;

// 画布尺寸存于 app_meta（ws_canvas_w / ws_canvas_h），未设置时回退默认
function getCanvasSize(db) {
  let w = CANVAS_W, h = CANVAS_H;
  try {
    const stmt = db.prepare("SELECT key, value FROM app_meta WHERE key IN ('ws_canvas_w', 'ws_canvas_h')");
    while (stmt.step()) {
      const r = stmt.getAsObject();
      const n = parseInt(r.value, 10);
      if (!isFinite(n)) continue;
      if (r.key === 'ws_canvas_w') w = n;
      else if (r.key === 'ws_canvas_h') h = n;
    }
    stmt.free();
  } catch (e) {}
  return { w, h };
}

function normCanvasDim(v, fallback) {
  const n = parseInt(v, 10);
  if (!isFinite(n)) return fallback;
  return Math.min(CANVAS_MAX, Math.max(CANVAS_MIN, n));
}

function clampPos(v, max) {
  const n = Number(v) || 0;
  // 允许负坐标（旋转后盒子原点）与一定越界余量，同时拦截异常值
  return Math.min(max + COORD_MARGIN, Math.max(-COORD_MARGIN, Math.round(n)));
}

// 角度归一化到 [0,360)
function normRotation(v) {
  let n = Number(v) || 0;
  n = n % 360;
  if (n < 0) n += 360;
  return Math.round(n);
}

// 等比缩放：40%~300%
function clampScale(v) {
  const n = Number(v);
  if (!isFinite(n) || n <= 0) return 1;
  return Math.min(3, Math.max(0.4, Math.round(n * 100) / 100));
}

// 墙壁沿长度方向拉伸：30%~400%
function clampStretch(v) {
  const n = Number(v);
  if (!isFinite(n) || n <= 0) return 1;
  return Math.min(4, Math.max(0.3, Math.round(n * 100) / 100));
}

function rowToStation(row) {
  return {
    id: row.id,
    name: row.name || '',
    status: row.status || 'idle',
    note: row.note || '',
    icon: row.icon || 'desk1',
    kind: row.kind || 'station',
    rotation: Number(row.rotation) || 0,
    scale: Number(row.scale) || 1,
    stretchY: Number(row.stretch_y) || 1,
    posX: Number(row.pos_x) || 0,
    posY: Number(row.pos_y) || 0,
    creatorId: row.creator_id || null,
    createdAt: row.created_at || '',
    updatedAt: row.updated_at || ''
  };
}

function getRow(db, id) {
  const stmt = db.prepare('SELECT * FROM workstations WHERE id = ?');
  stmt.bind([id]);
  const exists = stmt.step();
  const row = exists ? stmt.getAsObject() : null;
  stmt.free();
  return row;
}

// 列表（含当前画布尺寸，多端共享）
router.get('/', authenticateToken, (req, res) => {
  try {
    const db = getDb();
    const list = [];
    const stmt = db.prepare('SELECT * FROM workstations ORDER BY datetime(created_at) ASC, rowid ASC');
    while (stmt.step()) list.push(rowToStation(stmt.getAsObject()));
    stmt.free();
    res.json({ workstations: list, canvas: getCanvasSize(db) });
  } catch (error) {
    console.error('获取工位列表失败:', error);
    res.status(500).json({ error: '获取工位列表失败' });
  }
});

// 修改画布大小（任意登录成员可改，与白板协作一致；必须注册在 /:id 之前）
router.put('/canvas', authenticateToken, (req, res) => {
  try {
    const db = getDb();
    const cur = getCanvasSize(db);
    const w = normCanvasDim(req.body.width, cur.w);
    const h = normCanvasDim(req.body.height, cur.h);
    db.run("INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)", ['ws_canvas_w', String(w)]);
    db.run("INSERT OR REPLACE INTO app_meta (key, value) VALUES (?, ?)", ['ws_canvas_h', String(h)]);
    saveDatabase();
    broadcast({ type: 'workstation:changed' });
    res.json({ success: true, canvas: { w, h } });
  } catch (error) {
    console.error('画布尺寸保存失败:', error);
    res.status(500).json({ error: '画布尺寸保存失败' });
  }
});

// 清空全部工位和墙壁（仅管理员；危险操作，必须注册在 /:id 之前）
router.delete('/clear/all', authenticateToken, (req, res) => {
  try {
    if (req.user.role !== 'admin') {
      return res.status(403).json({ error: '只有管理员可以清空全部工位和墙壁' });
    }
    const db = getDb();
    const stmt = db.prepare('SELECT COUNT(*) AS n FROM workstations');
    stmt.step();
    const count = Number(stmt.getAsObject().n) || 0;
    stmt.free();
    db.run('DELETE FROM workstations');
    saveDatabase();
    broadcast({ type: 'workstation:changed' });
    res.json({ success: true, deleted: count });
  } catch (error) {
    console.error('清空工位失败:', error);
    res.status(500).json({ error: '清空工位失败' });
  }
});

// 新增工位
router.post('/', authenticateToken, (req, res) => {
  try {
    const kind = KINDS.includes(req.body.kind) ? req.body.kind : 'station';
    const name = String(req.body.name || '').trim().slice(0, 40) || (kind === 'wall' ? '墙壁' : '未命名工位');
    const status = STATUSES.includes(req.body.status) ? req.body.status : 'idle';
    const icon = ICONS.includes(req.body.icon) ? req.body.icon : 'desk1';
    const note = kind === 'wall' ? '' : String(req.body.note || '').slice(0, 500);
    const rotation = normRotation(req.body.rotation);
    // 墙壁只沿长度方向拉伸（stretchY），粗细恒定，scale 一律 1
    const scale = kind === 'wall' ? 1 : clampScale(req.body.scale);
    const stretchY = kind === 'wall' ? clampStretch(req.body.stretchY) : 1;
    const size = getCanvasSize(getDb());
    const posX = clampPos(req.body.posX, size.w);
    const posY = clampPos(req.body.posY, size.h);
    const id = uuidv4();
    getDb().run(
      'INSERT INTO workstations (id, name, status, note, icon, kind, rotation, scale, stretch_y, pos_x, pos_y, creator_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, name, status, note, icon, kind, rotation, scale, stretchY, posX, posY, req.user.id]
    );
    saveDatabase();
    broadcast({ type: 'workstation:changed' });
    res.json({ success: true, workstation: rowToStation(getRow(getDb(), id)) });
  } catch (error) {
    console.error('新增工位失败:', error);
    res.status(500).json({ error: '新增工位失败' });
  }
});

// 更新工位（名称/状态/备注/位置）
router.put('/:id', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;
    const db = getDb();
    const row = getRow(db, id);
    if (!row) return res.status(404).json({ error: '工位不存在' });

    const fields = [];
    const params = [];
    if (req.body.name !== undefined) {
      const name = String(req.body.name).trim().slice(0, 40);
      if (!name) return res.status(400).json({ error: '工位名称不能为空' });
      fields.push('name = ?'); params.push(name);
    }
    if (req.body.status !== undefined) {
      if (!STATUSES.includes(req.body.status)) return res.status(400).json({ error: '无效的工作状态' });
      fields.push('status = ?'); params.push(req.body.status);
    }
    if (req.body.note !== undefined) {
      fields.push('note = ?'); params.push(String(req.body.note).slice(0, 500));
    }
    if (req.body.icon !== undefined) {
      if (!ICONS.includes(req.body.icon)) return res.status(400).json({ error: '无效的工位图片' });
      fields.push('icon = ?'); params.push(req.body.icon);
    }
    if (req.body.rotation !== undefined) {
      fields.push('rotation = ?'); params.push(normRotation(req.body.rotation));
    }
    const isWall = row.kind === 'wall';
    if (req.body.scale !== undefined) {
      // 墙壁粗细恒定，任何 scale 都归一为 1
      fields.push('scale = ?'); params.push(isWall ? 1 : clampScale(req.body.scale));
    }
    if (req.body.stretchY !== undefined) {
      fields.push('stretch_y = ?'); params.push(isWall ? clampStretch(req.body.stretchY) : 1);
    }
    const size = getCanvasSize(db);
    if (req.body.posX !== undefined) {
      fields.push('pos_x = ?');
      params.push(clampPos(req.body.posX, size.w));
    }
    if (req.body.posY !== undefined) {
      fields.push('pos_y = ?');
      params.push(clampPos(req.body.posY, size.h));
    }
    if (!fields.length) return res.json({ success: true, workstation: rowToStation(row) });

    fields.push("updated_at = datetime('now')");
    params.push(id);
    db.run(`UPDATE workstations SET ${fields.join(', ')} WHERE id = ?`, params);
    saveDatabase();
    broadcast({ type: 'workstation:changed' });
    res.json({ success: true, workstation: rowToStation(getRow(db, id)) });
  } catch (error) {
    console.error('更新工位失败:', error);
    res.status(500).json({ error: '更新工位失败' });
  }
});

// 删除工位（仅管理员或创建者）
router.delete('/:id', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;
    const db = getDb();
    const row = getRow(db, id);
    if (!row) return res.status(404).json({ error: '工位不存在' });
    if (req.user.role !== 'admin' && row.creator_id !== req.user.id) {
      return res.status(403).json({ error: '只有管理员或创建者可以删除该工位' });
    }
    db.run('DELETE FROM workstations WHERE id = ?', [id]);
    saveDatabase();
    broadcast({ type: 'workstation:changed' });
    res.json({ success: true });
  } catch (error) {
    console.error('删除工位失败:', error);
    res.status(500).json({ error: '删除工位失败' });
  }
});

module.exports = router;

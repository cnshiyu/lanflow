/**
 * 共享排期路由
 * - 读取：所有登录用户可见（全员共享）
 * - 写入：管理员 或 被授予「可编辑排期」权限的用户（在账户管理-用户列表中按人授予）
 * - 写操作成功后广播 schedule:changed
 */
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb, saveDatabase } = require('../models/database');
const { authenticateToken } = require('../middleware/auth');
const { broadcast } = require('../ws');

const router = express.Router();

// 排期编辑权限：admin 或用户级权限位 can_edit_schedule=1
function canEditSchedule(user) {
  if (user.role === 'admin') return true;
  return Number(user.can_edit_schedule) === 1;
}

// snake_case 行 -> camelCase（与前端 ganttData 字段一致）
function toClientSchedule(row) {
  return {
    id: row.id,
    project: row.project || '',
    name: row.name,
    startDate: row.start_date || '',
    endDate: row.end_date || '',
    status: row.status || 'todo',
    departmentId: row.department_id || null,
    departmentName: row.department_name || '',
    createdBy: row.created_by || null,
    creatorName: row.creator_name || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

const SELECT_SQL = `
  SELECT s.*, d.name as department_name, u.display_name as creator_name
  FROM schedules s
  LEFT JOIN departments d ON s.department_id = d.id
  LEFT JOIN users u ON s.created_by = u.id
`;

// 排期列表（全员可见）
router.get('/', authenticateToken, (req, res) => {
  try {
    const db = getDb();
    const stmt = db.prepare(SELECT_SQL + ' ORDER BY s.start_date');
    const schedules = [];
    while (stmt.step()) schedules.push(toClientSchedule(stmt.getAsObject()));
    stmt.free();
    res.json({ schedules, canEdit: canEditSchedule(req.user) });
  } catch (error) {
    console.error('获取排期失败:', error);
    res.status(500).json({ error: '获取排期失败' });
  }
});

// 新增排期
router.post('/', authenticateToken, (req, res) => {
  try {
    if (!canEditSchedule(req.user)) {
      return res.status(403).json({ error: '需要「可编辑排期」权限（请联系管理员在账户管理中开通）' });
    }
    const { project, name, startDate, endDate, status, departmentId } = req.body;
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: '排期名称不能为空' });
    }
    const db = getDb();
    const id = uuidv4();
    db.run(
      'INSERT INTO schedules (id, project, name, start_date, end_date, status, department_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [id, project || '', String(name).trim(), startDate || null, endDate || null, status || 'todo', departmentId || null, req.user.id]
    );
    saveDatabase();

    const stmt = db.prepare(SELECT_SQL + ' WHERE s.id = ?');
    stmt.bind([id]);
    stmt.step();
    const schedule = toClientSchedule(stmt.getAsObject());
    stmt.free();

    broadcast({ type: 'schedule:changed', action: 'create', schedule });
    res.json({ success: true, schedule });
  } catch (error) {
    console.error('创建排期失败:', error);
    res.status(500).json({ error: '创建排期失败' });
  }
});

// 更新排期
router.put('/:id', authenticateToken, (req, res) => {
  try {
    if (!canEditSchedule(req.user)) {
      return res.status(403).json({ error: '需要「可编辑排期」权限（请联系管理员在账户管理中开通）' });
    }
    const { id } = req.params;
    const db = getDb();
    const check = db.prepare('SELECT id FROM schedules WHERE id = ?');
    check.bind([id]);
    if (!check.step()) { check.free(); return res.status(404).json({ error: '排期不存在' }); }
    check.free();

    const fields = [];
    const values = [];
    const updates = req.body || {};
    if (updates.project !== undefined) { fields.push('project = ?'); values.push(updates.project); }
    if (updates.name !== undefined) { fields.push('name = ?'); values.push(String(updates.name).trim()); }
    if (updates.startDate !== undefined) { fields.push('start_date = ?'); values.push(updates.startDate); }
    if (updates.endDate !== undefined) { fields.push('end_date = ?'); values.push(updates.endDate); }
    if (updates.status !== undefined) { fields.push('status = ?'); values.push(updates.status); }
    if (updates.departmentId !== undefined) { fields.push('department_id = ?'); values.push(updates.departmentId || null); }
    if (fields.length === 0) return res.status(400).json({ error: '没有要更新的字段' });

    fields.push("updated_at = datetime('now')");
    values.push(id);
    db.run(`UPDATE schedules SET ${fields.join(', ')} WHERE id = ?`, values);
    saveDatabase();

    const stmt = db.prepare(SELECT_SQL + ' WHERE s.id = ?');
    stmt.bind([id]);
    stmt.step();
    const schedule = toClientSchedule(stmt.getAsObject());
    stmt.free();

    broadcast({ type: 'schedule:changed', action: 'update', schedule });
    res.json({ success: true, schedule });
  } catch (error) {
    console.error('更新排期失败:', error);
    res.status(500).json({ error: '更新排期失败' });
  }
});

// 删除排期
router.delete('/:id', authenticateToken, (req, res) => {
  try {
    if (!canEditSchedule(req.user)) {
      return res.status(403).json({ error: '需要「可编辑排期」权限（请联系管理员在账户管理中开通）' });
    }
    const { id } = req.params;
    const db = getDb();
    const check = db.prepare('SELECT id FROM schedules WHERE id = ?');
    check.bind([id]);
    if (!check.step()) { check.free(); return res.status(404).json({ error: '排期不存在' }); }
    check.free();

    db.run('DELETE FROM schedules WHERE id = ?', [id]);
    saveDatabase();
    broadcast({ type: 'schedule:changed', action: 'delete', schedule: { id } });
    res.json({ success: true });
  } catch (error) {
    console.error('删除排期失败:', error);
    res.status(500).json({ error: '删除排期失败' });
  }
});

module.exports = router;

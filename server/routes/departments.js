/**
 * 部门管理路由
 * - 管理员：增删改部门、设置排期编辑权限位（schedule_edit）
 * - 登录用户：部门列表（账号管理页/管理面板使用）
 */
const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { getDb, saveDatabase } = require('../models/database');
const { authenticateToken, requireAdmin } = require('../middleware/auth');
const { broadcast } = require('../ws');

const router = express.Router();

// 部门列表（含成员数）
router.get('/', authenticateToken, (req, res) => {
  try {
    const db = getDb();
    const stmt = db.prepare(`
      SELECT d.*, (SELECT COUNT(*) FROM users u WHERE u.department_id = d.id) as member_count
      FROM departments d ORDER BY d.created_at
    `);
    const departments = [];
    while (stmt.step()) departments.push(stmt.getAsObject());
    stmt.free();
    res.json({ departments });
  } catch (error) {
    console.error('获取部门列表失败:', error);
    res.status(500).json({ error: '获取部门列表失败' });
  }
});

// 创建部门（管理员）
router.post('/', authenticateToken, requireAdmin, (req, res) => {
  try {
    const { name, scheduleEdit } = req.body;
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: '部门名称不能为空' });
    }
    const db = getDb();
    const check = db.prepare('SELECT id FROM departments WHERE name = ?');
    check.bind([String(name).trim()]);
    if (check.step()) { check.free(); return res.status(400).json({ error: '部门已存在' }); }
    check.free();

    const id = uuidv4();
    db.run('INSERT INTO departments (id, name, schedule_edit) VALUES (?, ?, ?)',
      [id, String(name).trim(), scheduleEdit ? 1 : 0]);
    saveDatabase();
    broadcast({ type: 'departments:changed' });
    res.json({ success: true, department: { id, name: String(name).trim(), schedule_edit: scheduleEdit ? 1 : 0, member_count: 0 } });
  } catch (error) {
    console.error('创建部门失败:', error);
    res.status(500).json({ error: '创建部门失败' });
  }
});

// 更新部门（管理员）：改名 / 切换排期编辑权限
router.put('/:id', authenticateToken, requireAdmin, (req, res) => {
  try {
    const { id } = req.params;
    const { name, scheduleEdit } = req.body;
    const db = getDb();
    const check = db.prepare('SELECT * FROM departments WHERE id = ?');
    check.bind([id]);
    if (!check.step()) { check.free(); return res.status(404).json({ error: '部门不存在' }); }
    check.free();

    if (name !== undefined) {
      if (!String(name).trim()) return res.status(400).json({ error: '部门名称不能为空' });
      db.run('UPDATE departments SET name = ? WHERE id = ?', [String(name).trim(), id]);
    }
    if (scheduleEdit !== undefined) {
      db.run('UPDATE departments SET schedule_edit = ? WHERE id = ?', [scheduleEdit ? 1 : 0, id]);
    }
    saveDatabase();
    broadcast({ type: 'departments:changed' });
    res.json({ success: true });
  } catch (error) {
    console.error('更新部门失败:', error);
    res.status(500).json({ error: '更新部门失败' });
  }
});

// 删除部门（管理员）：成员与排期的归属置空
router.delete('/:id', authenticateToken, requireAdmin, (req, res) => {
  try {
    const { id } = req.params;
    const db = getDb();
    const check = db.prepare('SELECT id FROM departments WHERE id = ?');
    check.bind([id]);
    if (!check.step()) { check.free(); return res.status(404).json({ error: '部门不存在' }); }
    check.free();

    db.run('UPDATE users SET department_id = NULL WHERE department_id = ?', [id]);
    db.run('UPDATE schedules SET department_id = NULL WHERE department_id = ?', [id]);
    db.run('DELETE FROM departments WHERE id = ?', [id]);
    saveDatabase();
    broadcast({ type: 'departments:changed' });
    res.json({ success: true });
  } catch (error) {
    console.error('删除部门失败:', error);
    res.status(500).json({ error: '删除部门失败' });
  }
});

module.exports = router;

const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { getDb, saveDatabase } = require('../models/database');
const { authenticateToken } = require('../middleware/auth');

router.get('/', authenticateToken, (req, res) => {
  try {
    const db = getDb();
    const stmt = db.prepare('SELECT * FROM tags ORDER BY name');
    const tags = [];
    while (stmt.step()) { tags.push(stmt.getAsObject()); }
    stmt.free();
    res.json({ tags });
  } catch (error) { res.status(500).json({ error: '获取标签失败' }); }
});

router.post('/', authenticateToken, (req, res) => {
  try {
    const { name, color } = req.body;
    if (!name) return res.status(400).json({ error: '标签名称不能为空' });
    const db = getDb();
    const checkStmt = db.prepare('SELECT id FROM tags WHERE name = ?');
    checkStmt.bind([name]);
    if (checkStmt.step()) { checkStmt.free(); return res.status(400).json({ error: '标签已存在' }); }
    checkStmt.free();
    const id = uuidv4();
    db.run('INSERT INTO tags (id, name, color, created_by) VALUES (?, ?, ?, ?)', [id, name, color || '#1677ff', req.user.id]);
    saveDatabase();
    res.json({ success: true, tag: { id, name, color: color || '#1677ff' } });
  } catch (error) { res.status(500).json({ error: '创建标签失败' }); }
});

router.delete('/:id', authenticateToken, (req, res) => {
  try {
    const db = getDb();
    db.run('DELETE FROM tags WHERE id = ?', [req.params.id]);
    db.run('DELETE FROM task_tags WHERE tag_id = ?', [req.params.id]);
    saveDatabase();
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: '删除标签失败' }); }
});

module.exports = router;

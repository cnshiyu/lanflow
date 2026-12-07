const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { getDb, saveDatabase } = require('../models/database');
const { authenticateToken } = require('../middleware/auth');

router.get('/task/:taskId', authenticateToken, (req, res) => {
  try {
    const db = getDb();
    const stmt = db.prepare('SELECT c.*, u.display_name as user_name FROM comments c LEFT JOIN users u ON c.user_id = u.id WHERE c.task_id = ? ORDER BY c.created_at DESC');
    stmt.bind([req.params.taskId]);
    const comments = [];
    while (stmt.step()) { comments.push(stmt.getAsObject()); }
    stmt.free();
    res.json({ comments });
  } catch (error) { res.status(500).json({ error: '获取评论失败' }); }
});

router.post('/', authenticateToken, (req, res) => {
  try {
    const { taskId, content } = req.body;
    if (!taskId || !content) return res.status(400).json({ error: '任务ID和内容不能为空' });
    const db = getDb();
    const id = uuidv4();
    db.run('INSERT INTO comments (id, task_id, user_id, content) VALUES (?, ?, ?, ?)', [id, taskId, req.user.id, content]);
    saveDatabase();
    res.json({ success: true, comment: { id, task_id: taskId, user_id: req.user.id, content, user_name: req.user.display_name } });
  } catch (error) { res.status(500).json({ error: '添加评论失败' }); }
});

router.delete('/:id', authenticateToken, (req, res) => {
  try {
    const db = getDb();
    db.run('DELETE FROM comments WHERE id = ?', [req.params.id]);
    saveDatabase();
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: '删除评论失败' }); }
});

module.exports = router;

const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { getDb, saveDatabase } = require('../models/database');
const { authenticateToken } = require('../middleware/auth');

router.get('/', authenticateToken, (req, res) => {
  try {
    const db = getDb();
    let query = 'SELECT r.*, t.title as task_title FROM reminders r LEFT JOIN tasks t ON r.task_id = t.id WHERE r.user_id = ?';
    const params = [req.user.id];
    if (req.query.unreadOnly === 'true') { query += ' AND r.is_read = 0'; }
    query += ' ORDER BY r.created_at DESC';
    const stmt = db.prepare(query);
    stmt.bind(params);
    const reminders = [];
    while (stmt.step()) { reminders.push(stmt.getAsObject()); }
    stmt.free();
    res.json({ reminders });
  } catch (error) { res.status(500).json({ error: '获取提醒失败' }); }
});

router.post('/', authenticateToken, (req, res) => {
  try {
    const { taskId, remindAt } = req.body;
    const db = getDb();
    const id = uuidv4();
    db.run('INSERT INTO reminders (id, task_id, user_id, remind_at) VALUES (?, ?, ?, ?)', [id, taskId, req.user.id, remindAt]);
    saveDatabase();
    res.json({ success: true, id });
  } catch (error) { res.status(500).json({ error: '创建提醒失败' }); }
});

router.put('/read-all', authenticateToken, (req, res) => {
  try {
    const db = getDb();
    db.run('UPDATE reminders SET is_read = 1 WHERE user_id = ?', [req.user.id]);
    saveDatabase();
    res.json({ success: true });
  } catch (error) { res.status(500).json({ error: '操作失败' }); }
});

router.get('/unread-count', authenticateToken, (req, res) => {
  try {
    const db = getDb();
    const stmt = db.prepare('SELECT COUNT(*) as count FROM reminders WHERE user_id = ? AND is_read = 0');
    stmt.bind([req.user.id]);
    stmt.step();
    const { count } = stmt.getAsObject();
    stmt.free();
    res.json({ count });
  } catch (error) { res.status(500).json({ error: '获取数量失败' }); }
});

module.exports = router;

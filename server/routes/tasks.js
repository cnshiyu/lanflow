const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { getDb, saveDatabase } = require('../models/database');
const { authenticateToken } = require('../middleware/auth');
const { broadcast, sendToUser } = require('../ws');

// snake_case 数据行 -> 前端 camelCase 字段（双字段保留，兼容旧逻辑）
function toClientTask(row) {
  if (!row) return row;
  const task = {
    ...row,
    note: row.content || '',
    dueDate: row.due_date || null,
    projectId: row.project_id || null,
    creatorId: row.creator_id || null,
    assigneeId: row.assignee_id || null,
    creatorName: row.creator_name || '',
    assigneeName: row.assignee_name || '',
    // 任务归属部门：优先取负责人所在部门，未指派时取创建人所在部门
    ownerDepartmentId: row.owner_department_id || null,
    ownerDepartmentName: row.owner_department_name || '',
    repeatType: row.repeat_type || 'none',
    repeatDay: row.repeat_day || null
  };
  return task;
}

// 任务列表基础查询：附带创建人/负责人姓名与归属部门
const TASK_SELECT = `SELECT t.*, u1.display_name as creator_name, u2.display_name as assignee_name,
       COALESCE(u2.department_id, u1.department_id) as owner_department_id,
       COALESCE(d2.name, d1.name) as owner_department_name
       FROM tasks t
       LEFT JOIN users u1 ON t.creator_id = u1.id
       LEFT JOIN users u2 ON t.assignee_id = u2.id
       LEFT JOIN departments d1 ON u1.department_id = d1.id
       LEFT JOIN departments d2 ON u2.department_id = d2.id`;

// 可见范围：所有登录用户均可查看全部部门的任务（前端按部门/负责人筛选）
// 写操作鉴权（修改 / 删除 / 状态流转共用）：
// - 超级管理员（admin 且未分配部门）：全部
// - 部门管理员（admin 且有所属部门）：本部门成员创建或负责的任务，以及与自己相关的任务
// - 成员：仅分配给自己的任务；未指派的任务仅创建者本人可改
function userDepartmentIs(db, userId, deptId) {
  if (!userId) return false;
  const stmt = db.prepare('SELECT 1 FROM users WHERE id = ? AND department_id = ?');
  stmt.bind([userId, deptId]);
  const ok = stmt.step();
  stmt.free();
  return ok;
}
function canModifyTask(db, user, task) {
  if (user.role === 'admin' && !user.department_id) return true;
  if (task.assignee_id === user.id) return true;
  if (!task.assignee_id && task.creator_id === user.id) return true;
  if (user.role === 'admin' && user.department_id) {
    return userDepartmentIs(db, task.creator_id, user.department_id)
      || userDepartmentIs(db, task.assignee_id, user.department_id);
  }
  return false;
}

// 广播任务变更
function notifyTaskChange(type, task, actorUser) {
  broadcast({ type, task });
  // 定向通知被分配人（排除操作者本人）
  if (task && task.assignee_id && actorUser && task.assignee_id !== actorUser.id) {
    sendToUser(task.assignee_id, {
      type: 'task:assigned',
      task: toClientTask(task),
      fromName: actorUser.display_name || actorUser.username
    });
  }
}

// 获取任务列表（所有登录用户可见全部部门任务，由前端做部门/负责人筛选）
router.get('/', authenticateToken, (req, res) => {
  try {
    const { status, priority, assignee, tag, search, page = 1, limit = 500 } = req.query;
    const db = getDb();

    let query = TASK_SELECT + ' WHERE 1=1';
    const params = [];

    if (status) { query += ' AND t.status = ?'; params.push(status); }
    if (priority) { query += ' AND t.priority = ?'; params.push(priority); }
    if (assignee) { query += ' AND t.assignee_id = ?'; params.push(assignee); }
    if (search) {
      query += ' AND (t.title LIKE ? OR t.content LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }

    query += ' ORDER BY t.created_at DESC LIMIT ? OFFSET ?';
    const pageNum = parseInt(page), limitNum = Math.min(parseInt(limit), 2000);
    params.push(limitNum, (pageNum - 1) * limitNum);

    const stmt = db.prepare(query);
    stmt.bind(params);
    const tasks = [];
    while (stmt.step()) {
      const row = stmt.getAsObject();
      row.tags = JSON.parse(row.tags || '[]');
      row.related_tasks = JSON.parse(row.related_tasks || '[]');
      row.note_images = JSON.parse(row.note_images || '[]');
      tasks.push(toClientTask(row));
    }
    stmt.free();

    // 获取总数
    let countQuery = 'SELECT COUNT(*) as total FROM tasks t WHERE 1=1';
    const countParams = [];
    if (status) { countQuery += ' AND t.status = ?'; countParams.push(status); }

    const countStmt = db.prepare(countQuery);
    countStmt.bind(countParams);
    countStmt.step();
    const { total } = countStmt.getAsObject();
    countStmt.free();

    res.json({
      tasks,
      pagination: { page: pageNum, limit: limitNum, total }
    });
  } catch (error) {
    console.error('获取任务列表失败:', error);
    res.status(500).json({ error: '获取任务列表失败' });
  }
});

// 创建任务（前端 payload 为 camelCase：note/dueDate/projectId/assigneeId/repeatType/repeatDay/noteImages）
router.post('/', authenticateToken, (req, res) => {
  try {
    const { title, note, content, priority, dueDate, projectId, assigneeId, repeatType, repeatDay, tags, relatedTasks, noteImages } = req.body;

    if (!title) {
      return res.status(400).json({ error: '任务标题不能为空' });
    }

    const db = getDb();
    const id = uuidv4();

    db.run(`INSERT INTO tasks (id, title, content, status, priority, due_date, creator_id, assignee_id, repeat_type, repeat_day, tags, related_tasks, note_images, project_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, title, content || note || '', 'todo', priority || 'medium', dueDate || null, req.user.id, assigneeId || null, repeatType || 'none', repeatDay || null, JSON.stringify(tags || []), JSON.stringify(relatedTasks || []), JSON.stringify(noteImages || []), projectId || null]);

    saveDatabase();

    // 获取创建的任务（带创建人/被分配人名称）
    const stmt = db.prepare(`SELECT t.*, u1.display_name as creator_name, u2.display_name as assignee_name FROM tasks t LEFT JOIN users u1 ON t.creator_id = u1.id LEFT JOIN users u2 ON t.assignee_id = u2.id WHERE t.id = ?`);
    stmt.bind([id]);
    stmt.step();
    const row = stmt.getAsObject();
    stmt.free();
    row.tags = JSON.parse(row.tags || '[]');
    row.related_tasks = JSON.parse(row.related_tasks || '[]');
    row.note_images = JSON.parse(row.note_images || '[]');
    const task = toClientTask(row);

    notifyTaskChange('task:created', row, req.user);

    res.json({ success: true, task });
  } catch (error) {
    console.error('创建任务失败:', error);
    res.status(500).json({ error: '创建任务失败' });
  }
});

// 更新任务
router.put('/:id', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;
    const updates = req.body;
    const db = getDb();
    
    // 检查任务是否存在
    const checkStmt = db.prepare('SELECT * FROM tasks WHERE id = ?');
    checkStmt.bind([id]);
    if (!checkStmt.step()) {
      checkStmt.free();
      return res.status(404).json({ error: '任务不存在' });
    }
    const task = checkStmt.getAsObject();
    checkStmt.free();
    
    // 权限检查：管理员按层级放行；成员仅负责人本人（未指派时为创建者）
    if (!canModifyTask(db, req.user, task)) {
      return res.status(403).json({ error: '只能修改分配给自己的任务' });
    }
    
    // 构建更新语句
    const updateFields = [];
    const updateValues = [];
    
    if (updates.title !== undefined) { updateFields.push('title = ?'); updateValues.push(updates.title); }
    if (updates.content !== undefined) { updateFields.push('content = ?'); updateValues.push(updates.content); }
    if (updates.note !== undefined) { updateFields.push('content = ?'); updateValues.push(updates.note); }
    if (updates.status !== undefined) { updateFields.push('status = ?'); updateValues.push(updates.status); }
    if (updates.priority !== undefined) { updateFields.push('priority = ?'); updateValues.push(updates.priority); }
    if (updates.dueDate !== undefined) { updateFields.push('due_date = ?'); updateValues.push(updates.dueDate); }
    if (updates.assigneeId !== undefined) { updateFields.push('assignee_id = ?'); updateValues.push(updates.assigneeId); }
    if (updates.projectId !== undefined) { updateFields.push('project_id = ?'); updateValues.push(updates.projectId); }
    if (updates.repeatType !== undefined) { updateFields.push('repeat_type = ?'); updateValues.push(updates.repeatType); }
    if (updates.repeatDay !== undefined) { updateFields.push('repeat_day = ?'); updateValues.push(updates.repeatDay); }
    if (updates.tags !== undefined) { updateFields.push('tags = ?'); updateValues.push(JSON.stringify(updates.tags)); }
    if (updates.relatedTasks !== undefined) { updateFields.push('related_tasks = ?'); updateValues.push(JSON.stringify(updates.relatedTasks)); }
    if (updates.noteImages !== undefined) { updateFields.push('note_images = ?'); updateValues.push(JSON.stringify(updates.noteImages)); }
    if (updates.completedAt !== undefined) { updateFields.push('completed_at = ?'); updateValues.push(updates.completedAt); }
    
    if (updateFields.length === 0) {
      return res.status(400).json({ error: '没有要更新的字段' });
    }
    
    updateFields.push("updated_at = datetime('now')");
    updateValues.push(id);

    db.run(`UPDATE tasks SET ${updateFields.join(', ')} WHERE id = ?`, updateValues);
    saveDatabase();

    // 获取更新后的任务（带创建人/被分配人名称）
    const stmt = db.prepare(`SELECT t.*, u1.display_name as creator_name, u2.display_name as assignee_name FROM tasks t LEFT JOIN users u1 ON t.creator_id = u1.id LEFT JOIN users u2 ON t.assignee_id = u2.id WHERE t.id = ?`);
    stmt.bind([id]);
    stmt.step();
    const row = stmt.getAsObject();
    stmt.free();
    row.tags = JSON.parse(row.tags || '[]');
    row.related_tasks = JSON.parse(row.related_tasks || '[]');
    row.note_images = JSON.parse(row.note_images || '[]');
    const updatedTask = toClientTask(row);

    notifyTaskChange('task:updated', row, req.user);

    res.json({ success: true, task: updatedTask });
  } catch (error) {
    console.error('更新任务失败:', error);
    res.status(500).json({ error: '更新任务失败' });
  }
});

// 删除任务
router.delete('/:id', authenticateToken, (req, res) => {
  try {
    const { id } = req.params;
    const db = getDb();
    
    // 检查任务是否存在
    const checkStmt = db.prepare('SELECT * FROM tasks WHERE id = ?');
    checkStmt.bind([id]);
    if (!checkStmt.step()) {
      checkStmt.free();
      return res.status(404).json({ error: '任务不存在' });
    }
    const task = checkStmt.getAsObject();
    checkStmt.free();
    
    // 权限检查：管理员按层级放行；成员仅负责人本人（未指派时为创建者）
    if (!canModifyTask(db, req.user, task)) {
      return res.status(403).json({ error: '只能删除分配给自己的任务' });
    }
    
    db.run('DELETE FROM tasks WHERE id = ?', [id]);
    saveDatabase();

    broadcast({ type: 'task:deleted', taskId: id });

    res.json({ success: true });
  } catch (error) {
    console.error('删除任务失败:', error);
    res.status(500).json({ error: '删除任务失败' });
  }
});

// 获取任务统计（全员可见口径：统计全部任务，前端按部门筛选时自行过滤）
router.get('/stats', authenticateToken, (req, res) => {
  try {
    const db = getDb();

    const query = `SELECT
      COUNT(*) as total,
      SUM(CASE WHEN t.status = 'todo' THEN 1 ELSE 0 END) as todo,
      SUM(CASE WHEN t.status = 'doing' THEN 1 ELSE 0 END) as doing,
      SUM(CASE WHEN t.status = 'done' THEN 1 ELSE 0 END) as done,
      SUM(CASE WHEN t.due_date < date('now') AND t.status != 'done' THEN 1 ELSE 0 END) as overdue
    FROM tasks t WHERE 1=1`;

    const stmt = db.prepare(query);
    stmt.step();
    const stats = stmt.getAsObject();
    stmt.free();

    res.json({ stats });
  } catch (error) {
    console.error('获取任务统计失败:', error);
    res.status(500).json({ error: '获取任务统计失败' });
  }
});

module.exports = router;

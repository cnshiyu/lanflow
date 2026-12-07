const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const { getDb, saveDatabase } = require('../models/database');
const { authenticateToken, requireAdmin, generateToken } = require('../middleware/auth');
const loginGuard = require('../middleware/login-guard');
const { broadcast } = require('../ws');
const crypto = require('crypto');

// 生成一次性随机临时密码（去除易混字符 0/O/1/l/I）
function randomTempPassword(len) {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const buf = crypto.randomBytes(len || 10);
  let out = '';
  for (let i = 0; i < (len || 10); i++) out += alphabet[buf[i] % alphabet.length];
  return out;
}

// 注册（已禁用 - 需要管理员创建账号）
router.post('/register', (req, res) => {
  return res.status(403).json({ error: '注册已关闭，请联系管理员创建账号' });
});

router.post('/login', (req, res) => {
  try {
    const { username, password } = req.body;

    if (!username || !password) {
      return res.status(400).json({ error: '用户名和密码不能为空' });
    }

    // 失败锁定检查（连续 5 次失败锁 15 分钟，管理员重置密码可解除）
    const guard = loginGuard.check(username);
    if (guard.locked) {
      const mins = Math.ceil(guard.remainMs / 60000);
      return res.status(429).json({ error: '失败次数过多，账号已锁定 ' + mins + ' 分钟（或联系管理员重置密码）' });
    }

    const db = getDb();

    const stmt = db.prepare('SELECT * FROM users WHERE username = ?');
    stmt.bind([username]);

    if (!stmt.step()) {
      stmt.free();
      loginGuard.fail(username);
      return res.status(401).json({ error: '用户名或密码错误' });
    }

    const user = stmt.getAsObject();
    stmt.free();

    const validPassword = bcrypt.compareSync(password, user.password_hash);
    if (!validPassword) {
      const r = loginGuard.fail(username);
      if (r.lockedUntil) {
        return res.status(429).json({ error: '连续失败 ' + loginGuard.MAX_FAILS + ' 次，账号已锁定 15 分钟（或联系管理员重置密码）' });
      }
      const left = loginGuard.MAX_FAILS - r.fails;
      return res.status(401).json({ error: '用户名或密码错误（还可尝试 ' + left + ' 次）' });
    }

    // 登录成功：清除失败计数
    loginGuard.reset(username);

    const token = generateToken(user);

    // 查询部门信息
    let departmentId = user.department_id || null;
    let departmentName = '';
    if (departmentId) {
      const dStmt = db.prepare('SELECT name FROM departments WHERE id = ?');
      dStmt.bind([departmentId]);
      if (dStmt.step()) departmentName = dStmt.getAsObject().name;
      dStmt.free();
    }

    res.json({
      success: true,
      token,
      user: {
        id: user.id,
        username: user.username,
        displayName: user.display_name,
        role: user.role,
        departmentId,
        departmentName,
        canEditSchedule: Number(user.can_edit_schedule) === 1,
        canApprove: Number(user.can_approve) === 1,
        canReview: Number(user.can_review) === 1,
        mustChangePassword: Number(user.must_change_password || 0)
      }
    });
  } catch (error) {
    console.error('登录失败:', error);
    res.status(500).json({ error: '登录失败' });
  }
});

// 获取当前用户信息
router.get('/me', authenticateToken, (req, res) => {
  res.json({ user: req.user });
});

// 获取所有用户（登录用户可调：任务分配下拉、账号管理页数据源）
router.get('/list', authenticateToken, (req, res) => {
  try {
    const db = getDb();
    const stmt = db.prepare(`
      SELECT u.id, u.username, u.display_name, u.role, u.department_id,
             u.can_edit_schedule, u.can_approve, u.can_review, u.must_change_password, u.created_at,
             d.name as department_name
      FROM users u LEFT JOIN departments d ON u.department_id = d.id
      ORDER BY u.created_at
    `);
    const users = [];
    while (stmt.step()) {
      users.push(stmt.getAsObject());
    }
    stmt.free();

    res.json({ users });
  } catch (error) {
    console.error('获取用户列表失败:', error);
    res.status(500).json({ error: '获取用户列表失败' });
  }
});

// 更新用户信息
router.put('/profile', authenticateToken, (req, res) => {
  try {
    const { displayName } = req.body;
    const db = getDb();
    
    db.run('UPDATE users SET display_name = ? WHERE id = ?', [displayName, req.user.id]);
    saveDatabase();
    
    res.json({ success: true });
  } catch (error) {
    console.error('更新用户信息失败:', error);
    res.status(500).json({ error: '更新用户信息失败' });
  }
});

// 修改密码（本人：需验证原密码；成功后旧 token 全部失效，返回当前会话的新 token）
router.put('/password', authenticateToken, (req, res) => {
  try {
    const { oldPassword, newPassword } = req.body;

    if (typeof oldPassword !== 'string' || typeof newPassword !== 'string') {
      return res.status(400).json({ error: '请输入原密码和新密码' });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ error: '新密码长度至少6位' });
    }
    if (newPassword === oldPassword) {
      return res.status(400).json({ error: '新密码不能与原密码相同' });
    }

    const db = getDb();

    const stmt = db.prepare('SELECT password_hash, token_version FROM users WHERE id = ?');
    stmt.bind([req.user.id]);
    stmt.step();
    const user = stmt.getAsObject();
    stmt.free();

    const validPassword = bcrypt.compareSync(oldPassword, user.password_hash);
    if (!validPassword) {
      return res.status(401).json({ error: '原密码错误' });
    }

    const newPasswordHash = bcrypt.hashSync(newPassword, 10);
    const nextTv = Number(user.token_version || 0) + 1;
    db.run('UPDATE users SET password_hash = ?, must_change_password = 0, token_version = ? WHERE id = ?',
      [newPasswordHash, nextTv, req.user.id]);
    saveDatabase();
    loginGuard.reset(req.user.username);

    // 签发携带新版本号的 token，保证当前会话不中断、其他旧会话立即失效
    const fresh = { id: req.user.id, token_version: nextTv };
    res.json({ success: true, token: generateToken(fresh) });
  } catch (error) {
    console.error('修改密码失败:', error);
    res.status(500).json({ error: '修改密码失败' });
  }
});


// 管理员修改指定用户的显示名称
router.put('/:id/profile', authenticateToken, requireAdmin, (req, res) => {
  try {
    const { id } = req.params;
    const { displayName } = req.body;
    if (!displayName || !String(displayName).trim()) {
      return res.status(400).json({ error: '显示名称不能为空' });
    }
    const db = getDb();
    const check = db.prepare('SELECT id FROM users WHERE id = ?');
    check.bind([id]);
    if (!check.step()) { check.free(); return res.status(404).json({ error: '用户不存在' }); }
    check.free();

    db.run('UPDATE users SET display_name = ? WHERE id = ?', [String(displayName).trim(), id]);
    saveDatabase();
    broadcast({ type: 'departments:changed' });
    res.json({ success: true });
  } catch (error) {
    console.error('修改用户信息失败:', error);
    res.status(500).json({ error: '修改用户信息失败' });
  }
});

// 修改用户角色（管理员）
router.put('/:id/role', authenticateToken, requireAdmin, (req, res) => {
  try {
    const { id } = req.params;
    const { role } = req.body;
    
    if (!['admin', 'member'].includes(role)) {
      return res.status(400).json({ error: '无效的角色' });
    }
    
    const db = getDb();
    // 管理员隐式拥有全部权限；降为成员时清空权限位，由管理员重新逐项授予
    const permFlag = role === 'admin' ? 1 : 0;
    db.run('UPDATE users SET role = ?, can_edit_schedule = ?, can_approve = ?, can_review = ? WHERE id = ?',
      [role, permFlag, permFlag, permFlag, id]);
    saveDatabase();

    res.json({ success: true });
  } catch (error) {
    console.error('修改角色失败:', error);
    res.status(500).json({ error: '修改角色失败' });
  }
});

// 修改用户权限（管理员）：可编辑共享排期 / 可审核项目（审批备注）/ 可审批项目（任务状态）
router.put('/:id/permissions', authenticateToken, requireAdmin, (req, res) => {
  try {
    const { id } = req.params;
    const db = getDb();

    const check = db.prepare('SELECT role FROM users WHERE id = ?');
    check.bind([id]);
    if (!check.step()) { check.free(); return res.status(404).json({ error: '用户不存在' }); }
    const target = check.getAsObject();
    check.free();

    // 管理员始终拥有全部权限，权限位无需修改
    if (target.role === 'admin') return res.json({ success: true, canEditSchedule: true, canApprove: true, canReview: true });

    const sets = [];
    const params = [];
    if (req.body.canEditSchedule !== undefined) {
      sets.push('can_edit_schedule = ?');
      params.push(req.body.canEditSchedule ? 1 : 0);
    }
    if (req.body.canApprove !== undefined) {
      sets.push('can_approve = ?');
      params.push(req.body.canApprove ? 1 : 0);
    }
    if (req.body.canReview !== undefined) {
      sets.push('can_review = ?');
      params.push(req.body.canReview ? 1 : 0);
    }
    if (sets.length) {
      params.push(id);
      db.run('UPDATE users SET ' + sets.join(', ') + ' WHERE id = ?', params);
      saveDatabase();
      broadcast({ type: 'departments:changed' });
    }
    res.json({ success: true });
  } catch (error) {
    console.error('修改用户权限失败:', error);
    res.status(500).json({ error: '修改用户权限失败' });
  }
});

// 重置用户密码（管理员）
// body.newPassword 指定新密码（至少6位）；不传时生成随机一次性临时密码
// 重置后：解除该账号失败锁定、强制下次登录修改密码、该用户已有登录态全部失效
router.put('/:id/reset-password', authenticateToken, requireAdmin, (req, res) => {
  try {
    const { id } = req.params;
    const requested = req.body && typeof req.body.newPassword === 'string' ? req.body.newPassword.trim() : '';
    const finalPassword = requested || randomTempPassword(10);
    const generated = !requested;

    if (finalPassword.length < 6) {
      return res.status(400).json({ error: '密码长度至少6位' });
    }

    const db = getDb();

    const check = db.prepare('SELECT id, username, token_version FROM users WHERE id = ?');
    check.bind([id]);
    if (!check.step()) { check.free(); return res.status(404).json({ error: '用户不存在' }); }
    const target = check.getAsObject();
    check.free();

    const newPasswordHash = bcrypt.hashSync(finalPassword, 10);
    const nextTv = Number(target.token_version || 0) + 1;
    db.run('UPDATE users SET password_hash = ?, must_change_password = 1, token_version = ? WHERE id = ?',
      [newPasswordHash, nextTv, id]);
    saveDatabase();

    // 解除失败锁定
    loginGuard.reset(target.username);

    res.json({
      success: true,
      newPassword: finalPassword,
      generated,
      mustChangePassword: 1
    });
  } catch (error) {
    console.error('重置密码失败:', error);
    res.status(500).json({ error: '重置密码失败' });
  }
});


// 管理员创建用户
router.post('/create', authenticateToken, requireAdmin, (req, res) => {
  try {
    const { username, password, displayName, role, departmentId, canEditSchedule, canApprove, canReview } = req.body;
    
    if (!username || !password) {
      return res.status(400).json({ error: '用户名和密码不能为空' });
    }
    
    if (password.length < 6) {
      return res.status(400).json({ error: '密码长度至少6位' });
    }
    
    const db = getDb();
    
    // 检查用户名是否存在
    const checkStmt = db.prepare('SELECT id FROM users WHERE username = ?');
    checkStmt.bind([username]);
    if (checkStmt.step()) {
      checkStmt.free();
      return res.status(400).json({ error: '用户名已存在' });
    }
    checkStmt.free();
    
    const id = uuidv4();
    const passwordHash = bcrypt.hashSync(password, 10);
    const userRole = ['admin', 'member'].includes(role) ? role : 'member';
    // 管理员隐式拥有全部权限，成员按勾选授予
    const flagSchedule = userRole === 'admin' ? 1 : (canEditSchedule ? 1 : 0);
    const flagApprove = userRole === 'admin' ? 1 : (canApprove ? 1 : 0);
    const flagReview = userRole === 'admin' ? 1 : (canReview ? 1 : 0);

    // 校验部门存在性
    let deptId = departmentId || null;
    if (deptId) {
      const dStmt = db.prepare('SELECT id FROM departments WHERE id = ?');
      dStmt.bind([deptId]);
      if (!dStmt.step()) deptId = null;
      dStmt.free();
    }

    // 新账号首次登录强制修改密码
    db.run('INSERT INTO users (id, username, password_hash, display_name, role, department_id, can_edit_schedule, can_approve, can_review, must_change_password) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)',
      [id, username, passwordHash, displayName || username, userRole, deptId, flagSchedule, flagApprove, flagReview]);

    saveDatabase();
    broadcast({ type: 'departments:changed' });

    res.json({
      success: true,
      user: { id, username, displayName: displayName || username, role: userRole, departmentId: deptId,
        can_edit_schedule: flagSchedule, can_approve: flagApprove, can_review: flagReview }
    });
  } catch (error) {
    console.error('创建用户失败:', error);
    res.status(500).json({ error: '创建用户失败' });
  }
});

// 管理员设置用户部门
router.put('/:id/department', authenticateToken, requireAdmin, (req, res) => {
  try {
    const { id } = req.params;
    const { departmentId } = req.body;
    const db = getDb();

    const check = db.prepare('SELECT id FROM users WHERE id = ?');
    check.bind([id]);
    if (!check.step()) { check.free(); return res.status(404).json({ error: '用户不存在' }); }
    check.free();

    let deptId = departmentId || null;
    if (deptId) {
      const dStmt = db.prepare('SELECT id FROM departments WHERE id = ?');
      dStmt.bind([deptId]);
      if (!dStmt.step()) { dStmt.free(); return res.status(400).json({ error: '部门不存在' }); }
      dStmt.free();
    }

    db.run('UPDATE users SET department_id = ? WHERE id = ?', [deptId, id]);
    saveDatabase();
    broadcast({ type: 'departments:changed' });
    res.json({ success: true });
  } catch (error) {
    console.error('设置部门失败:', error);
    res.status(500).json({ error: '设置部门失败' });
  }
});

// 管理员删除用户
router.delete('/:id', authenticateToken, requireAdmin, (req, res) => {
  try {
    const { id } = req.params;
    
    // 不能删除自己
    if (id === req.user.id) {
      return res.status(400).json({ error: '不能删除自己的账号' });
    }
    
    const db = getDb();
    // 清理被删用户的任务归属
    db.run('UPDATE tasks SET assignee_id = NULL WHERE assignee_id = ?', [id]);
    db.run('DELETE FROM users WHERE id = ?', [id]);
    saveDatabase();
    broadcast({ type: 'departments:changed' });

    res.json({ success: true });
  } catch (error) {
    console.error('删除用户失败:', error);
    res.status(500).json({ error: '删除用户失败' });
  }
});

module.exports = router;

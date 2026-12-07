const jwt = require('jsonwebtoken');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getDb, getDataDir } = require('../models/database');

// JWT 密钥解析顺序：
// 1) 环境变量 JWT_SECRET（显式覆盖）
// 2) 数据目录下 jwt-secret 文件（首次启动随机生成 48 字节并持久化）
//    每台数据中心密钥独立、不随源码/安装包分发；删除该文件会使所有登录态失效（需重新登录）
function resolveJwtSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  try {
    const secretPath = path.join(getDataDir(), 'jwt-secret');
    if (fs.existsSync(secretPath)) {
      const s = fs.readFileSync(secretPath, 'utf8').trim();
      if (s.length >= 32) return s;
    }
    const generated = crypto.randomBytes(48).toString('hex');
    fs.writeFileSync(secretPath, generated, { mode: 0o600 });
    try { fs.chmodSync(secretPath, 0o600); } catch (e) { /* Windows 下忽略 */ }
    console.log('已生成新的 JWT 签名密钥（jwt-secret），旧登录态将全部失效');
    return generated;
  } catch (e) {
    // 数据目录不可写等极端情况：进程级随机密钥（重启后所有登录态失效）
    console.error('JWT 密钥持久化失败，改用临时随机密钥:', e.message);
    return crypto.randomBytes(48).toString('hex');
  }
}

const JWT_SECRET = resolveJwtSecret();

// 验证 JWT token（payload 中的 tv 必须与 users.token_version 一致）
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: '未登录' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const db = getDb();
    const stmt = db.prepare(`SELECT u.id, u.username, u.display_name, u.role, u.department_id,
             u.can_edit_schedule, u.can_approve, u.can_review, u.token_version,
             d.name as department_name, d.schedule_edit
      FROM users u LEFT JOIN departments d ON u.department_id = d.id WHERE u.id = ?`);
    stmt.bind([decoded.userId]);
    if (!stmt.step()) { stmt.free(); return res.status(401).json({ error: '用户不存在' }); }
    var user = stmt.getAsObject();
    stmt.free();
    if (!user) {
      return res.status(401).json({ error: '用户不存在' });
    }
    // 改密/重置密码后 token_version +1，旧 token 立即失效（升级前签发的无 tv，一律重登）
    if (typeof decoded.tv !== 'number' || decoded.tv !== Number(user.token_version || 0)) {
      return res.status(401).json({ error: '登录状态已失效，请重新登录' });
    }
    req.user = user;
    next();
  } catch (error) {
    return res.status(403).json({ error: 'token无效' });
  }
}

// 验证管理员权限
function requireAdmin(req, res, next) {
  if (req.user.role !== 'admin') {
    return res.status(403).json({ error: '需要管理员权限' });
  }
  next();
}

// 生成 JWT token（携带 token_version，改密后旧 token 自动失效）
function generateToken(user) {
  const tv = typeof user === 'object' ? Number(user.token_version || 0) : 0;
  const userId = typeof user === 'object' ? user.id : user;
  return jwt.sign({ userId, tv }, JWT_SECRET, { expiresIn: '30d' });
}

// 供 WS 握手 / query-token 下载等非 Header 场景复用：
// 校验签名 + 用户存在 + tv 一致，返回库内用户行（身份字段一律以数据库为准，不信客户端上报）
// 任一条件不满足均抛异常，由调用方 catch 后拒绝（403/close）
function verifyTokenUser(token) {
  const decoded = jwt.verify(token, JWT_SECRET);
  const db = getDb();
  const stmt = db.prepare(
    'SELECT id, username, display_name, role, token_version FROM users WHERE id = ?'
  );
  stmt.bind([decoded.userId]);
  let row = null;
  try {
    if (stmt.step()) row = stmt.getAsObject();
  } finally {
    stmt.free();
  }
  if (!row) throw new Error('用户不存在');
  if (typeof decoded.tv !== 'number' || decoded.tv !== Number(row.token_version || 0)) {
    const err = new Error('登录状态已失效，请重新登录');
    err.code = 'TOKEN_VERSION_STALE';
    throw err;
  }
  return row;
}

module.exports = {
  authenticateToken,
  requireAdmin,
  generateToken,
  verifyTokenUser,
  JWT_SECRET
};

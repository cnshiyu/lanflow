const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');

// 数据库文件路径：Electron 壳通过 DATACENTER_DB 环境变量指定（userData 目录），默认写到数据中心/.data/
const DB_PATH = process.env.DATACENTER_DB || path.join(__dirname, '..', '..', '.data', 'workbench.db');
const dataDir = path.dirname(DB_PATH);

if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

let db = null;

async function initDatabase() {
  const SQL = await initSqlJs();
  
  // 尝试加载现有数据库
  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }
  
  // 创建表
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      display_name TEXT,
      role TEXT DEFAULT 'member',
      can_edit_schedule INTEGER DEFAULT 0,
      can_approve INTEGER DEFAULT 0,
      can_review INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      content TEXT,
      status TEXT DEFAULT 'todo',
      priority TEXT DEFAULT 'medium',
      due_date TEXT,
      creator_id TEXT REFERENCES users(id),
      assignee_id TEXT REFERENCES users(id),
      repeat_type TEXT DEFAULT 'none',
      repeat_day INTEGER,
      tags TEXT DEFAULT '[]',
      related_tasks TEXT DEFAULT '[]',
      note_images TEXT DEFAULT '[]',
      completed_at TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS comments (
      id TEXT PRIMARY KEY,
      task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id),
      content TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS reminders (
      id TEXT PRIMARY KEY,
      task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id),
      remind_at TEXT,
      is_read INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS tags (
      id TEXT PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      color TEXT DEFAULT '#1677ff',
      created_by TEXT REFERENCES users(id),
      created_at TEXT DEFAULT (datetime('now'))
    );
  `);
  
  db.run(`
    CREATE TABLE IF NOT EXISTS task_tags (
      task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
      tag_id TEXT REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (task_id, tag_id)
    );
  `);

  // 部门表（schedule_edit：该部门成员是否可编辑共享排期）
  db.run(`
    CREATE TABLE IF NOT EXISTS departments (
      id TEXT PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      schedule_edit INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );
  `);

  // 共享排期表
  db.run(`
    CREATE TABLE IF NOT EXISTS schedules (
      id TEXT PRIMARY KEY,
      project TEXT,
      name TEXT NOT NULL,
      start_date TEXT,
      end_date TEXT,
      status TEXT DEFAULT 'todo',
      department_id TEXT,
      created_by TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
  `);

  // 项目审批表（名称/制作者/任务状态/审批备注/附件元数据）
  db.run(`
    CREATE TABLE IF NOT EXISTS approvals (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      maker TEXT DEFAULT '',
      status TEXT DEFAULT 'pending',
      review_note TEXT DEFAULT '',
      files TEXT DEFAULT '[]',
      creator_id TEXT,
      maker_id TEXT DEFAULT '',
      project_path TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
  `);

  // 人员任务查看：工位看板（固定逻辑画布，pos_x/pos_y 为画布像素坐标，放大缩小不位移）
  db.run(`
    CREATE TABLE IF NOT EXISTS workstations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      status TEXT DEFAULT 'idle',
      note TEXT DEFAULT '',
      icon TEXT DEFAULT 'desk1',
      kind TEXT DEFAULT 'station',
      rotation REAL DEFAULT 0,
      pos_x REAL DEFAULT 0,
      pos_y REAL DEFAULT 0,
      creator_id TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
  `);
  try { db.run('ALTER TABLE workstations ADD COLUMN icon TEXT DEFAULT \'desk1\''); } catch (e) {}
  try { db.run('ALTER TABLE workstations ADD COLUMN kind TEXT DEFAULT \'station\''); } catch (e) {}
  try { db.run('ALTER TABLE workstations ADD COLUMN rotation REAL DEFAULT 0'); } catch (e) {}
  try { db.run('ALTER TABLE workstations ADD COLUMN scale REAL DEFAULT 1'); } catch (e) {}
  try { db.run('ALTER TABLE workstations ADD COLUMN stretch_y REAL DEFAULT 1'); } catch (e) {}

  // 旧库迁移：users 加部门列、tasks 加项目列（列已存在时忽略报错）
  try { db.run('ALTER TABLE users ADD COLUMN department_id TEXT'); } catch (e) {}
  try { db.run('ALTER TABLE tasks ADD COLUMN project_id TEXT'); } catch (e) {}
  try { db.run('ALTER TABLE approvals ADD COLUMN maker_id TEXT'); } catch (e) {}
  try { db.run('ALTER TABLE approvals ADD COLUMN project_path TEXT'); } catch (e) {}
  try { db.run('ALTER TABLE approvals ADD COLUMN code TEXT'); } catch (e) {}
  try { db.run('ALTER TABLE approvals ADD COLUMN parent_id TEXT'); } catch (e) {}
  // 用户级权限位：可编辑共享排期 / 可审核项目（填写审批备注）/ 可审批项目（改任务状态 通过·驳回）
  try { db.run('ALTER TABLE users ADD COLUMN can_edit_schedule INTEGER DEFAULT 0'); } catch (e) {}
  try { db.run('ALTER TABLE users ADD COLUMN can_approve INTEGER DEFAULT 0'); } catch (e) {}
  try { db.run('ALTER TABLE users ADD COLUMN can_review INTEGER DEFAULT 0'); } catch (e) {}
  // 登录安全：must_change_password 0=否 1=强制改密 2=提醒改密；token_version 改密后 +1 使旧 token 失效
  try { db.run('ALTER TABLE users ADD COLUMN must_change_password INTEGER DEFAULT 0'); } catch (e) {}
  try { db.run('ALTER TABLE users ADD COLUMN token_version INTEGER DEFAULT 0'); } catch (e) {}

  // 一次性迁移：旧版「按部门开排期编辑」→ 新版「按用户授权」
  try {
    db.run('CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT)');
    const mStmt = db.prepare("SELECT value FROM app_meta WHERE key = 'perm_migrated_v1'");
    const migrated = mStmt.step();
    mStmt.free();
    if (!migrated) {
      db.run("UPDATE users SET can_edit_schedule = 1 WHERE department_id IN (SELECT id FROM departments WHERE schedule_edit = 1)");
      db.run("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('perm_migrated_v1', datetime('now'))");
      console.log('已将旧版部门排期编辑权限迁移为用户级权限');
    }
  } catch (e) {
    console.warn('权限迁移跳过:', e.message);
  }

  // 一次性迁移：存量弱口令用户（123456 / admin123）标记为「登录后提醒修改密码」
  try {
    db.run('CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT)');
    const sStmt = db.prepare("SELECT value FROM app_meta WHERE key = 'pwd_security_v1'");
    const secMigrated = sStmt.step();
    sStmt.free();
    if (!secMigrated) {
      const weak = ['123456', 'admin123'];
      const uStmt = db.prepare('SELECT id, password_hash FROM users');
      const targets = [];
      while (uStmt.step()) {
        const row = uStmt.getAsObject();
        if (weak.some(pw => { try { return bcrypt.compareSync(pw, row.password_hash); } catch (e) { return false; } })) {
          targets.push(row.id);
        }
      }
      uStmt.free();
      targets.forEach(id => db.run('UPDATE users SET must_change_password = 2 WHERE id = ?', [id]));
      db.run("INSERT OR REPLACE INTO app_meta (key, value) VALUES ('pwd_security_v1', datetime('now'))");
      if (targets.length) console.log('已标记 ' + targets.length + ' 个使用默认/弱口令的账号：登录后提醒修改密码');
    }
  } catch (e) {
    console.warn('弱口令标记迁移跳过:', e.message);
  }

  // 保存数据库（迁移权限位需立即落盘，防抖后再强制写一次）
  saveDatabase();
  flushDatabase();

  console.log('数据库初始化完成');
}

let _saveTimer = null;
function saveDatabase() {
  // 500ms 防抖：排期/任务高频写入时避免每次全量导出
  if (_saveTimer) clearTimeout(_saveTimer);
  _saveTimer = setTimeout(() => {
    _saveTimer = null;
    if (db) {
      const data = db.export();
      const buffer = Buffer.from(data);
      fs.writeFileSync(DB_PATH, buffer);
    }
  }, 500);
}

// 立即落盘（进程退出前调用）
function flushDatabase() {
  if (_saveTimer) { clearTimeout(_saveTimer); _saveTimer = null; }
  if (db) {
    fs.writeFileSync(DB_PATH, Buffer.from(db.export()));
  }
}

function getDb() {
  return db;
}

function getDataDir() {
  return dataDir;
}

function createDefaultAdmin() {
  const stmt = db.prepare('SELECT id FROM users WHERE role = ?');
  stmt.bind(['admin']);
  if (!stmt.step()) {
    const adminId = uuidv4();
    const passwordHash = bcrypt.hashSync('admin123', 10);
    // must_change_password=1：默认口令首次登录强制修改
    db.run('INSERT INTO users (id, username, password_hash, display_name, role, must_change_password) VALUES (?, ?, ?, ?, ?, 1)',
      [adminId, 'admin', passwordHash, '管理员', 'admin']);
    saveDatabase();
    console.log('默认管理员账户已创建: admin / admin123（首次登录需修改密码）');
  }
  stmt.free();
}

module.exports = { initDatabase, createDefaultAdmin, getDb, saveDatabase, flushDatabase, getDataDir };

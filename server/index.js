/**
 * FindFlow 数据中心服务器（Express 版）
 * - 协作后端：账号/部门/任务/排期/标签/评论/提醒 + JWT + WebSocket
 * - 原数据中心功能：工作空间备份/版本/客户端心跳（routes/workspace.js）
 * - UDP 存在广播：供工作台客户端自动发现
 * - 管理面板：GET / 返回数据中心 index.html
 */
const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { initDatabase, createDefaultAdmin, flushDatabase } = require('./models/database');
const { initWs } = require('./ws');
const { startUdpBroadcast, stopUdpBroadcast } = require('./udp');

const app = express();
const server = http.createServer(app);

// 中间件
app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// API 路由
app.use('/api/users', require('./routes/users'));
app.use('/api/tasks', require('./routes/tasks'));
app.use('/api/tags', require('./routes/tags'));
app.use('/api/comments', require('./routes/comments'));
app.use('/api/reminders', require('./routes/reminders'));
app.use('/api/departments', require('./routes/departments'));
app.use('/api/schedules', require('./routes/schedules'));
app.use('/api/approvals', require('./routes/approvals'));
app.use('/api/workstations', require('./routes/workstations'));
app.use('/api', require('./routes/workspace')); // health/workspace/heartbeat/versions/online 等

// 错误处理
app.use((err, req, res, next) => {
  console.error('服务器错误:', err);
  res.status(500).json({ error: '服务器内部错误' });
});

// 管理面板（数据中心自己的 index.html）
app.get('/', (req, res) => {
  const htmlPath = path.join(__dirname, '..', 'index.html');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(fs.readFileSync(htmlPath, 'utf-8'));
});

const PORT = Number(process.env.DATACENTER_PORT || 8899);

async function startServer(onError) {
  try {
    await initDatabase();
    createDefaultAdmin();

    server.on('error', (err) => {
      console.error('服务器启动失败:', err.message);
      if (onError) onError(err);
    });

    initWs(server);

    server.listen(PORT, '0.0.0.0', () => {
      console.log('FindFlow 数据中心已启动');
      console.log(`本机访问: http://localhost:${PORT}`);
      console.log(`局域网访问: http://0.0.0.0:${PORT}（WS 路径 /ws）`);
      console.log('默认管理员: admin / admin123');
      startUdpBroadcast(PORT);
    });

    return true;
  } catch (error) {
    console.error('启动服务器失败:', error);
    if (onError) onError(error);
    return false;
  }
}

function stopServer() {
  stopUdpBroadcast();
  flushDatabase();
  try { server.close(); } catch (e) {}
}

// 直接 node server/index.js 启动（非 Electron 壳模式）
if (require.main === module) {
  startServer((err) => {
    console.error('端口可能被占用（8899），请检查后重试');
    process.exit(1);
  });
}

module.exports = { app, server, startServer, stopServer };

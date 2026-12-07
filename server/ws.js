/**
 * WebSocket 协作模块
 * - 连接地址：ws://<ip>:8899/ws?token=<JWT>
 * - 身份（userId/username/displayName）一律以 token 解析后反查数据库为准，
 *   URL 上的 userId/username/displayName 参数仅为历史兼容、完全不可信（忽略）
 * - 独立模块，避免 routes ↔ index.js 循环依赖
 */
const WebSocket = require('ws');
const url = require('url');
const { verifyTokenUser } = require('./middleware/auth');

let wss = null;
// userId -> { ws, username, displayName, connectAt }
const clients = new Map();

function initWs(server) {
  wss = new WebSocket.Server({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const params = url.parse(req.url, true).query;
    const token = params.token || '';
    // 身份只来自 token：验签名 + 用户存在 + token_version 一致；显示名反查数据库
    let user;
    try {
      user = verifyTokenUser(String(token));
    } catch (e) {
      ws.close(4001, e && e.code === 'TOKEN_VERSION_STALE' ? '登录状态已失效' : 'token无效');
      return;
    }
    const userId = user.id;

    clients.set(userId, {
      ws,
      userId,
      username: user.username || '',
      displayName: user.display_name || user.username || '',
      connectAt: new Date().toISOString()
    });
    console.log(`[WS] 用户 ${userId}(${clients.get(userId).displayName}) 已连接，当前在线 ${clients.size}`);

    broadcast({ type: 'user:online', userId, displayName: clients.get(userId).displayName });

    ws.on('message', (data) => {
      // 客户端保活 pong
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'pong') {
          const c = clients.get(userId);
          if (c) c.lastPong = Date.now();
        }
      } catch (e) {}
    });

    ws.on('close', () => {
      clients.delete(userId);
      console.log(`[WS] 用户 ${userId} 已断开，当前在线 ${clients.size}`);
      broadcast({ type: 'user:offline', userId });
    });

    ws.on('error', () => {
      clients.delete(userId);
    });
  });

  // 保活：30s ping，60s 无响应清理
  setInterval(() => {
    const now = Date.now();
    clients.forEach((c, userId) => {
      if (c.ws.readyState === WebSocket.OPEN) {
        if (c.lastPong && now - c.lastPong > 65000) {
          c.ws.terminate();
          clients.delete(userId);
          broadcast({ type: 'user:offline', userId });
          return;
        }
        c.ws.send(JSON.stringify({ type: 'ping' }));
      }
    });
  }, 30000);

  return wss;
}

// 广播给所有在线客户端
function broadcast(message) {
  if (!wss) return;
  const data = JSON.stringify(message);
  clients.forEach((c) => {
    if (c.ws.readyState === WebSocket.OPEN) c.ws.send(data);
  });
}

// 发送给指定用户
function sendToUser(userId, message) {
  const c = clients.get(userId);
  if (c && c.ws.readyState === WebSocket.OPEN) {
    c.ws.send(JSON.stringify(message));
    return true;
  }
  return false;
}

// 在线用户列表 [{userId, username, displayName, connectAt}]
function getOnlineUsers() {
  return Array.from(clients.values()).map(c => ({
    userId: c.userId,
    username: c.username,
    displayName: c.displayName,
    connectAt: c.connectAt
  }));
}

module.exports = { initWs, broadcast, sendToUser, getOnlineUsers };

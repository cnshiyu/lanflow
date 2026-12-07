/**
 * UDP 存在广播模块
 * - 每 3 秒向 255.255.255.255:3723 广播数据中心地址
 * - 工作台客户端主进程监听该端口实现自动发现
 */
const dgram = require('dgram');
const os = require('os');

const BROADCAST_PORT = 3723;
let socket = null;
let timer = null;

function getLanIPs() {
  const result = [];
  const interfaces = os.networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) result.push(iface.address);
    }
  }
  return result;
}

function startUdpBroadcast(httpPort) {
  try {
    socket = dgram.createSocket('udp4');
    socket.on('error', (err) => {
      console.error('[UDP] 广播 socket 错误:', err.message);
    });
    socket.bind(() => {
      try { socket.setBroadcast(true); } catch (e) {}
      timer = setInterval(() => {
        const payload = Buffer.from(JSON.stringify({
          app: 'findflow-datacenter',
          name: 'FindFlow数据中心',
          httpPort,
          ip: getLanIPs()[0] || '127.0.0.1',
          ts: Date.now()
        }));
        socket.send(payload, 0, payload.length, BROADCAST_PORT, '255.255.255.255');
      }, 3000);
      console.log(`[UDP] 存在广播已启动（端口 ${BROADCAST_PORT}，每 3 秒）`);
    });
  } catch (e) {
    console.error('[UDP] 广播启动失败:', e.message);
  }
}

function stopUdpBroadcast() {
  if (timer) clearInterval(timer);
  if (socket) { try { socket.close(); } catch (e) {} }
  socket = null;
  timer = null;
}

module.exports = { startUdpBroadcast, stopUdpBroadcast, BROADCAST_PORT };

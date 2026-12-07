/**
 * 局域网通信模块 - 轻量级P2P连接
 * 实现工作台之间的互相发现和待办发送
 */
const dgram = require('dgram');
const net = require('net');
const os = require('os');

class NetworkManager {
  constructor() {
    this.port = 3721;
    this.broadcastPort = 3722;
    this.peers = new Map();
    this.username = '';
    this.onTaskReceived = null;
    this.onPeerUpdate = null;
    this.server = null;
    this.broadcastSocket = null;
  }

  getLocalIP() {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
      for (const iface of interfaces[name]) {
        if (iface.family === 'IPv4' && !iface.internal) return iface.address;
      }
    }
    return '127.0.0.1';
  }

  start(username) {
    this.username = username;
    this.server = net.createServer((socket) => {
      let data = '';
      socket.on('data', (chunk) => data += chunk.toString());
      socket.on('end', () => {
        try {
          const msg = JSON.parse(data);
          if (msg.type === 'task' && this.onTaskReceived) {
            this.onTaskReceived(msg.task, msg.from);
          }
        } catch (e) {}
      });
    });
    this.server.listen(this.port, () => console.log('局域网服务启动, 端口:' + this.port));

    this.broadcastSocket = dgram.createSocket('udp4');
    this.broadcastSocket.on('message', (msg, rinfo) => {
      try {
        const d = JSON.parse(msg.toString());
        if (d.type === 'discovery' && d.username !== this.username) {
          const key = rinfo.address;
          const peer = { ip: rinfo.address, port: d.port, username: d.username, lastSeen: Date.now() };
          const existed = this.peers.has(key);
          this.peers.set(key, peer);
          if (!existed && this.onPeerUpdate) this.onPeerUpdate(Array.from(this.peers.values()));
        } else if (d.type === 'discovery' && d.username === this.username) {
          // 更新自己的IP
          this.myIP = rinfo.address;
        }
      } catch (e) {}
    });
    this.broadcastSocket.bind(this.broadcastPort);
    this.broadcastSocket.on('listening', () => {
      this.broadcastSocket.setBroadcast(true);
      this.broadcast();
      this.broadcastTimer = setInterval(() => this.broadcast(), 5000);
      this.cleanupTimer = setInterval(() => this.cleanupPeers(), 10000);
    });
  }

  broadcast() {
    const msg = JSON.stringify({ type: 'discovery', username: this.username, port: this.port });
    const buf = Buffer.from(msg);
    this.broadcastSocket.send(buf, 0, buf.length, this.broadcastPort, '255.255.255.255');
  }

  cleanupPeers() {
    const now = Date.now();
    let changed = false;
    for (const [key, peer] of this.peers) {
      if (now - peer.lastSeen > 15000) { this.peers.delete(key); changed = true; }
    }
    if (changed && this.onPeerUpdate) this.onPeerUpdate(Array.from(this.peers.values()));
  }

  getPeers() {
    return Array.from(this.peers.values());
  }

  async sendTask(targetIP, task) {
    return new Promise((resolve, reject) => {
      const msg = JSON.stringify({ type: 'task', from: this.username, task });
      const client = new net.Socket();
      client.connect(this.port, targetIP, () => { client.write(msg); client.end(); resolve({ok:true}); });
      client.on('error', (err) => reject(err));
      setTimeout(() => { client.destroy(); reject(new Error('timeout')); }, 5000);
    });
  }

  stop() {
    if (this.broadcastTimer) clearInterval(this.broadcastTimer);
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    if (this.broadcastSocket) this.broadcastSocket.close();
    if (this.server) this.server.close();
  }
}

window.networkManager = new NetworkManager();

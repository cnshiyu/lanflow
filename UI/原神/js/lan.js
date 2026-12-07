/**
 * 局域网协作UI模块
 * - 左下角显示连接状态
 * - 待办可以分配给其他人
 * - 收到待办时弹窗提示
 */
const LAN = {
  username: localStorage.getItem('lan-username') || '',
  connected: false,

  init() {
    if (!this.username) {
      this.username = prompt('请输入您的名字（用于局域网识别）') || '用户' + Math.floor(Math.random() * 1000);
      localStorage.setItem('lan-username', this.username);
    }
    if (window.networkManager) {
      window.networkManager.onTaskReceived = (task, from) => this.onTaskReceived(task, from);
      window.networkManager.onPeerUpdate = (peers) => this.updatePeerList(peers);
      window.networkManager.start(this.username);
      this.connected = true;
    }
    this.createStatusUI();
  },

  createStatusUI() {
    const panel = document.createElement('div');
    panel.id = 'lanStatus';
    panel.style.cssText = 'position:fixed;bottom:10px;left:10px;padding:8px 14px;background:rgba(0,0,0,0.75);color:#0f0;border-radius:6px;font-size:12px;z-index:9999;cursor:pointer;';
    panel.innerHTML = '🟢 局域网已连接 · ' + this.username + ' · 在线: 1';
    panel.onclick = () => this.showPeerPanel();
    document.body.appendChild(this.panel = panel);
    setInterval(() => this.refreshStatus(), 5000);
  },

  refreshStatus() {
    if (!window.networkManager) return;
    const peers = window.networkManager.getPeers();
    const count = 1 + peers.length;
    this.panel.innerHTML = '🟢 局域网已连接 · ' + this.username + ' · 在线: ' + count;
    
    // 同步到托盘菜单
    if (window.electronAPI && window.electronAPI.updateLanStatus) {
      window.electronAPI.updateLanStatus({ username: this.username, onlineCount: count });
    }
  },

  updatePeerList(peers) {
    this.refreshStatus();
  },

  showPeerPanel() {
    if (!window.networkManager) { alert('局域网未启动'); return; }
    const peers = window.networkManager.getPeers();
    let msg = '在线人员:\n  - ' + this.username + ' (我)\n';
    peers.forEach(p => msg += '  - ' + p.username + ' (' + p.ip + ')\n');
    alert(msg);
  },

  onTaskReceived(task, from) {
    // 收到其他人发来的待办
    App.toast(from + ' 给您分配了任务: ' + task.title, 'ok');
    // 自动添加到待办列表
    window.api.store.create('tasks', {
      ...task,
      creator: from,
      assignee: this.username,
      status: 'todo',
      createdAt: new Date().toISOString()
    }).then(() => {
      if (typeof Tasks !== 'undefined') Tasks.render();
    });
  },

  async sendTask(task, targetPeer) {
    if (!window.networkManager) { App.toast('局域网未连接', 'error'); return; }
    try {
      await window.networkManager.sendTask(targetPeer.ip, task);
      App.toast('已发送给 ' + targetPeer.username, 'ok');
    } catch (e) {
      App.toast('发送失败: ' + e.message, 'error');
    }
  },

  getPeers() {
    return window.networkManager ? window.networkManager.getPeers() : [];
  }
};

document.addEventListener('DOMContentLoaded', () => {
  setTimeout(() => LAN.init(), 2000);
});

window.LAN = LAN;

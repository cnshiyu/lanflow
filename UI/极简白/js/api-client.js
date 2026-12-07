/**
 * 前端 API 层 v2（对接 FindFlow 数据中心）
 * 服务器地址解析优先级：手动配置(wb-server-url) > UDP 自动发现 > http://127.0.0.1:8899
 * 自动检测：有数据中心用服务器（file:// 协议也可用），没有降级本地 localStorage
 */
class WorkbenchAPI {
  constructor() {
    this.token = localStorage.getItem('auth-token') || null;
    this.user = JSON.parse(localStorage.getItem('auth-user') || 'null');
    this.mode = 'local'; // 'local' 或 'server'
    this.serverUrl = localStorage.getItem('wb-server-url') || 'http://127.0.0.1:8899';
    this.ws = null;
    this.wsListeners = {};   // type -> [fn]
    this.wsRetry = 0;
    this.wsClosedByUser = false;
    this.heartbeatTimer = null;
    this.checkLoginExpiry();
  }

  // ---------- 服务器地址 ----------
  setServerUrl(url) {
    url = String(url || '').trim();
    if (url && !/^https?:\/\//.test(url)) url = 'http://' + url;
    if (url) {
      this.serverUrl = url.replace(/\/+$/, '');
      localStorage.setItem('wb-server-url', this.serverUrl);
    } else {
      this.serverUrl = '';
      localStorage.removeItem('wb-server-url'); // 空 = 自动发现
    }
  }

  async resolveServerUrl() {
    // 1) 手动配置优先
    const manual = (localStorage.getItem('wb-server-url') || '').trim();
    if (manual) return manual;
    // 2) UDP 自动发现（Electron 主进程监听 3723 广播）
    try {
      if (window.electronAPI && window.electronAPI.server && window.electronAPI.server.getDiscoveredServer) {
        const d = await window.electronAPI.server.getDiscoveredServer();
        if (d && d.ip) return 'http://' + d.ip + ':' + (d.httpPort || 8899);
      }
    } catch (e) {}
    // 3) 默认本机
    return 'http://127.0.0.1:8899';
  }

  // ---------- 模式检测 ----------
  async detectMode() {
    this.serverUrl = await this.resolveServerUrl();
    try {
      const resp = await fetch(this.serverUrl + '/api/health', { signal: AbortSignal.timeout(2000) });
      if (resp.ok) {
        this.mode = 'server';
        // 若已有登录态，立即接入 WS（页面刷新后恢复实时通道）
        if (this.token && !this.ws) this.connectWebSocket();
        this.startHeartbeat();
        return 'server';
      }
    } catch {}
    this.mode = 'local';
    // 曾登录过数据中心但当前连不上：后台持续探测，恢复后自动切回服务器模式（避免「我的任务/部门筛选」无声消失）
    if (this.token) this.startLocalModeWatch();
    return 'local';
  }

  // 本地降级看门狗：每5秒探测一次数据中心，恢复后自动切换模式并广播 mode:changed
  startLocalModeWatch() {
    if (this._localWatch) return;
    this._localWatch = setInterval(async () => {
      if (this.mode === 'server' || !this.token) { this.stopLocalModeWatch(); return; }
      try {
        const resp = await fetch(this.serverUrl + '/api/health', { signal: AbortSignal.timeout(2000) });
        if (resp.ok) {
          this.stopLocalModeWatch();
          this.mode = 'server';
          this.connectWebSocket();
          this.startHeartbeat();
          this.emitLocal('mode:changed', { mode: 'server' });
        }
      } catch {}
    }, 5000);
  }

  stopLocalModeWatch() {
    if (this._localWatch) { clearInterval(this._localWatch); this._localWatch = null; }
  }

  checkLoginExpiry() {
    if (!this.token) return;
    const loginTime = localStorage.getItem('auth-login-time');
    if (!loginTime) { localStorage.setItem('auth-login-time', Date.now().toString()); return; }
    // 30 天有效期（与服务端 JWT 一致），避免跨天就被强制登出
    const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
    if (Date.now() - parseInt(loginTime) > THIRTY_DAYS) {
      this.logout();
      window.location.href = './login.html';
    }
  }

  async request(method, path, body = null) {
    if (this.mode === 'server') {
      return this.serverRequest(method, path, body);
    }
    return this.localRequest(method, path, body);
  }

  // ---------- 服务器请求 ----------
  async serverRequest(method, path, body = null) {
    const headers = { 'Content-Type': 'application/json' };
    if (this.token) headers['Authorization'] = 'Bearer ' + this.token;
    const options = { method, headers };
    if (body) options.body = JSON.stringify(body);
    const response = await fetch(this.serverUrl + '/api' + path, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      // 401 = 登录态失效（用户不存在/token无效/未登录）：自动清除本地登录态，等待重新连接
      if (response.status === 401 && this.token) this.handleAuthInvalid(data.error || '登录状态已失效');
      throw new Error(data.error || '请求失败');
    }
    return data;
  }

  // 登录态失效处理：清空 token/user 并广播 auth:invalid（同一时刻只触发一次）
  handleAuthInvalid(reason) {
    if (!this.token && !this.user) return;
    console.warn('[api-client] 登录状态失效:', reason);
    this.wsClosedByUser = true;
    try { if (this.ws) this.ws.close(); } catch (e) {}
    this.ws = null;
    this.stopHeartbeat();
    this.token = null;
    this.user = null;
    localStorage.removeItem('auth-token');
    localStorage.removeItem('auth-user');
    localStorage.removeItem('auth-login-time');
    if (window.App && App.toast) App.toast('登录状态已失效: ' + reason + '，请点击「重新连接」重新登录', 'error');
    this.emitLocal('auth:invalid', { reason });
  }

  // 重新连接：清除失效登录态，重新发现数据中心并回到登录页
  async reconnect() {
    this.handleAuthInvalid('用户主动重新连接');
    try { await this.detectMode(); } catch (e) {}
    window.location.href = './login.html';
  }

  // ---------- 本地存储请求（降级模式，保持原逻辑） ----------
  async localRequest(method, path, body = null) {
    const parts = path.split('/').filter(Boolean);
    const resource = parts[0];
    const id = parts[1];

    // 特殊处理
    if (resource === 'health') return { status: 'ok' };
    if (resource === 'tasks' && parts.length > 1 && parts[1] === 'stats') {
      return this.localTaskStats();
    }
    if (resource === 'users' && parts.length > 1 && parts[1] === 'list') {
      return this.localGetUsers();
    }
    if (resource === 'users' && parts.length > 1 && parts[1] === 'create') {
      return this.localCreateUser(body);
    }
    if (resource === 'users' && parts.length > 1 && parts[1] === 'login') {
      return this.localLogin(body);
    }
    if (resource === 'users' && parts.length > 1 && parts[1] === 'register') {
      return this.localRegister(body);
    }
    if (resource === 'departments') {
      if (method === 'GET') return { departments: JSON.parse(localStorage.getItem('wb-departments') || '[]') };
    }

    // 通用CRUD
    const storageKey = 'wb-' + resource;
    let data = JSON.parse(localStorage.getItem(storageKey) || '[]');

    switch (method) {
      case 'GET':
        if (id) {
          const item = data.find(item => item.id === id);
          return { [resource.slice(0, -1)]: item };
        }
        return { [resource]: data };
      case 'POST':
        const newItem = { id: resource + '-' + Date.now(), ...body, createdAt: new Date().toISOString() };
        data.push(newItem);
        localStorage.setItem(storageKey, JSON.stringify(data));
        return { success: true, [resource.slice(0, -1)]: newItem };
      case 'PUT':
        if (id) {
          const idx = data.findIndex(item => item.id === id);
          if (idx !== -1) {
            data[idx] = { ...data[idx], ...body, updatedAt: new Date().toISOString() };
            localStorage.setItem(storageKey, JSON.stringify(data));
            return { success: true };
          }
        }
        throw new Error('项目不存在');
      case 'DELETE':
        if (id) {
          data = data.filter(item => item.id !== id);
          localStorage.setItem(storageKey, JSON.stringify(data));
          return { success: true };
        }
        throw new Error('项目不存在');
    }
  }

  // 本地用户管理
  localGetUsers() {
    const users = JSON.parse(localStorage.getItem('wb-users') || '[]');
    return { users };
  }

  localCreateUser(body) {
    const users = JSON.parse(localStorage.getItem('wb-users') || '[]');
    if (users.find(u => u.username === body.username)) throw new Error('用户名已存在');
    const newUser = { id: 'user-' + Date.now(), ...body, created_at: new Date().toISOString() };
    users.push(newUser);
    localStorage.setItem('wb-users', JSON.stringify(users));
    return { success: true, user: newUser };
  }

  localLogin(body) {
    const users = JSON.parse(localStorage.getItem('wb-users') || '[]');
    const user = users.find(u => u.username === body.username);
    if (!user || user.password !== body.password) throw new Error('用户名或密码错误');
    this.token = 'local-' + Date.now();
    this.user = user;
    localStorage.setItem('auth-token', this.token);
    localStorage.setItem('auth-user', JSON.stringify(user));
    localStorage.setItem('auth-login-time', Date.now().toString());
    return { success: true, token: this.token, user };
  }

  localRegister(body) {
    const users = JSON.parse(localStorage.getItem('wb-users') || '[]');
    if (users.find(u => u.username === body.username)) throw new Error('用户名已存在');
    const newUser = { id: 'user-' + Date.now(), username: body.username, password: body.password, display_name: body.displayName || body.username, role: body.role || 'admin', created_at: new Date().toISOString() };
    users.push(newUser);
    localStorage.setItem('wb-users', JSON.stringify(users));
    return { success: true, user: newUser };
  }

  localTaskStats() {
    const tasks = JSON.parse(localStorage.getItem('wb-tasks') || '[]');
    return { stats: { total: tasks.length, todo: tasks.filter(t => t.status === 'todo').length, doing: tasks.filter(t => t.status === 'doing').length, done: tasks.filter(t => t.status === 'done').length } };
  }

  // ---------- 用户相关 ----------
  async login(username, password) {
    await this.detectMode();
    if (this.mode === 'server') {
      const data = await this.request('POST', '/users/login', { username, password });
      this.token = data.token;
      this.user = data.user;
      localStorage.setItem('auth-token', this.token);
      localStorage.setItem('auth-user', JSON.stringify(this.user));
      localStorage.setItem('auth-login-time', Date.now().toString());
      this.connectWebSocket();
      this.startHeartbeat();
      return data;
    }
    return this.localLogin({ username, password });
  }

  async register(username, password, displayName, role) {
    return this.request('POST', '/users/register', { username, password, displayName, role });
  }

  logout() {
    this.wsClosedByUser = true;
    try { if (this.ws) this.ws.close(); } catch (e) {}
    this.ws = null;
    this.stopHeartbeat();
    this.token = null;
    this.user = null;
    localStorage.removeItem('auth-token');
    localStorage.removeItem('auth-user');
    localStorage.removeItem('auth-login-time');
    localStorage.removeItem('wb-local-mode');
  }

  isLoggedIn() { return !!this.token; }
  getCurrentUser() { return this.user; }

  // ---------- WebSocket 实时通道 ----------
  connectWebSocket() {
    if (this.mode !== 'server' || !this.token || !this.user) return;
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
    this.wsClosedByUser = false;
    try {
      const wsUrl = this.serverUrl.replace(/^http/, 'ws') + '/ws?userId=' + encodeURIComponent(this.user.id) + '&token=' + encodeURIComponent(this.token);
      const ws = new WebSocket(wsUrl);
      this.ws = ws;
      ws.onopen = () => {
        this.wsRetry = 0;
        this.emitLocal('ws:open', {});
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg && msg.type) {
            this.emitLocal(msg.type, msg);
            this.emitLocal('*', msg);
          }
        } catch (e) {}
      };
      ws.onclose = () => {
        this.ws = null;
        if (this.wsClosedByUser) return;
        this.emitLocal('ws:close', { retry: this.wsRetry });
        // 指数退避重连：2s/4s/8s/16s/30s 封顶
        const delay = Math.min(30000, 2000 * Math.pow(2, this.wsRetry++));
        setTimeout(() => { if (this.mode === 'server' && this.token) this.connectWebSocket(); }, delay);
      };
      ws.onerror = () => { try { ws.close(); } catch (e) {} };
    } catch (e) {}
  }

  // 手动重连：重置退避计数并立即重连（供用户点击状态条调用）
  reconnectNow() {
    this.wsRetry = 0;
    if (this.ws) { try { this.ws.close(); } catch (e) {} this.ws = null; }
    if (this.mode === 'server' && this.token) {
      this.connectWebSocket();
    } else {
      // 本地模式下手动重连：强制探测数据中心
      this.detectMode().then(() => {
        if (this.mode === 'server') this.emitLocal('mode:changed', { mode: 'server' });
      });
    }
  }

  on(type, fn) {
    if (!this.wsListeners[type]) this.wsListeners[type] = [];
    this.wsListeners[type].push(fn);
  }

  emitLocal(type, msg) {
    (this.wsListeners[type] || []).forEach(fn => { try { fn(msg); } catch (e) {} });
  }

  // ---------- 心跳 ----------
  startHeartbeat() {
    this.stopHeartbeat();
    if (this.mode !== 'server') return;
    const beat = async () => {
      try {
        await fetch(this.serverUrl + '/api/heartbeat', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(this.token ? { 'Authorization': 'Bearer ' + this.token } : {})
          },
          body: JSON.stringify({
            userId: this.user ? this.user.id : null,
            username: this.user ? (this.user.display_name || this.user.username) : '',
            computer: (typeof navigator !== 'undefined' && navigator.userAgent || '').includes('Windows') ? 'Windows' : 'PC'
          }),
          signal: AbortSignal.timeout(3000)
        });
      } catch (e) {}
    };
    beat();
    this.heartbeatTimer = setInterval(beat, 60000);
  }

  stopHeartbeat() {
    if (this.heartbeatTimer) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = null; }
  }

  // ---------- 任务 ----------
  async getTasks(params = {}) { return this.request('GET', '/tasks'); }
  async createTask(task) { return this.request('POST', '/tasks', task); }
  async updateTask(id, updates) { return this.request('PUT', '/tasks/' + id, updates); }
  async deleteTask(id) { return this.request('DELETE', '/tasks/' + id); }
  async getTaskStats() { return this.request('GET', '/tasks/stats'); }

  // ---------- 标签 ----------
  async getTags() { return this.request('GET', '/tags'); }
  async createTag(tag) { return this.request('POST', '/tags', tag); }
  async deleteTag(id) { return this.request('DELETE', '/tags/' + id); }

  // ---------- 评论 ----------
  async getComments(taskId) { return this.request('GET', '/comments/task/' + taskId); }
  async addComment(taskId, content) { return this.request('POST', '/comments', { taskId, content }); }

  // ---------- 用户管理 ----------
  async getUsers() {
    await this.detectMode();
    return this.request('GET', '/users/list');
  }
  async createUser(data) {
    await this.detectMode();
    return this.request('POST', '/users/create', data);
  }
  async deleteUser(id) { return this.request('DELETE', '/users/' + id); }
  async updateUserRole(id, role) { return this.request('PUT', '/users/' + id + '/role', { role }); }
  async resetPassword(id) { return this.request('PUT', '/users/' + id + '/reset-password', {}); }
  async updateUserDepartment(id, departmentId) { return this.request('PUT', '/users/' + id + '/department', { departmentId }); }
  async updateProfile(displayName) {
    if (this.user) {
      this.user.display_name = displayName;
      localStorage.setItem('auth-user', JSON.stringify(this.user));
    }
    return this.request('PUT', '/users/profile', { displayName });
  }
  async changePassword(oldPassword, newPassword) {
    const r = await this.request('PUT', '/users/password', { oldPassword, newPassword });
    // 服务端改密后 token_version+1：用返回的新 token 保持当前会话，清除改密标记
    if (r && r.token) {
      this.token = r.token;
      localStorage.setItem('auth-token', r.token);
    }
    if (this.user) {
      this.user.mustChangePassword = 0;
      localStorage.setItem('auth-user', JSON.stringify(this.user));
    }
    return r;
  }

  // ---------- 部门（数据中心） ----------
  async getDepartments() {
    if (this.mode !== 'server') return { departments: JSON.parse(localStorage.getItem('wb-departments') || '[]') };
    return this.request('GET', '/departments');
  }
  async createDepartment(name, scheduleEdit) {
    return this.request('POST', '/departments', { name, scheduleEdit: !!scheduleEdit });
  }
  async updateDepartment(id, updates) { return this.request('PUT', '/departments/' + id, updates); }
  async deleteDepartment(id) { return this.request('DELETE', '/departments/' + id); }

  // ---------- 共享排期（数据中心，全员可见） ----------
  async getSchedules() {
    const r = await this.request('GET', '/schedules');
    return { schedules: r.schedules || [], canEdit: r.canEdit !== false };
  }
  async createSchedule(payload) { return this.request('POST', '/schedules', payload); }
  async updateSchedule(id, payload) { return this.request('PUT', '/schedules/' + id, payload); }
  async deleteSchedule(id) { return this.request('DELETE', '/schedules/' + id); }

  // ---------- 项目审批 ----------
  async getApprovals() {
    await this.detectMode();
    return this.request('GET', '/approvals');
  }
  async createApproval(payload) {
    await this.detectMode();
    if (this.mode === 'server') return this.request('POST', '/approvals', payload);
    // 本地模式：补全默认字段后走通用 CRUD
    return this.request('POST', '/approvals', Object.assign(
      { status: 'pending', reviewNote: '', files: [], maker: '' }, payload));
  }
  // 批量创建子项目（服务器模式走专用批量接口；本地模式退化为逐条创建）
  async batchCreateApprovals(payload) {
    await this.detectMode();
    if (this.mode === 'server') return this.request('POST', '/approvals/batch', payload);
    const parentId = payload.parentId;
    const created = [];
    const failed = [];
    for (const name of (payload.names || [])) {
      try {
        const r = await this.createApproval({ name: name, parentId: parentId });
        created.push({ id: r && r.approval ? r.approval.id : '', name: name });
      } catch (e) {
        failed.push({ name: name, error: e.message || '创建失败' });
      }
    }
    return { success: true, total: (payload.names || []).length,
      createdCount: created.length, failedCount: failed.length, created: created, failed: failed };
  }
  async updateApproval(id, updates) { return this.request('PUT', '/approvals/' + id, updates); }
  async deleteApproval(id) { return this.request('DELETE', '/approvals/' + id); }

  async uploadApprovalFile(id, file) {
    if (this.mode !== 'server') return this.localUploadApprovalFile(id, file);
    const buf = await file.arrayBuffer();
    const q = '?name=' + encodeURIComponent(file.name) +
      '&type=' + encodeURIComponent(file.type || 'application/octet-stream');
    return this.serverRequestRaw('POST', '/approvals/' + id + '/upload' + q, buf);
  }

  async deleteApprovalFile(id, fileId) {
    if (this.mode !== 'server') return this.localDeleteApprovalFile(id, fileId);
    return this.request('DELETE', '/approvals/' + id + '/files/' + fileId);
  }

  // 服务器模式附件播放/下载地址（token 走 query，供 video/audio 标签使用）
  approvalFileUrl(id, fileId) {
    if (this.mode !== 'server') return '';
    return this.serverUrl + '/api/approvals/' + id + '/file/' + fileId +
      '?token=' + encodeURIComponent(this.token || '');
  }

  // 项目文件根目录：读配置 / 手动设置 / 原生选择框 / 打开根目录 / 打开项目文件夹
  async getApprovalConfig() {
    await this.detectMode();
    if (this.mode !== 'server') return null;
    return this.request('GET', '/approvals/config');
  }
  async setProjectsRoot(p) {
    await this.detectMode();
    return this.request('POST', '/approvals/projects-root', { path: p });
  }
  async pickProjectsRoot() {
    await this.detectMode();
    return this.request('POST', '/approvals/pick-root', {});
  }
  async openProjectsRoot() {
    await this.detectMode();
    return this.request('POST', '/approvals/open-root', {});
  }
  async openApprovalFolder(id) {
    await this.detectMode();
    return this.request('POST', '/approvals/' + id + '/open-folder', {});
  }

  // 导出项目台账：服务器模式返回 xlsx Blob（仅信息，不含文件本体）；本地模式降级 CSV
  async exportApprovals() {
    await this.detectMode();
    if (this.mode === 'server') {
      const headers = {};
      if (this.token) headers['Authorization'] = 'Bearer ' + this.token;
      const resp = await fetch(this.serverUrl + '/api/approvals/export', { headers });
      if (!resp.ok) {
        let msg = '导出失败';
        try { const j = await resp.json(); if (j && j.error) msg = j.error; } catch (e) {}
        if (resp.status === 401 && this.token) this.handleAuthInvalid(msg);
        throw new Error(msg);
      }
      return { blob: await resp.blob(), ext: 'xlsx' };
    }
    // 本地模式：CSV（UTF-8 BOM，Excel/WPS 可直接打开），同样只含信息不含文件
    const list = JSON.parse(localStorage.getItem('wb-approvals') || '[]');
    const label = { pending: '待审', approved: '通过', rejected: '驳回' };
    const head = ['序号', '项目名称', '制作者', '任务状态', '审批备注', '附件数量',
      '附件清单（仅文件名，文件本体不包含在表格内）', '项目文件夹路径', '创建者', '创建时间', '最后更新时间'];
    const rows = list.map((a, i) => [
      i + 1, a.name || '', a.maker || '未指派', label[a.status] || a.status || '',
      a.reviewNote || '', (a.files || []).length,
      (a.files || []).map((f, n) => (n + 1) + '. ' + (f.name || '未命名')).join('\n'),
      a.projectPath || '', a.creatorName || '',
      String(a.createdAt || '').replace('T', ' ').slice(0, 19),
      String(a.updatedAt || '').replace('T', ' ').slice(0, 19)
    ]);
    const csv = [head].concat(rows).map((r) => r.map((v) => {
      v = String(v == null ? '' : v);
      return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
    }).join(',')).join('\r\n');
    return { blob: new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }), ext: 'csv' };
  }

  // 原始二进制请求（文件上传专用）
  async serverRequestRaw(method, path, buf) {
    const headers = { 'Content-Type': 'application/octet-stream' };
    if (this.token) headers['Authorization'] = 'Bearer ' + this.token;
    const resp = await fetch(this.serverUrl + '/api' + path, { method, headers, body: buf });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      if (resp.status === 401 && this.token) this.handleAuthInvalid(data.error || '登录状态已失效');
      throw new Error(data.error || '请求失败');
    }
    return data;
  }

  // 本地模式：文件转 dataURL 存 localStorage（8MB 以内）
  async localUploadApprovalFile(id, file) {
    if (file.size > 8 * 1024 * 1024) throw new Error('本地模式单文件不能超过 8MB，请连接数据中心后上传大文件');
    const dataUrl = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(new Error('文件读取失败'));
      r.readAsDataURL(file);
    });
    const list = JSON.parse(localStorage.getItem('wb-approvals') || '[]');
    const item = list.find((x) => x.id === id);
    if (!item) throw new Error('审批条目不存在');
    const meta = {
      id: 'file-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8),
      name: file.name, size: file.size, type: file.type || 'application/octet-stream',
      uploadedAt: new Date().toISOString(), dataUrl
    };
    item.files = item.files || [];
    item.files.push(meta);
    localStorage.setItem('wb-approvals', JSON.stringify(list));
    return { success: true, file: meta };
  }

  localDeleteApprovalFile(id, fileId) {
    const list = JSON.parse(localStorage.getItem('wb-approvals') || '[]');
    const item = list.find((x) => x.id === id);
    if (!item) throw new Error('审批条目不存在');
    item.files = (item.files || []).filter((f) => f.id !== fileId);
    localStorage.setItem('wb-approvals', JSON.stringify(list));
    return Promise.resolve({ success: true });
  }

  // ---------- 在线人员 ----------
  async getOnline() {
    if (this.mode !== 'server') return { users: [] };
    const headers = {};
    if (this.token) headers['Authorization'] = 'Bearer ' + this.token;
    const r = await fetch(this.serverUrl + '/api/online', { headers, signal: AbortSignal.timeout(3000) });
    return await r.json();
  }
}

window.apiClient = new WorkbenchAPI();

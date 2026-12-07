/**
 * 数据中心同步客户端
 * - 任务弹窗注入"负责人"下拉（服务器模式下可分配给其他在线/全部用户）
 * - WebSocket 实时订阅：任务分配通知 / 任务变更 / 排期变更 / 在线状态
 * - 左下角连接状态条 + 托盘同步
 * 仅在服务器模式生效；本地模式保持原状
 */
(function () {
  'use strict';
  var serverMode = false;
  var usersCache = [];
  var statusBar = null;
  var onlineCount = 1;

  function isServer() {
    return !!(window.apiClient && window.apiClient.mode === 'server' && window.apiClient.isLoggedIn());
  }

  /* ---------- 任务弹窗注入"负责人"下拉 ---------- */
  function injectAssigneeField() {
    var modal = document.getElementById('taskModal');
    if (!modal || document.getElementById('tmAssignee')) return;
    // 插在"所属项目"所在 row2 之后、备注之前
    var noteLabel = modal.querySelector('label.field-label');
    var anchor = null;
    // 找到包含 tmProject 的 row2
    var projectSel = document.getElementById('tmProject');
    if (projectSel) {
      var row = projectSel.closest('.row2');
      if (row && row.nextElementSibling) anchor = row.nextElementSibling; // 备注 label
    }
    var wrap = document.createElement('div');
    wrap.innerHTML =
      '<label class="field-label">负责人（分配给他人）</label>' +
      '<select class="input" id="tmAssignee"><option value="">我自己</option></select>';
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(wrap, anchor);
    else modal.querySelector('.modal-actions').parentNode.insertBefore(wrap, modal.querySelector('.modal-actions'));
  }

  async function refreshAssigneeOptions(selectedId) {
    var sel = document.getElementById('tmAssignee');
    if (!sel) return;
    if (!isServer()) { sel.parentNode.style.display = 'none'; return; }
    sel.parentNode.style.display = '';
    try {
      var r = await window.apiClient.getUsers();
      usersCache = (r.users || []).map(function (u) {
        return { id: u.id, name: u.display_name || u.username, department: u.department_name || '' };
      });
    } catch (e) { usersCache = []; }
    var me = window.apiClient.getCurrentUser();
    var options = ['<option value="">我自己' + (me ? '（' + App.esc(me.display_name || me.username) + '）' : '') + '</option>'];
    usersCache.forEach(function (u) {
      var isMe = me && u.id === me.id;
      if (isMe) return;
      options.push('<option value="' + App.esc(u.id) + '">' + App.esc(u.name) + (u.department ? ' · ' + App.esc(u.department) : '') + '</option>');
    });
    sel.innerHTML = options.join('');
    if (selectedId) sel.value = selectedId;
  }

  // 监听任务弹窗打开（class 从 hidden 移除）
  function watchTaskModal() {
    var modal = document.getElementById('taskModal');
    if (!modal) return;
    injectAssigneeField();
    new MutationObserver(function () {
      if (!modal.classList.contains('hidden')) {
        // 每次打开都重新确保注入（规避初始化竞态：弹窗早于本脚本初始化被打开）
        injectAssigneeField();
        var editingId = modal.dataset.editingId || '';
        var t = editingId && window.Tasks ? Tasks.current.find(function (x) { return x.id === editingId; }) : null;
        refreshAssigneeOptions(t ? (t.assigneeId || '') : '');
      }
    }).observe(modal, { attributes: true, attributeFilter: ['class'] });
  }

  // 对外暴露：任务编辑器打开前可主动调用，保证"负责人"字段一定存在且选项最新
  window.refreshTaskAssignee = function (selectedId) {
    injectAssigneeField();
    return refreshAssigneeOptions(selectedId || '');
  };

  /* ---------- 左下角状态条 ---------- */
  function ensureStatusBar() {
    if (statusBar) return statusBar;
    statusBar = document.createElement('div');
    statusBar.id = 'dcStatus';
    statusBar.style.cssText = 'position:fixed;bottom:10px;right:10px;padding:6px 12px;background:rgba(0,0,0,0.72);color:#9aa4ad;border-radius:6px;font-size:12px;z-index:9999;cursor:default;display:none;';
    document.body.appendChild(statusBar);
    return statusBar;
  }

  function renderStatus(text, color) {
    var el = ensureStatusBar();
    el.style.display = '';
    el.style.color = color || '#9aa4ad';
    el.textContent = text;
    // 同步托盘
    if (window.electronAPI && window.electronAPI.updateLanStatus) {
      var me = window.apiClient ? window.apiClient.getCurrentUser() : null;
      window.electronAPI.updateLanStatus({ username: me ? (me.display_name || me.username) : '', onlineCount: onlineCount });
    }
  }

  function refreshOnlineCount() {
    if (!isServer()) return;
    window.apiClient.getOnline().then(function (r) {
      onlineCount = (r.users || []).length || 1;
      renderStatus('已连接数据中心 · 在线 ' + onlineCount + ' 人', '#5fb96a');
    }).catch(function () {});
  }

  /* ---------- WS 事件订阅 ---------- */
  function subscribeWs() {
    if (!window.apiClient) return;
    window.apiClient.on('ws:open', function () {
      var el = ensureStatusBar();
      el.style.cursor = 'default';
      el.onclick = null;
      renderStatus('已连接数据中心 · 同步中', '#5fb96a');
      refreshOnlineCount();
    });
    // WS 断开：状态条变红并可点击重连（自动重连仍在后台运行）
    window.apiClient.on('ws:close', function () {
      var el = ensureStatusBar();
      renderStatus('数据中心连接中断 · 点击重连', '#f87171');
      el.style.cursor = 'pointer';
      el.onclick = function () {
        el.style.cursor = 'default';
        el.onclick = null;
        renderStatus('正在重连数据中心...', '#fbbf24');
        window.apiClient.reconnectNow();
      };
    });
    // 本地降级自动恢复：数据中心重新可达后自动刷新页面，找回「我的任务/部门筛选」等服务器功能
    window.apiClient.on('mode:changed', function () {
      var el = ensureStatusBar();
      el.style.cursor = 'default';
      el.onclick = null;
      renderStatus('已连接数据中心 · 同步中', '#5fb96a');
      refreshOnlineCount();
      if (window.Tasks) Tasks.render();
      if (window.Board) Board.invalidate();
      if (window.App && App.toast) App.toast('已重新连接数据中心，服务器模式已恢复', 'ok');
    });
    // task:assigned 定向事件仅作兜底刷新；通知统一由 Tasks.render() 的列表对比检测触发（含自分配场景）
    window.apiClient.on('task:assigned', function () {
      if (window.Tasks) Tasks.render();
      if (window.Board) Board.invalidate();
    });
    // 任务增改删：待办页始终重载；看板仅在当前停留时重载（隐藏页 echarts 初始化尺寸为 0，导航进入时会自行 render）
    window.apiClient.on('task:created', function () { if (window.Tasks) Tasks.render(); if (window.Board) Board.invalidate(); });
    window.apiClient.on('task:updated', function () { if (window.Tasks) Tasks.render(); if (window.Board) Board.invalidate(); });
    window.apiClient.on('task:deleted', function () { if (window.Tasks) Tasks.render(); if (window.Board) Board.invalidate(); });
    // 部门新增/改名/删除或用户调岗：清掉待办页部门缓存并重渲染（含归属部门名与筛选下拉）
    window.apiClient.on('departments:changed', function () {
      if (!window.Tasks) return;
      Tasks._deptsPromise = null;
      Tasks.render();
      if (window.Board) Board.invalidate();
    });
    window.apiClient.on('schedule:changed', function () { if (window.reloadGanttFromServer) reloadGanttFromServer(); });
    window.apiClient.on('user:online', function () { refreshOnlineCount(); });
    window.apiClient.on('user:offline', function () { refreshOnlineCount(); });
  }

  /* ---------- 初始化 ---------- */
  async function init() {
    // 点击桌面通知 → 主进程下发目标页面，导航到对应模块
    if (window.electronAPI && electronAPI.notify && electronAPI.notify.onNavigate) {
      electronAPI.notify.onNavigate(function (page) {
        if (page && window.App && typeof App.navigate === 'function') {
          App.navigate(page);
        }
      });
    }
    try { if (window.apiClient) await window.apiClient.detectMode(); } catch (e) {}
    serverMode = isServer();
    watchTaskModal();
    subscribeWs();
    if (serverMode) {
      renderStatus('已连接数据中心 · 同步中', '#5fb96a');
      refreshOnlineCount();
      setInterval(refreshOnlineCount, 30000);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { setTimeout(init, 500); });
  } else {
    setTimeout(init, 500);
  }
})();

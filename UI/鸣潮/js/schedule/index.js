// 排期管理 - 分组甘特图 v2.2（飞书式分组 + PNG/CSV 导出留存 + 服务器共享）
// 服务器模式：排期数据来自数据中心（全员共享），编辑权限按部门控制；探活失败自动降级本地
var ganttData = [];
var ganttViewMode = 'month';
var ganttScrollOffset = 0; // 视窗平移天数
var ganttCollapsed = JSON.parse(localStorage.getItem('wb-gantt-collapsed') || '{}');
var ganttServerMode = false; // true: 数据中心共享模式
var ganttCanEdit = true;     // 服务器模式下由后端权限判定（admin 或部门开启排期编辑）

// ---------- 服务器/本地数据源初始化 ----------
async function initGanttDataSource() {
  try { if (window.apiClient) await window.apiClient.detectMode(); } catch (e) {}
  ganttServerMode = !!(window.apiClient && window.apiClient.mode === 'server');
  if (ganttServerMode) {
    try {
      var r = await window.apiClient.getSchedules();
      ganttData = r.schedules || [];
      ganttCanEdit = r.canEdit !== false;
      renderGantt();
      return;
    } catch (e) {
      console.warn('排期服务器加载失败，降级本地模式:', e.message);
      ganttServerMode = false;
    }
  }
  // 本地模式
  ganttData = JSON.parse(localStorage.getItem('wb-schedules') || '[]');
  if (ganttData.length === 0) {
    var _t = new Date(); var _y = _t.getFullYear(), _m = _t.getMonth();
    function _d(n) { var r = new Date(_y, _m, n); return gFmt(r); }
    ganttData = [
      { id: gUid(), project: '003、摊牌了，我真的有系统!', name: '剧本',   startDate: _d(1),  endDate: _d(2),  status: 'done',  createdAt: new Date().toISOString() },
      { id: gUid(), project: '003、摊牌了，我真的有系统!', name: '资产',   startDate: _d(2),  endDate: _d(3),  status: 'done',  createdAt: new Date().toISOString() },
      { id: gUid(), project: '003、摊牌了，我真的有系统!', name: '生视频', startDate: _d(3),  endDate: _d(9),  status: 'doing', createdAt: new Date().toISOString() },
      { id: gUid(), project: '003、摊牌了，我真的有系统!', name: '剪辑',   startDate: _d(4),  endDate: _d(10), status: 'doing', createdAt: new Date().toISOString() },
      { id: gUid(), project: '003、摊牌了，我真的有系统!', name: '平台宣发', startDate: _d(7), endDate: _d(12), status: 'todo',  createdAt: new Date().toISOString() },
      { id: gUid(), project: '003、摊牌了，我真的有系统!', name: '异常',   startDate: _d(11), endDate: _d(14), status: 'todo',  createdAt: new Date().toISOString() },
      { id: gUid(), project: '004(三人)、产检遇小三',      name: '剧本',   startDate: _d(5),  endDate: _d(9),  status: 'doing', createdAt: new Date().toISOString() },
      { id: gUid(), project: '004(三人)、产检遇小三',      name: '资产',   startDate: _d(8),  endDate: _d(14), status: 'todo',  createdAt: new Date().toISOString() },
      { id: gUid(), project: '005、我能看见万物弱点',      name: '全案',   startDate: _d(3),  endDate: _d(13), status: 'doing', createdAt: new Date().toISOString() },
      { id: gUid(), project: '005、我能看见万物弱点',      name: '已上线', startDate: _d(14), endDate: _d(16), status: 'done',  createdAt: new Date().toISOString() }
    ];
    saveGantt();
  }
  renderGantt();
}

// 服务器排期变更（WS schedule:changed）后重载
async function reloadGanttFromServer() {
  if (!ganttServerMode || !window.apiClient) return;
  try {
    var r = await window.apiClient.getSchedules();
    ganttData = r.schedules || [];
    ganttCanEdit = r.canEdit !== false;
    renderGantt();
  } catch (e) {}
}
window.reloadGanttFromServer = reloadGanttFromServer;

// ---------- 工具 ----------
function gFmt(d) {
  var y = d.getFullYear(), m = d.getMonth() + 1, dd = d.getDate();
  return y + '-' + String(m).padStart(2, '0') + '-' + String(dd).padStart(2, '0');
}
function gParse(s) {
  var p = String(s || '').split('-');
  return new Date(+p[0], (+p[1] || 1) - 1, +p[2] || 1);
}
function gDayDiff(a, b) { return Math.round((b - a) / 86400000); }
function escHtml(t) {
  var d = document.createElement('div');
  d.textContent = t == null ? '' : t;
  return d.innerHTML;
}
function gSvgEsc(t) {
  return String(t == null ? '' : t)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function gUid() { return 's-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6); }
function gClip(t, maxPx, fontPx) {
  t = String(t == null ? '' : t);
  if (maxPx <= 0) return '';
  var maxChars = Math.floor(maxPx / fontPx);
  if (t.length <= maxChars) return t;
  return maxChars > 1 ? t.slice(0, maxChars - 1) + '…' : '';
}
function gStamp() {
  var d = new Date(), p = function (n) { return String(n).padStart(2, '0'); };
  return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes());
}

// ---------- 示例数据 ----------
// （示例数据已移入 initGanttDataSource 的本地模式分支，服务器模式不注入）

function saveGantt() {
  localStorage.setItem('wb-schedules', JSON.stringify(ganttData));
}

function gRequireEditPermission() {
  if (ganttServerMode && !ganttCanEdit) {
    alert('当前部门没有排期编辑权限，请联系管理员在数据中心开启');
    return false;
  }
  return true;
}

// ---------- 弹窗：添加 / 编辑 ----------
function refreshProjectDatalist() {
  var dl = document.getElementById('scheduleProjectList');
  if (!dl) return;
  var names = {};
  ganttData.forEach(function (t) { if (t.project) names[t.project] = 1; });
  dl.innerHTML = Object.keys(names).map(function (n) { return '<option value="' + escHtml(n) + '"></option>'; }).join('');
}

// mode: {editId} 编辑 | {project} 新增并预填项目 | {} 纯新增
function openScheduleModal(opts) {
  opts = opts || {};
  if (!gRequireEditPermission()) return;
  var modal = document.getElementById('addScheduleModal');
  if (!modal) return;
  refreshProjectDatalist();

  var editTask = opts.editId ? ganttData.find(function (t) { return t.id === opts.editId; }) : null;
  document.getElementById('scheduleEditId').value = editTask ? editTask.id : '';
  document.getElementById('scheduleModalTitle').textContent = editTask ? '编辑排期' : '添加排期';
  document.getElementById('scheduleProject').value = editTask ? editTask.project : (opts.project || '');
  document.getElementById('scheduleName').value = editTask ? editTask.name : '';
  document.getElementById('scheduleStart').value = editTask ? editTask.startDate : gFmt(new Date());
  document.getElementById('scheduleEnd').value = editTask ? editTask.endDate : '';
  document.getElementById('scheduleStatus').value = editTask ? editTask.status : 'todo';

  var delBtn = document.getElementById('deleteScheduleBtn');
  if (delBtn) {
    delBtn.style.display = editTask ? '' : 'none';
    delBtn.onclick = function () { deleteScheduleById(editTask && editTask.id); };
  }
  modal.classList.remove('hidden');
  if (!editTask) document.getElementById('scheduleProject').focus();
}

function hideAddScheduleModal() {
  var modal = document.getElementById('addScheduleModal');
  if (modal) modal.classList.add('hidden');
}

async function submitSchedule() {
  var editId = document.getElementById('scheduleEditId').value;
  var project = document.getElementById('scheduleProject').value.trim();
  var name = document.getElementById('scheduleName').value.trim();
  var start = document.getElementById('scheduleStart').value;
  var end = document.getElementById('scheduleEnd').value;
  var status = document.getElementById('scheduleStatus').value;

  if (!name || !start || !end) { alert('请填写任务名称和起止日期'); return; }
  if (end < start) { alert('结束日期不能早于开始日期'); return; }
  if (!gRequireEditPermission()) return;

  // 服务器模式：写数据中心（全员共享），成功后以服务器返回为准更新本地
  if (ganttServerMode && window.apiClient) {
    try {
      var payload = { project: project || '未分组', name: name, startDate: start, endDate: end, status: status };
      var r = editId
        ? await window.apiClient.updateSchedule(editId, payload)
        : await window.apiClient.createSchedule(payload);
      if (r && r.schedule) {
        if (editId) {
          var idx = ganttData.findIndex(function (t) { return t.id === editId; });
          if (idx >= 0) ganttData[idx] = r.schedule; else ganttData.push(r.schedule);
        } else {
          ganttData.push(r.schedule);
        }
      }
      hideAddScheduleModal(); renderGantt();
    } catch (e) {
      alert(e.message || '保存失败');
    }
    return;
  }

  // 本地模式
  if (editId) {
    var task = ganttData.find(function (t) { return t.id === editId; });
    if (task) { task.project = project || '未分组'; task.name = name; task.startDate = start; task.endDate = end; task.status = status; }
  } else {
    ganttData.push({ id: gUid(), project: project || '未分组', name: name, startDate: start, endDate: end, status: status, createdAt: new Date().toISOString() });
  }
  saveGantt(); hideAddScheduleModal(); renderGantt();
}

async function deleteScheduleById(id) {
  if (!id || !confirm('确定删除这条排期？')) return;
  if (!gRequireEditPermission()) return;

  // 服务器模式
  if (ganttServerMode && window.apiClient) {
    try {
      await window.apiClient.deleteSchedule(id);
      ganttData = ganttData.filter(function (s) { return s.id !== id; });
      hideAddScheduleModal(); renderGantt();
    } catch (e) {
      alert(e.message || '删除失败');
    }
    return;
  }

  // 本地模式
  ganttData = ganttData.filter(function (s) { return s.id !== id; });
  saveGantt(); hideAddScheduleModal(); renderGantt();
}

async function toggleScheduleStatus(id) {
  if (!gRequireEditPermission()) return;
  var item = ganttData.find(function (s) { return s.id === id; });
  if (!item) return;
  var order = { todo: 'doing', doing: 'done', done: 'todo' };
  var next = order[item.status] || 'todo';

  // 服务器模式
  if (ganttServerMode && window.apiClient) {
    try {
      var r = await window.apiClient.updateSchedule(id, { status: next });
      if (r && r.schedule) item = r.schedule;
      var idx = ganttData.findIndex(function (s) { return s.id === id; });
      if (idx >= 0) ganttData[idx] = item;
      renderGantt();
    } catch (e) {
      alert(e.message || '更新失败');
    }
    return;
  }

  // 本地模式
  item.status = next;
  saveGantt(); renderGantt();
}

// ---------- 视图控制 ----------
function setGanttView(mode) { ganttViewMode = mode; ganttScrollOffset = 0; renderGantt(); }
function scrollGantt(days) { ganttScrollOffset += days; renderGantt(); }
function goToday() { ganttScrollOffset = 0; renderGantt(); }
function toggleGanttGroup(project) {
  ganttCollapsed[project] = !ganttCollapsed[project];
  localStorage.setItem('wb-gantt-collapsed', JSON.stringify(ganttCollapsed));
  renderGantt();
}

// ---------- 布局计算（渲染与导出共用） ----------
var G_LABEL_W = 230, G_HEAD_H = 55, G_ROW_H = 34;
var G_COLORS = {
  bg: '#141518', headBg: '#1b1d21', labelBg: '#17181c', groupBg: '#20222a',
  groupText: '#f5c451', line: '#333', rowLine: '#1e2024', text: '#d8dbe0',
  sub: '#6d737c', today: '#4da3ff', weekend: 'rgba(255,255,255,0.05)',
  barDone: '#2fbf71', barOver: '#e5484d', barDoing: '#3b9eff', barTodo: '#6b7787'
};

function gLayout() {
  var today = new Date(); today.setHours(0, 0, 0, 0);
  var minT = today.getTime(), maxT = today.getTime();
  ganttData.forEach(function (t) {
    var s = gParse(t.startDate).getTime(), e = gParse(t.endDate).getTime();
    if (s < minT) minT = s;
    if (e > maxT) maxT = e;
  });
  var offsetMs = ganttScrollOffset * 86400000;
  var startDate = new Date(minT - 10 * 86400000 + offsetMs);
  var endDate = new Date(maxT + 21 * 86400000 + offsetMs);
  var totalDays = gDayDiff(startDate, endDate) + 1;
  var dayWidth = { week: 44, month: 26, quarter: 13, year: 5 }[ganttViewMode] || 26;

  var headers = [], d = new Date(startDate);
  for (var i = 0; i < totalDays; i++) {
    headers.push({ time: d.getTime(), day: d.getDate(), dow: d.getDay(), y: d.getFullYear(), m: d.getMonth() });
    d.setDate(d.getDate() + 1);
  }
  var monthSegs = [];
  headers.forEach(function (h, idx) {
    var key = h.y + '-' + h.m;
    if (!monthSegs.length || monthSegs[monthSegs.length - 1].key !== key) {
      monthSegs.push({ key: key, label: h.y + '年' + (h.m + 1) + '月', start: idx, count: 1 });
    } else { monthSegs[monthSegs.length - 1].count++; }
  });

  var groups = [], groupMap = {};
  ganttData.forEach(function (t) {
    var g = t.project || '未分组';
    if (!groupMap[g]) { groupMap[g] = []; groups.push(g); }
    groupMap[g].push(t);
  });

  return {
    today: today, startDate: startDate, totalDays: totalDays, dayWidth: dayWidth,
    headers: headers, monthSegs: monthSegs, groups: groups, groupMap: groupMap,
    todayOff: gDayDiff(startDate, today), gridWidth: totalDays * dayWidth
  };
}

// ---------- 主渲染 ----------
function renderGantt() {
  var container = document.getElementById('ganttContainer');
  if (!container) return;
  var L = gLayout();
  var today = L.today, startDate = L.startDate, totalDays = L.totalDays, dayWidth = L.dayWidth;

  var html = '';
  // 工具栏
  html += '<div class="gantt-toolbar">';
  html += '<div class="gantt-views">';
  var viewLabels = { week: '周', month: '月', quarter: '季', year: '年' };
  Object.keys(viewLabels).forEach(function (m) {
    html += '<button class="btn btn-sm ' + (m === ganttViewMode ? 'active' : '') + '" onclick="setGanttView(\'' + m + '\')">' + viewLabels[m] + '</button>';
  });
  html += '<button class="btn btn-sm" onclick="goToday()" style="margin-left:8px;">今天</button>';
  html += '<button class="btn btn-sm" onclick="scrollGantt(-30)">◀</button>';
  html += '<button class="btn btn-sm" onclick="scrollGantt(30)">▶</button>';
  if (ganttCanEdit) {
    html += '<button class="btn btn-sm" onclick="openScheduleModal({})" style="margin-left:8px;">＋ 添加排期</button>';
  } else if (ganttServerMode) {
    html += '<span class="muted" style="margin-left:8px;font-size:12px;">只读模式（未授予「可编辑排期」权限）</span>';
  }
  html += '</div>';
  html += '<div class="gantt-views">';
  html += '<button class="btn btn-sm" onclick="exportGanttPNG()" title="导出当前甘特图为图片">⬇ 图片</button>';
  html += '<button class="btn btn-sm" onclick="exportGanttCSV()" title="导出全部排期为 CSV 表格">⬇ CSV</button>';
  html += '</div>';
  html += '</div>';

  // 主体
  html += '<div class="gantt-body"><div class="gantt-canvas" style="min-width:' + (G_LABEL_W + L.gridWidth + 2) + 'px;">';

  // 周末阴影层
  html += '<div class="gt-weekend-layer" style="left:' + G_LABEL_W + 'px;width:' + L.gridWidth + 'px;">';
  L.headers.forEach(function (h, idx) {
    if (h.dow === 0 || h.dow === 6) {
      html += '<div class="gt-weekend-cell" style="left:' + (idx * dayWidth) + 'px;width:' + dayWidth + 'px;"></div>';
    }
  });
  html += '</div>';

  // 今天线
  if (L.todayOff >= 0 && L.todayOff < totalDays) {
    html += '<div class="gt-today-line" style="left:' + (G_LABEL_W + L.todayOff * dayWidth + dayWidth / 2) + 'px;"></div>';
  }

  // 表头
  html += '<div class="gt-head">';
  html += '<div class="gt-head-label">需求</div>';
  html += '<div style="flex:1;">';
  html += '<div class="gt-months">';
  L.monthSegs.forEach(function (seg) {
    html += '<div class="gt-month-seg" style="width:' + (seg.count * dayWidth) + 'px;">' + seg.label + '</div>';
  });
  html += '</div><div class="gt-days">';
  L.headers.forEach(function (h, idx) {
    var cls = 'gt-day-cell' + (h.time === today.getTime() ? ' today' : '') + (h.day === 1 ? ' d1' : '');
    var show = dayWidth >= 13 || h.day === 1 || h.day === 15;
    html += '<div class="' + cls + '" style="width:' + dayWidth + 'px;">' + (show ? h.day : '') + '</div>';
  });
  html += '</div></div></div>';

  // 分组行
  L.groups.forEach(function (project) {
    var tasks = L.groupMap[project];
    var collapsed = !!ganttCollapsed[project];

    html += '<div class="gt-group-head">';
    html += '<div class="gt-label" onclick="toggleGanttGroup(\'' + escHtml(project).replace(/'/g, '&#39;') + '\')">';
    html += '<span class="gt-group-caret">' + (collapsed ? '▶' : '▼') + '</span>';
    html += '<span class="gt-row-name">' + escHtml(project) + '</span>';
    html += '<span class="gt-group-count">' + tasks.length + '</span>';
    if (ganttCanEdit) {
      html += '<button class="gt-add-task-btn" onclick="event.stopPropagation(); openScheduleModal({project:\'' + escHtml(project).replace(/'/g, '&#39;') + '\'})">＋ 任务</button>';
    }
    html += '</div>';
    html += '<div style="flex:1;height:' + G_ROW_H + 'px;"></div></div>';

    if (collapsed) return;

    tasks.forEach(function (task, ti) {
      var sT = gParse(task.startDate), eT = gParse(task.endDate);
      var startOff = gDayDiff(startDate, sT);
      var endOff = gDayDiff(startDate, eT);
      var duration = gDayDiff(sT, eT) + 1;
      var isDone = task.status === 'done';
      var isOver = !isDone && eT < today;
      var barColor = isDone ? G_COLORS.barDone : (isOver ? G_COLORS.barOver : (task.status === 'doing' ? G_COLORS.barDoing : G_COLORS.barTodo));
      var statusText = { todo: '待开始', doing: '进行中', done: '已完成' }[task.status] || task.status;

      var visStart = Math.max(0, startOff);
      var visEnd = Math.min(totalDays - 1, endOff);
      var barVisible = visEnd >= 0 && visStart < totalDays;

      html += '<div class="gt-row">';
      html += '<div class="gt-label">';
      html += '<span class="gt-row-idx">' + (ti + 1) + '</span>';
      html += '<span class="gt-row-name"' + (isDone ? ' style="text-decoration:line-through;opacity:.55;"' : '') + '>' + escHtml(task.name) + '</span>';
      html += '<span class="gt-status-tag gt-status-' + task.status + '">' + statusText + '</span>';
      if (ganttCanEdit) {
        html += '<span class="gt-row-ops">';
        html += '<button class="gt-op-btn" title="切换状态" onclick="toggleScheduleStatus(\'' + task.id + '\')">' + (isDone ? '↺' : '✓') + '</button>';
        html += '<button class="gt-op-btn" title="编辑" onclick="openScheduleModal({editId:\'' + task.id + '\'})">编辑</button>';
        html += '<button class="gt-op-btn" title="删除" style="color:#ff6b6f;" onclick="deleteScheduleById(\'' + task.id + '\')">删除</button>';
        html += '</span>';
      }
      html += '</div>';
      html += '<div class="gt-cells">';
      if (barVisible) {
        var barLeft = visStart * dayWidth;
        var barWidth = (visEnd - visStart + 1) * dayWidth;
        html += '<div class="gt-bar" style="left:' + barLeft + 'px;width:' + barWidth + 'px;background:' + barColor + ';"';
        html += ' title="' + escHtml(task.name) + ' · ' + task.startDate + ' ~ ' + task.endDate + ' · ' + duration + ' 工作日"';
        if (ganttCanEdit) html += ' onclick="openScheduleModal({editId:\'' + task.id + '\'})"';
        if (barWidth >= 60) html += '<span class="gt-bar-name">' + escHtml(task.name) + '</span>';
        if (barWidth >= 46) html += '<span class="gt-bar-dur">' + duration + ' 工作日</span>';
        html += '</div>';
      }
      html += '</div></div>';
    });
  });

  html += '</div></div>';

  if (ganttData.length === 0) {
    html = '<div class="gt-empty">暂无排期 · 点击右上角「添加排期」创建第一个任务</div>' + html;
  }

  container.innerHTML = html;
}

// ---------- 导出：PNG（SVG 重绘快照 → canvas） ----------
function gDownload(href, filename) {
  var a = document.createElement('a');
  a.href = href; a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(function () { a.remove(); }, 100);
}

function exportGanttPNG() {
  if (!ganttData.length) { alert('暂无排期数据'); return; }
  var L = gLayout();
  var C = G_COLORS;
  var W = G_LABEL_W + L.gridWidth;
  var titleH = 46;
  var rowsH = 0;
  L.groups.forEach(function (p) { rowsH += G_ROW_H; if (!ganttCollapsed[p]) rowsH += L.groupMap[p].length * G_ROW_H; });
  var H = titleH + G_HEAD_H + rowsH + 8;

  var s = [];
  s.push('<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">');
  s.push('<rect width="' + W + '" height="' + H + '" fill="' + C.bg + '"/>');
  // 标题
  s.push('<text x="12" y="24" font-size="15" font-weight="bold" fill="#e8eaed" font-family="sans-serif">排期甘特图</text>');
  s.push('<text x="98" y="24" font-size="12" fill="' + C.sub + '" font-family="sans-serif">导出于 ' + gFmt(new Date()) + '</text>');
  var doneN = ganttData.filter(function (x) { return x.status === 'done'; }).length;
  var doingN = ganttData.filter(function (x) { return x.status === 'doing'; }).length;
  var overN = ganttData.filter(function (x) { return x.status !== 'done' && gParse(x.endDate) < L.today; }).length;
  s.push('<text x="' + (W - 12) + '" y="24" text-anchor="end" font-size="12" fill="' + C.sub + '" font-family="sans-serif">任务 ' + ganttData.length + ' · 进行中 ' + doingN + ' · 已完成 ' + doneN + ' · 超时 ' + overN + '</text>');

  // 表头背景
  s.push('<rect x="0" y="' + titleH + '" width="' + W + '" height="' + G_HEAD_H + '" fill="' + C.headBg + '"/>');
  s.push('<line x1="0" y1="' + (titleH + G_HEAD_H) + '" x2="' + W + '" y2="' + (titleH + G_HEAD_H) + '" stroke="' + C.line + '"/>');
  // 表头左列
  s.push('<rect x="0" y="' + titleH + '" width="' + G_LABEL_W + '" height="' + G_HEAD_H + '" fill="' + C.headBg + '"/>');
  s.push('<text x="12" y="' + (titleH + G_HEAD_H / 2 + 4) + '" font-size="12" fill="#9aa0a8" font-family="sans-serif">需求</text>');
  s.push('<line x1="' + G_LABEL_W + '" y1="' + titleH + '" x2="' + G_LABEL_W + '" y2="' + (H - 8) + '" stroke="' + C.line + '"/>');

  // 月份段
  L.monthSegs.forEach(function (seg) {
    var x = G_LABEL_W + seg.start * L.dayWidth, w = seg.count * L.dayWidth;
    if (w * L.dayWidth >= 0) {
      s.push('<text x="' + (x + w / 2) + '" y="' + (titleH + 15) + '" text-anchor="middle" font-size="11" fill="#9aa0a8" font-family="sans-serif">' + (w >= 44 ? gSvgEsc(seg.label) : '') + '</text>');
    }
    s.push('<line x1="' + x + '" y1="' + (titleH + 24) + '" x2="' + x + '" y2="' + (titleH + G_HEAD_H) + '" stroke="#26282c"/>');
  });
  s.push('<line x1="0" y1="' + (titleH + 24) + '" x2="' + W + '" y2="' + (titleH + 24) + '" stroke="#26282c"/>');
  // 日号
  L.headers.forEach(function (h, idx) {
    var x = G_LABEL_W + idx * L.dayWidth;
    if (h.time === L.today.getTime()) {
      s.push('<rect x="' + x + '" y="' + (titleH + 24) + '" width="' + L.dayWidth + '" height="30" fill="rgba(77,163,255,0.12)"/>');
    }
    var show = L.dayWidth >= 13 || h.day === 1 || h.day === 15;
    if (show) {
      var color = h.time === L.today.getTime() ? C.today : (h.day === 1 ? '#9aa0a8' : C.sub);
      s.push('<text x="' + (x + L.dayWidth / 2) + '" y="' + (titleH + 43) + '" text-anchor="middle" font-size="10" fill="' + color + '" font-family="sans-serif">' + h.day + '</text>');
    }
    s.push('<line x1="' + x + '" y1="' + (titleH + 24) + '" x2="' + x + '" y2="' + (H - 8) + '" stroke="#202226" stroke-width="0.5"/>');
  });

  // 周末列
  L.headers.forEach(function (h, idx) {
    if (h.dow === 0 || h.dow === 6) {
      s.push('<rect x="' + (G_LABEL_W + idx * L.dayWidth) + '" y="' + (titleH + G_HEAD_H) + '" width="' + L.dayWidth + '" height="' + rowsH + '" fill="' + C.weekend + '"/>');
    }
  });
  // 今天线
  if (L.todayOff >= 0 && L.todayOff < L.totalDays) {
    var tx = G_LABEL_W + L.todayOff * L.dayWidth + L.dayWidth / 2;
    s.push('<line x1="' + tx + '" y1="' + titleH + '" x2="' + tx + '" y2="' + (H - 8) + '" stroke="' + C.today + '" stroke-width="2"/>');
  }

  // 分组与任务
  var y = titleH + G_HEAD_H;
  L.groups.forEach(function (project) {
    var tasks = L.groupMap[project];
    // 组头
    s.push('<rect x="0" y="' + y + '" width="' + W + '" height="' + G_ROW_H + '" fill="rgba(245,166,35,0.06)"/>');
    s.push('<rect x="0" y="' + y + '" width="' + G_LABEL_W + '" height="' + G_ROW_H + '" fill="' + C.groupBg + '"/>');
    s.push('<text x="12" y="' + (y + G_ROW_H / 2 + 4) + '" font-size="13" font-weight="bold" fill="' + C.groupText + '" font-family="sans-serif">' + gSvgEsc(gClip('▼ ' + project + ' (' + tasks.length + ')', G_LABEL_W - 24, 13)) + '</text>');
    s.push('<line x1="0" y1="' + (y + G_ROW_H) + '" x2="' + W + '" y2="' + (y + G_ROW_H) + '" stroke="#2c2e33"/>');
    y += G_ROW_H;
    if (ganttCollapsed[project]) return;

    tasks.forEach(function (task, ti) {
      // 行背景 + 左列
      s.push('<rect x="0" y="' + y + '" width="' + G_LABEL_W + '" height="' + G_ROW_H + '" fill="' + C.labelBg + '"/>');
      s.push('<text x="' + (G_LABEL_W - 10) + '" y="' + (y + G_ROW_H / 2 + 4) + '" text-anchor="end" font-size="13" fill="' + C.text + '" font-family="sans-serif">' + gSvgEsc(gClip((ti + 1) + '  ' + task.name, G_LABEL_W - 40, 13)) + '</text>');
      s.push('<line x1="0" y1="' + (y + G_ROW_H) + '" x2="' + W + '" y2="' + (y + G_ROW_H) + '" stroke="' + C.rowLine + '"/>');

      // 条
      var startOff = gDayDiff(L.startDate, gParse(task.startDate));
      var endOff = gDayDiff(L.startDate, gParse(task.endDate));
      var duration = gDayDiff(gParse(task.startDate), gParse(task.endDate)) + 1;
      var isDone = task.status === 'done';
      var isOver = !isDone && gParse(task.endDate) < L.today;
      var barColor = isDone ? C.barDone : (isOver ? C.barOver : (task.status === 'doing' ? C.barDoing : C.barTodo));
      var visStart = Math.max(0, startOff), visEnd = Math.min(L.totalDays - 1, endOff);
      if (visEnd >= 0 && visStart < L.totalDays) {
        var bx = G_LABEL_W + visStart * L.dayWidth;
        var bw = (visEnd - visStart + 1) * L.dayWidth;
        s.push('<rect x="' + bx + '" y="' + (y + 7) + '" width="' + bw + '" height="20" rx="3" fill="' + barColor + '"/>');
        if (bw >= 60) s.push('<text x="' + (bx + 8) + '" y="' + (y + 21) + '" font-size="11" fill="#fff" font-family="sans-serif">' + gSvgEsc(gClip(task.name, bw * 0.5, 11)) + '</text>');
        if (bw >= 46) s.push('<text x="' + (bx + bw - 8) + '" y="' + (y + 21) + '" text-anchor="end" font-size="11" fill="rgba(255,255,255,0.95)" font-family="sans-serif">' + duration + ' 工作日</text>');
      }
      y += G_ROW_H;
    });
  });

  s.push('</svg>');
  var svgStr = s.join('');

  try {
    var blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var img = new Image();
    img.onload = function () {
      var scale = 2;
      var cv = document.createElement('canvas');
      cv.width = W * scale; cv.height = H * scale;
      var ctx = cv.getContext('2d');
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, W, H);
      URL.revokeObjectURL(url);
      try {
        gDownload(cv.toDataURL('image/png'), '排期甘特图_' + gStamp() + '.png');
      } catch (e) {
        console.error('PNG 编码失败', e);
        alert('导出图片失败：' + e.message);
      }
    };
    img.onerror = function () { URL.revokeObjectURL(url); alert('渲染导出图片失败'); };
    img.src = url;
  } catch (e) {
    console.error('导出失败', e);
    alert('导出失败：' + e.message);
  }
}

// ---------- 导出：CSV ----------
function exportGanttCSV() {
  if (!ganttData.length) { alert('暂无排期数据'); return; }
  var statusText = { todo: '待开始', doing: '进行中', done: '已完成' };
  var today = new Date(); today.setHours(0, 0, 0, 0);
  var rows = [['项目', '任务', '开始日期', '结束日期', '状态', '工期(天)', '是否超时']];
  ganttData.forEach(function (t) {
    var dur = gDayDiff(gParse(t.startDate), gParse(t.endDate)) + 1;
    var over = t.status !== 'done' && gParse(t.endDate) < today ? '是' : '';
    rows.push([t.project || '未分组', t.name, t.startDate, t.endDate, statusText[t.status] || t.status, dur, over]);
  });
  var csv = '\uFEFF' + rows.map(function (r) {
    return r.map(function (c) { return '"' + String(c == null ? '' : c).replace(/"/g, '""') + '"'; }).join(',');
  }).join('\r\n');
  var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  var url = URL.createObjectURL(blob);
  gDownload(url, '排期记录_' + gStamp() + '.csv');
  setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
}

// 导航进入排期模块时 App 会调用 window.Schedule.render()：
// 重新探测模式并拉取最新数据（服务器模式从数据中心拉，保证从其他页面切回时是最新）
window.Schedule = {
  render: function () { initGanttDataSource(); }
};

document.addEventListener('DOMContentLoaded', function () {
  // 必须走 initGanttDataSource：内部 detectMode 判定服务器模式并从数据中心拉取。
  // 若直接 renderGantt()，ganttServerMode 恒为 false、ganttData 恒为空，排期会退化成各机本地数据、无法同步。
  initGanttDataSource();
  var btn = document.getElementById('addScheduleBtn');
  if (btn) btn.onclick = function () { openScheduleModal({}); };
  var modal = document.getElementById('addScheduleModal');
  if (modal) modal.addEventListener('click', function (e) { if (e.target === modal) hideAddScheduleModal(); });
});

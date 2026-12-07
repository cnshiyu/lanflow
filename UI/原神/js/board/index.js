'use strict';

/* ============ 工作进度看板 ============ */

const Board = {
  charts: {},
  tasks: [],

  serverActive() {
    return !!(window.apiClient && window.apiClient.mode === 'server' && window.apiClient.isLoggedIn());
  },

  // 服务器返回 snake_case 原始列 + 部分 camelCase 别名，统一归一化，保证看板/图表口径一致
  normalizeTask(t) {
    return {
      ...t,
      dueDate: t.dueDate || t.due_date || null,
      completedAt: t.completedAt || t.completed_at || null,
      createdAt: t.createdAt || t.created_at || null,
      projectId: t.projectId || t.project_id || null
    };
  },

  async loadTasks() {
    if (this.serverActive()) {
      try {
        const r = await window.apiClient.getTasks();
        return (r.tasks || []).map((t) => this.normalizeTask(t));
      } catch (e) {
        console.warn('看板加载服务器任务失败，降级本地:', e.message);
      }
    }
    return window.api.store.list('tasks');
  },

  // 数据变更后若正停留在看板页则立即重载（WS 事件 / 任务页改动均会调用）
  invalidate() {
    const page = document.getElementById('page-board');
    if (page && page.classList.contains('active')) this.render();
  },

  async render() {
    this.tasks = await this.loadTasks();
    this.renderKanban();
    await this.renderCharts();
    this.bindDrag();
  },

  kanTasks(status) {
    return this.tasks.filter((t) => t.status === status)
      .sort((a, b) => {
        const pr = { high: 0, medium: 1, low: 2 };
        if (pr[a.priority] !== pr[b.priority]) return pr[a.priority] - pr[b.priority];
        return (a.dueDate || '9999') < (b.dueDate || '9999') ? -1 : 1;
      });
  },

  renderKanban() {
    const today = App.todayStr();
    const cols = { todo: 'kanTodo', doing: 'kanDoing', done: 'kanDone' };
    ['todo', 'doing', 'done'].forEach((s) => {
      const items = this.kanTasks(s);
      document.getElementById(`cnt${s[0].toUpperCase() + s.slice(1)}`).textContent = items.length;
      const box = document.getElementById(cols[s]);
      if (items.length === 0) {
        box.innerHTML = `<div class="kan-col-hint">拖拽任务到这里</div>`;
        return;
      }
      box.innerHTML = items.map((t) => {
        const overdue = t.dueDate && t.dueDate < today && s !== 'done';
        const pName = App.projectName(t.projectId);
        const rarity = { high: 6, medium: 4, low: 2 }[t.priority] || 2;
        const rarityStars = Array.from({ length: rarity }, () => '<i></i>').join('');
        // 只读任务（非负责人/非管理员）不可拖拽改状态
        const editable = !window.Tasks || Tasks.canEditTask(t);
        const deptPrefix = t.ownerDepartmentName ? App.esc(t.ownerDepartmentName) + ' · ' : '';
        const ownerTag = t.assigneeName
          ? `<span class="tag" style="border-color:#4d8a6b;color:#7fd1a1;">👤 ${deptPrefix}${App.esc(t.assigneeName)}</span>`
          : '';
        return `
        <div class="kan-card priority-${t.priority}" draggable="${editable}" data-id="${t.id}" style="${editable ? '' : 'opacity:.65;'}" title="${editable ? '' : '仅负责人或管理员可修改'}">
          <div class="k-title">${App.esc(t.title)}</div>
          <div class="k-meta">
            <span class="tag ${t.priority}">${App.priorityLabel(t.priority)}</span>
            <span class="rarity-stars compact" title="${rarity}星优先级" aria-label="${rarity}星优先级">${rarityStars}</span>
            ${t.dueDate ? `<span class="due ${overdue ? 'over' : ''}">DUE ${App.fmtDate(t.dueDate)}</span>` : ''}
            ${pName ? `<span class="tag project">📁 ${App.esc(pName)}</span>` : ''}
            ${ownerTag}
          </div>
        </div>`;
      }).join('');
    });
  },

  // 列为静态节点、卡片随 render 重建：用一次性事件委托绑定。
  // 之前每次 render 都给静态列叠加一套 drop 监听，N 次 render 后一次拖放
  // 会触发 N 个处理器 → N 次 updateTask + N 个提示（弹窗轰炸）。
  bindDrag() {
    if (this._dragBound) return;
    const page = document.getElementById('page-board');
    if (!page) return;
    this._dragBound = true;

    page.addEventListener('dragstart', (e) => {
      const card = e.target.closest('.kan-card');
      if (!card) return;
      card.classList.add('dragging');
      e.dataTransfer.setData('text/plain', card.dataset.id);
    });
    page.addEventListener('dragend', (e) => {
      const card = e.target.closest('.kan-card');
      if (card) card.classList.remove('dragging');
    });
    page.addEventListener('dragover', (e) => {
      const col = e.target.closest('.kanban-col');
      if (!col) return;
      e.preventDefault();
      col.classList.add('drag-over');
    });
    page.addEventListener('dragleave', (e) => {
      const col = e.target.closest('.kanban-col');
      if (!col) return;
      if (!col.contains(e.relatedTarget)) col.classList.remove('drag-over');
    });
    page.addEventListener('drop', async (e) => {
      const col = e.target.closest('.kanban-col');
      if (!col) return;
      e.preventDefault();
      col.classList.remove('drag-over');
      const id = e.dataTransfer.getData('text/plain');
      if (!id) return;
      const status = col.dataset.status;
      const t = this.tasks.find((x) => x.id === id);
      if (!t || t.status === status) return;
      // 只读任务禁止拖拽改状态（服务端同样会拒绝）
      if (window.Tasks && !Tasks.canEditTask(t)) {
        App.toast('只能修改分配给自己的任务', 'error');
        this.renderKanban();
        return;
      }
      const completedAt = status === 'done' ? new Date().toISOString() : (status === 'doing' ? (t.completedAt || null) : null);
      if (this.serverActive()) {
        await window.apiClient.updateTask(id, { status, completedAt });
        // WS 广播会刷新所有客户端；本地同时刷新待办与看板，避免等广播回环
        if (window.Tasks) Tasks.render();
      } else {
        await window.api.store.update('tasks', id, { status, completedAt });
        if (status === 'done') {
          await window.api.store.create('activity', { date: App.todayStr(), taskId: id, action: '完成', content: `完成任务：${t.title}` });
        }
      }
      App.toast(`已移至「${status === 'todo' ? '待办' : status === 'doing' ? '进行中' : '已完成'}」`, 'ok');
      this.render();
    });
  },

  // 与本地 store.taskStats 同口径，但数据源为当前任务列表（服务器/本地通用）
  computeStats(tasks) {
    const day = (offset = 0) => {
      const d = new Date();
      d.setDate(d.getDate() + offset);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const today = day(0);
    const stats = { total: tasks.length, todo: 0, doing: 0, done: 0, doneToday: 0, overdue: 0, byPriority: { high: 0, medium: 0, low: 0 }, last7Days: [] };
    const dayMap = {};
    for (let i = 6; i >= 0; i -= 1) dayMap[day(-i)] = { date: day(-i), done: 0, created: 0 };
    tasks.forEach((task) => {
      stats[task.status] = (stats[task.status] || 0) + 1;
      if (stats.byPriority[task.priority] === undefined) stats.byPriority[task.priority] = 0;
      stats.byPriority[task.priority] += 1;
      if (task.dueDate && task.dueDate < today && task.status !== 'done') stats.overdue += 1;
      if (task.status === 'done' && (task.completedAt || '').slice(0, 10) === today) stats.doneToday += 1;
      const created = (task.createdAt || '').slice(0, 10);
      const completed = (task.completedAt || '').slice(0, 10);
      if (dayMap[created]) dayMap[created].created += 1;
      if (task.status === 'done' && dayMap[completed]) dayMap[completed].done += 1;
    });
    stats.last7Days = Object.keys(dayMap).sort().map((key) => dayMap[key]);
    stats.doneRate = stats.total ? Math.round((stats.done / stats.total) * 100) : 0;
    return stats;
  },

  async renderCharts() {
    const stats = this.computeStats(this.tasks);
    // 完成率环形图
    if (this.charts.doneRate) this.charts.doneRate.dispose();
    const c1 = echarts.init(document.getElementById('chartDoneRate'));
    this.charts.doneRate = c1;
    c1.setOption({
      tooltip: { formatter: '{b}: {c} ({d}%)' },
      series: [{
        type: 'pie', radius: ['62%', '82%'], center: ['50%', '52%'],
        avoidLabelOverlap: false,
        label: { show: true, position: 'center', formatter: `${stats.doneRate}%`, fontSize: 24, fontWeight: 700, color: '#1c2433' },
        labelLine: { show: false },
        emphasis: { label: { show: true, fontSize: 26, fontWeight: 700 } },
        data: [
          { value: stats.done, name: '已完成', itemStyle: { color: '#22a06b' } },
          { value: stats.todo + stats.doing, name: '未完成', itemStyle: { color: '#e3e8f2' } }
        ]
      }],
      graphic: [{ type: 'text', left: 'center', top: '78%', style: { text: `共 ${stats.total} 项`, fill: '#8b95ab', fontSize: 11 } }]
    });

    // 优先级分布
    if (this.charts.priority) this.charts.priority.dispose();
    const c2 = echarts.init(document.getElementById('chartPriority'));
    this.charts.priority = c2;
    c2.setOption({
      tooltip: { trigger: 'item', formatter: '{b}: {c} 项 ({d}%)' },
      series: [{
        type: 'pie', radius: ['40%', '70%'], center: ['50%', '52%'],
        label: { formatter: '{b}\n{c} 项', fontSize: 11 },
        data: [
          { value: stats.byPriority.high, name: '高优先级', itemStyle: { color: '#d64545' } },
          { value: stats.byPriority.medium, name: '中优先级', itemStyle: { color: '#e8890c' } },
          { value: stats.byPriority.low, name: '低优先级', itemStyle: { color: '#3b6ef5' } }
        ]
      }]
    });

    // 近 7 天趋势
    if (this.charts.trend) this.charts.trend.dispose();
    const c3 = echarts.init(document.getElementById('chartTrend'));
    this.charts.trend = c3;
    const days = stats.last7Days.map((d) => d.date.slice(5).replace('-', '/'));
    c3.setOption({
      tooltip: { trigger: 'axis' },
      legend: { data: ['完成任务', '新建任务'], top: 0, right: 0 },
      grid: { left: 36, right: 16, top: 32, bottom: 24 },
      xAxis: { type: 'category', data: days, axisLine: { lineStyle: { color: '#d3dbe9' } }, axisLabel: { color: '#8b95ab' } },
      yAxis: { type: 'value', minInterval: 1, axisLabel: { color: '#8b95ab' }, splitLine: { lineStyle: { color: '#eef1f8' } } },
      series: [
        { name: '完成任务', type: 'bar', data: stats.last7Days.map((d) => d.done), itemStyle: { color: '#22a06b', borderRadius: [4, 4, 0, 0] }, barWidth: 18 },
        { name: '新建任务', type: 'line', data: stats.last7Days.map((d) => d.created), smooth: true, itemStyle: { color: '#3b6ef5' }, lineStyle: { color: '#3b6ef5' } }
      ]
    });
  }
};

window.Board = Board;

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('boardRefresh').addEventListener('click', () => Board.render());
});

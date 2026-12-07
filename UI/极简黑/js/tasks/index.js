'use strict';

/* ============ 待办事项 / 任务管理 ============ */

const Tasks = {
  filter: 'all',
  current: [],
  splitDraft: null,
  _knownAssignedIds: null, // 已知分配给我的任务 ID 集合（null 表示首次加载，不弹通知）

  async render() {
    const today = App.todayStr();
    const d = new Date();
    const week = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
    document.getElementById('tasksDate').textContent = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 · 周${week}`;

    // 数据源分支：服务器模式走数据中心（含他人分配的任务），本地模式维持 store
    if (window.apiClient && window.apiClient.mode === 'server' && window.apiClient.isLoggedIn()) {
      try {
        const r = await window.apiClient.getTasks();
        this.current = (r.tasks || []).map((t) => ({
          ...t,
          dueDate: t.dueDate || t.due_date || null,
          completedAt: t.completedAt || t.completed_at || null,
          createdAt: t.createdAt || t.created_at || null,
          projectId: t.projectId || t.project_id || null,
          assigneeId: t.assigneeId || t.assignee_id || null,
          assigneeName: t.assigneeName || t.assignee_name || '',
          creatorName: t.creatorName || t.creator_name || '',
          ownerDepartmentId: t.ownerDepartmentId || t.owner_department_id || null,
          ownerDepartmentName: t.ownerDepartmentName || t.owner_department_name || ''
        }));
      } catch (e) {
        console.warn('服务器任务加载失败，降级本地:', e.message);
        this.current = await window.api.store.list('tasks');
      }
    } else {
      this.current = await window.api.store.list('tasks');
    }
    // 与快照对比：检测新分配给我的任务，弹桌面级通知（不依赖服务端定向推送，与项目审批同机制）
    this.applyAssignmentNotifications();
    // 「我的任务」仅服务器（多用户）模式显示
    const mineBtn = document.getElementById('taskMineBtn');
    if (mineBtn) mineBtn.hidden = !this.serverActive();
    this.renderDeptFilter();
    this.renderLocalHint();
    App.state.projects = await window.api.store.list('projects');
    this.renderStats();
    this.renderList();
    this.renderProjectsSelect();
  },

  // 检测新分配给我的任务：首次加载只记录快照不弹；后续发现新增的指派即弹桌面通知
  applyAssignmentNotifications() {
    if (!this.serverActive()) { this._knownAssignedIds = null; return; }
    const me = window.apiClient.getCurrentUser();
    if (!me) return;
    const mine = this.current.filter((t) => t.assigneeId === me.id);
    const mineIds = new Set(mine.map((t) => t.id));
    const first = this._knownAssignedIds === null;
    if (first) { this._knownAssignedIds = mineIds; return; }
    const prev = this._knownAssignedIds;
    mine.forEach((t) => {
      if (!prev.has(t.id)) {
        const title = '收到新任务';
        const body = (t.creatorName || '同事') + ' 分配给您：' + (t.title || '未命名任务');
        if (window.electronAPI && electronAPI.notify) {
          try { electronAPI.notify.show(title, body, 'tasks'); } catch (e) {}
        }
      }
    });
    this._knownAssignedIds = mineIds;
  },

  serverActive() {
    return !!(window.apiClient && window.apiClient.mode === 'server' && window.apiClient.isLoggedIn());
  },

  // 断连降级提示：曾登录过数据中心但当前未连接时，在筛选栏右侧显示可点击的提示条（避免功能无声消失被误认为被删除）
  renderLocalHint() {
    const hint = document.getElementById('taskLocalHint');
    if (!hint) return;
    const degraded = !!(window.apiClient && window.apiClient.token && !this.serverActive());
    if (!degraded) { hint.hidden = true; hint.onclick = null; return; }
    hint.hidden = false;
    hint.textContent = '数据中心未连接 · 本地模式（点击重试）';
    hint.onclick = async () => {
      try { await window.apiClient.detectMode(); } catch (e) {}
      this.render();
    };
  },

  // 部门维度过滤（与统计共用同一函数，避免列表/统计口径不一致）
  applyDeptFilter(list) {
    if (!this.serverActive() || !this.deptFilter) return list;
    if (this.deptFilter === '__none__') {
      return list.filter((x) => !x.ownerDepartmentId);
    }
    return list.filter((x) => x.ownerDepartmentId === this.deptFilter);
  },

  // 部门筛选下拉：服务器模式下所有用户可见并可按部门筛选（只读共享，不影响编辑权限）
  async renderDeptFilter() {
    const sel = document.getElementById('taskDeptFilter');
    if (!sel) return;
    const cell = document.getElementById('taskDeptCell');
    const seg = document.getElementById('taskFilter');
    const show = () => { if (cell) cell.hidden = false; if (seg) seg.classList.add('seg--with-dept'); };
    const hide = () => { if (cell) cell.hidden = true; if (seg) seg.classList.remove('seg--with-dept'); this.deptFilter = ''; };
    if (!this.serverActive()) { hide(); return; }

    // 部门列表短缓存（10 秒 TTL），新增/改名/删除部门时由 sync-client 主动置空
    if (!this._deptsPromise || (Date.now() - (this._deptsAt || 0) > 10000)) {
      this._deptsPromise = window.apiClient.getDepartments().then((r) => r.departments || []).catch(() => []);
      this._deptsAt = Date.now();
    }
    const depts = await this._deptsPromise;
    // 选中的部门若已被删除，回退到全部，避免列表空白
    let cur = this.deptFilter || '';
    if (cur && cur !== '__none__' && !depts.some((d) => d.id === cur)) cur = '';
    this.deptFilter = cur;
    show();
    sel.disabled = false;
    sel.innerHTML = '<option value="">全部部门</option>' +
      depts.map((d) => `<option value="${App.esc(d.id)}">${App.esc(d.name)}</option>`).join('') +
      '<option value="__none__">未分配部门</option>';
    sel.value = cur;
  },

  // 写权限判定（与服务端 canModifyTask 同口径，用于禁用按钮/拖拽）：
  // 超管全部；部门管理员本部门+与自己相关；成员仅负责人本人（未指派时为创建者）
  canEditTask(t) {
    if (!this.serverActive()) return true;
    const me = window.apiClient.getCurrentUser();
    if (!me) return false;
    if (me.role === 'admin' && !me.departmentId) return true;
    const creator = t.creatorId || t.creator_id || null;
    const mine = t.assigneeId === me.id || (!t.assigneeId && creator === me.id);
    if (mine) return true;
    if (me.role === 'admin' && me.departmentId) return t.ownerDepartmentId === me.departmentId;
    return false;
  },
  async saveTask(id, payload) {
    if (this.serverActive()) return window.apiClient.updateTask(id, payload);
    return window.api.store.update('tasks', id, payload);
  },
  async addTask(payload) {
    if (this.serverActive()) return window.apiClient.createTask(payload);
    return window.api.store.create('tasks', payload);
  },
  async removeTask(id) {
    if (this.serverActive()) return window.apiClient.deleteTask(id);
    return window.api.store.remove('tasks', id);
  },

  renderStats() {
    const t = this.applyDeptFilter(this.current);
    const today = App.todayStr();
    const strip = document.getElementById('taskStatStrip');
    const overdue = t.filter((x) => x.dueDate && x.dueDate < today && x.status !== 'done').length;
    const doneToday = t.filter((x) => x.status === 'done' && x.completedAt && x.completedAt.slice(0, 10) === today).length;
    const doing = t.filter((x) => x.status === 'doing').length;
    strip.innerHTML = `
      <div class="stat-card"><div class="lbl">今日完成</div><div class="num hl-green">${doneToday}</div></div>
      <div class="stat-card"><div class="lbl">进行中</div><div class="num hl-blue">${doing}</div></div>
      <div class="stat-card"><div class="lbl">已逾期</div><div class="num hl-red">${overdue}</div></div>
      <div class="stat-card"><div class="lbl">任务总数</div><div class="num">${t.length}</div></div>`;
  },

  filtered() {
    const today = App.todayStr();
    return this.applyDeptFilter(this.current)
      .filter((t) => {
        switch (this.filter) {
          case 'mine': {
            // 我的任务：分配给我的，或未指派且由我创建的（仅服务器模式；本地模式全部视为我的）
            if (!this.serverActive()) return true;
            const me = window.apiClient.getCurrentUser();
            if (!me) return true;
            const creator = t.creator_id || t.creatorId || null;
            return t.assigneeId === me.id || (!t.assigneeId && creator === me.id);
          }
          case 'today': return t.dueDate === today || (t.status !== 'done' && (!t.dueDate || t.dueDate <= today));
          case 'overdue': return t.dueDate && t.dueDate < today && t.status !== 'done';
          case 'high': return t.priority === 'high' && t.status !== 'done';
          case 'done': return t.status === 'done';
          default: return true;
        }
      })
      .sort((a, b) => {
        const order = { todo: 0, doing: 1, done: 2 };
        if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
        const pr = { high: 0, medium: 1, low: 2 };
        if (pr[a.priority] !== pr[b.priority]) return pr[a.priority] - pr[b.priority];
        return (a.dueDate || '9999') < (b.dueDate || '9999') ? -1 : 1;
      });
  },

  renderList() {
    const list = document.getElementById('taskList');
    const items = this.filtered();
    const today = App.todayStr();
    if (items.length === 0) {
      list.innerHTML = `<div class="empty-tip">暂无任务，试试用「AI 添加」或新建任务</div>`;
      return;
    }
    list.innerHTML = items.map((t) => {
      const pName = App.projectName(t.projectId);
      const overdue = t.dueDate && t.dueDate < today && t.status !== 'done';
      const rarity = { high: 6, medium: 4, low: 2 }[t.priority] || 2;
      const rarityStars = Array.from({ length: rarity }, () => '<i></i>').join('');
      const planItems = t.aiSplit || (t.splitPlan && t.splitPlan.items) || [];
      const subs = planItems.length ? `
        <ul class="t-subs">${planItems.map((s, i) => `
          <li><span>${i + 1}. ${App.esc(typeof s === 'string' ? s : s.title)}</span></li>`).join('')}
        </ul>` : '';
      // 写权限：非负责人/非管理员禁用全部操作（只读）
      const editable = this.canEditTask(t);
      const dis = editable ? '' : 'disabled style="opacity:.32;cursor:not-allowed;"';
      const lockTitle = editable ? '' : '仅负责人或管理员可修改';
      const deptPrefix = t.ownerDepartmentName ? App.esc(t.ownerDepartmentName) + ' · ' : '';
      return `
      <div class="task-item priority-${t.priority} ${t.status === 'done' ? 'done' : ''}" data-id="${t.id}">
        <div class="t-check" data-act="toggle" ${editable ? '' : 'data-locked="1" style="opacity:.32;cursor:not-allowed;"'} title="${editable ? '标记完成' : lockTitle}">✓</div>
        <div class="t-main">
          <div class="t-title">${App.esc(t.title)}</div>
          <div class="t-meta">
            <span class="tag ${t.priority}">${App.priorityLabel(t.priority)}优先级</span>
            <span class="rarity-stars" title="${rarity}星优先级" aria-label="${rarity}星优先级">${rarityStars}</span>
            ${t.dueDate ? `<span class="tag ${overdue ? 'overdue' : ''}">${overdue ? 'OVERDUE 已逾期 ' : 'DUE '}${App.fmtDate(t.dueDate)}</span>` : ''}
            ${pName ? `<span class="tag project">PROJECT ${App.esc(pName)}</span>` : ''}
            ${t.assigneeName
              ? `<span class="tag assignee" style="border-color:#4d8a6b;color:#7fd1a1;" title="负责人">👤 ${deptPrefix}${App.esc(t.assigneeName)}</span>`
              : `<span class="tag unassigned" style="border-style:dashed;border-color:#b8742a;color:#f5a623;" title="待分配（创建人：${deptPrefix}${App.esc(t.creatorName || '未知')}）">⚑ 待分配 · ${deptPrefix}${App.esc(t.creatorName || '未知')}</span>`}
            <span class="tag status">${t.status === 'todo' ? '待办' : t.status === 'doing' ? '进行中' : '已完成'}</span>
          </div>
          ${t.note ? `<div class="t-note muted">${App.esc(t.note)}</div>` : ''}
          ${subs}
        </div>
        <div class="t-actions">
          <button class="icon-btn plan-btn" data-act="split" ${dis} title="${editable ? '拆解为执行步骤' : lockTitle}">PLAN</button>
          <button class="icon-btn" data-act="edit" ${dis} title="${editable ? '编辑' : lockTitle}">EDIT</button>
          <button class="icon-btn" data-act="del" ${dis} title="${editable ? '删除' : lockTitle}">DEL</button>
        </div>
      </div>`;
    }).join('');
  },

  async toggle(id) {
    const t = this.current.find((x) => x.id === id);
    if (!t) return;
    if (t.status === 'done') {
      await this.saveTask(id, { status: 'todo', completedAt: null });
    } else {
      const next = t.status === 'todo' ? 'doing' : 'done';
      await this.saveTask(id, {
        status: next,
        completedAt: next === 'done' ? new Date().toISOString() : null
      });
      if (next === 'done') {
        await window.api.store.create('activity', { date: App.todayStr(), taskId: id, action: '完成', content: `完成任务：${t.title}` });
      }
    }
    this.render();
    window.Board && window.Board.invalidate();
  },

  renderProjectsSelect() {
    const sel = document.getElementById('tmProject');
    const projects = App.state.projects;
    sel.innerHTML = `<option value="">无</option>` + projects.map((p) => `<option value="${p.id}">${App.esc(p.name)}</option>`).join('');
  },

  async split(id) {
    const t = this.current.find((x) => x.id === id);
    if (!t) return;
    
    // 检查AI是否配置
    const aiConfigured = window.api.ai && await window.api.ai.isConfigured().catch(() => false);
    
    if (aiConfigured) {
      // 有AI：使用AI生成计划
      const taskId = await AgentTasks.start(`规划 · ${t.title}`, '理解任务目标与约束', {
        kind: 'task-planning', sourceRef: id, goal: `将「${t.title}」拆解为可执行且可验收的步骤`,
        steps: ['理解任务目标', '生成执行步骤', '检查步骤可执行性', '等待用户确认', '应用计划']
      });
      App.toast('正在生成可审核的执行计划…');
      try {
        await AgentTasks.update(taskId, 28, '生成执行步骤');
        const r = await window.api.ai.splitTask(t.title);
        if (!r.ok) throw new Error(r.error || '计划生成失败');
        const items = (r.items || []).filter(Boolean).slice(0, 8);
        if (items.length < 2) throw new Error('生成的执行步骤不足，请重试');
        const checks = this.checkPlan(items);
        await AgentTasks.update(taskId, 48, '检查步骤可执行性', { validation: checks });
        this.splitDraft = {
          taskId: id, agentTaskId: taskId, source: r.source,
          goal: r.goal || `完成「${t.title}」并形成可验收结果`,
          deliverable: r.deliverable || `${t.title}的完整交付成果与检查记录`,
          items
        };
        await AgentTasks.waitForConfirmation(taskId, '计划已生成，等待用户确认', {
          summary: `已生成 ${items.length} 个执行步骤，等待确认后应用。`,
          plan: { taskId: id, source: r.source, goal: this.splitDraft.goal, deliverable: this.splitDraft.deliverable, items }
        });
        this.openSplitPreview();
      } catch (error) {
        await AgentTasks.needsInput(taskId, '计划生成失败，需要用户处理', error.message);
        App.toast(error.message || '拆解失败', 'error');
      }
    } else {
      // 无AI：直接打开手动编辑
      this.splitDraft = {
        taskId: id,
        agentTaskId: null,
        goal: t.note || `完成「${t.title}」`,
        deliverable: `${t.title}的完成成果`,
        items: (t.aiSplit || []).length > 0 ? t.aiSplit : ['']
      };
      this.openSplitPreview();
    }
  },

  checkPlan(items) {
    return [
      { label: '至少包含 2 个执行步骤', passed: items.length >= 2 },
      { label: '每一步均包含明确动作', passed: items.every((item) => String(item).trim().length >= 6) },
      { label: '步骤数量适合人工审核', passed: items.length <= 8 }
    ];
  },

  openSplitPreview() {
    const draft = this.splitDraft;
    if (!draft) return;
    document.getElementById('splitGoal').value = draft.goal;
    document.getElementById('splitDeliverable').value = draft.deliverable;
    this.renderSplitSteps();
    Modal.open('splitPlanModal');
  },

  renderSplitSteps() {
    const box = document.getElementById('splitStepList');
    const items = this.splitDraft ? this.splitDraft.items : [];
    box.innerHTML = items.map((item, index) => `
      <div class="split-step-row" data-index="${index}">
        <b>${String(index + 1).padStart(2, '0')}</b>
        <input class="input" value="${App.esc(item)}" aria-label="步骤 ${index + 1}">
        <button class="step-move" data-move="up" title="上移">↑</button>
        <button class="step-move" data-move="down" title="下移">↓</button>
        <button class="step-remove" title="删除">✕</button>
      </div>`).join('');
    this.renderPlanChecks();
  },

  syncSplitInputs() {
    if (!this.splitDraft) return;
    this.splitDraft.goal = document.getElementById('splitGoal').value.trim();
    this.splitDraft.deliverable = document.getElementById('splitDeliverable').value.trim();
    this.splitDraft.items = [...document.querySelectorAll('#splitStepList input')].map((input) => input.value.trim()).filter(Boolean);
  },

  renderPlanChecks() {
    const checks = this.checkPlan(this.splitDraft ? this.splitDraft.items : []);
    document.getElementById('splitPlanChecks').innerHTML = checks.map((check) => `<span class="${check.passed ? 'passed' : 'failed'}">${check.passed ? '✓' : '!'} ${App.esc(check.label)}</span>`).join('');
  },

  async confirmSplit() {
    if (!this.splitDraft) return;
    this.syncSplitInputs();
    const draft = this.splitDraft;
    const parent = this.current.find((task) => task.id === draft.taskId);
    const checks = this.checkPlan(draft.items);
    if (!parent || checks.some((check) => !check.passed)) {
      this.renderPlanChecks();
      App.toast('请先修正未通过的计划检查项', 'error');
      return;
    }
    const mode = document.querySelector('input[name="splitApplyMode"]:checked').value;
    await AgentTasks.update(draft.agentTaskId, 82, '应用已确认的执行计划', { state: 'running', validation: checks });
    const splitPlan = { goal: draft.goal, deliverable: draft.deliverable, items: draft.items, mode, confirmedAt: new Date().toISOString() };
    if (mode === 'children') {
      for (const title of draft.items) {
        await window.api.store.create('tasks', {
          title, priority: parent.priority, dueDate: parent.dueDate, status: 'todo', completedAt: null,
          note: `源自任务：${parent.title}`, projectId: parent.projectId || null, parentTaskId: parent.id, aiSplit: null
        });
      }
      await window.api.store.update('tasks', parent.id, { splitPlan, aiSplit: draft.items });
    } else if (mode === 'checklist') {
      await window.api.store.update('tasks', parent.id, { splitPlan, aiSplit: draft.items });
    } else {
      await window.api.store.update('tasks', parent.id, { splitPlan });
    }
    await AgentTasks.complete(draft.agentTaskId, '执行计划已确认并应用', { summary: `${draft.items.length} 个步骤已按“${mode === 'children' ? '独立子任务' : mode === 'checklist' ? '检查清单' : '只保存计划'}”方式保存。` }, checks);
    Modal.close('splitPlanModal');
    this.splitDraft = null;
    await this.render();
    window.Board && window.Board.invalidate();
    App.toast('执行计划已确认并应用', 'ok');
  },

  async naturalAdd() {
    const input = document.getElementById('naturalTaskInput');
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    const parsed = await window.api.ai.parseNaturalTask(text);
    const task = await window.api.store.create('tasks', {
      title: parsed.title,
      priority: parsed.priority,
      dueDate: parsed.dueDate,
      status: 'todo',
      note: '',
      projectId: null,
      aiSplit: null
    });
    await window.api.store.create('activity', { date: App.todayStr(), taskId: task.id, action: '创建', content: `创建任务：${task.title}` });
    App.toast(`已添加任务${parsed.dueDate ? `（截止 ${parsed.dueDate}）` : ''}`, 'ok');
    this.render();
    window.Board && window.Board.invalidate();
  }
};

/* ---------- 事件绑定 ---------- */
window.Tasks = Tasks;

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('naturalAddBtn').addEventListener('click', () => Tasks.naturalAdd());
  document.getElementById('naturalTaskInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') Tasks.naturalAdd();
  });

  document.getElementById('taskFilter').addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    document.querySelectorAll('#taskFilter .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    Tasks.filter = btn.dataset.f;
    Tasks.renderList();
  });

  // 部门筛选（仅超级管理员可操作；部门管理员/成员的下拉为隐藏或锁定）
  const deptSel = document.getElementById('taskDeptFilter');
  if (deptSel) deptSel.addEventListener('change', () => {
    Tasks.deptFilter = deptSel.value || '';
    Tasks.renderStats();
    Tasks.renderList();
  });

  document.getElementById('taskList').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const item = e.target.closest('.task-item');
    const id = item.dataset.id;
    const act = btn.dataset.act;
    // 只读任务：服务端会拒绝，前端直接拦截并提示
    if (btn.disabled || btn.dataset.locked === '1') {
      App.toast('只能修改分配给自己的任务', 'error');
      return;
    }
    const target = Tasks.current.find((x) => x.id === id);
    if (target && !Tasks.canEditTask(target)) {
      App.toast('只能修改分配给自己的任务', 'error');
      return;
    }
    if (act === 'toggle') await Tasks.toggle(id);
    else if (act === 'split') await Tasks.split(id);
    else if (act === 'edit') openTaskEditor(id);
    else if (act === 'del') {
      if (confirm('确定删除该任务？')) {
        await Tasks.removeTask(id);
        App.toast('已删除', 'ok');
        Tasks.render();
        window.Board && window.Board.invalidate();
      }
    }
  });

  document.getElementById('openTaskModal').addEventListener('click', () => openTaskEditor(null));

  document.getElementById('splitAddStep').addEventListener('click', () => {
    Tasks.syncSplitInputs();
    Tasks.splitDraft.items.push('填写新的可执行步骤及完成标准');
    Tasks.renderSplitSteps();
  });
  document.getElementById('splitStepList').addEventListener('input', () => { Tasks.syncSplitInputs(); Tasks.renderPlanChecks(); });
  document.getElementById('splitStepList').addEventListener('click', (event) => {
    const row = event.target.closest('.split-step-row');
    if (!row || !Tasks.splitDraft) return;
    Tasks.syncSplitInputs();
    const index = Number(row.dataset.index);
    if (event.target.closest('.step-remove')) Tasks.splitDraft.items.splice(index, 1);
    const move = event.target.closest('[data-move]')?.dataset.move;
    if (move === 'up' && index > 0) [Tasks.splitDraft.items[index - 1], Tasks.splitDraft.items[index]] = [Tasks.splitDraft.items[index], Tasks.splitDraft.items[index - 1]];
    if (move === 'down' && index < Tasks.splitDraft.items.length - 1) [Tasks.splitDraft.items[index + 1], Tasks.splitDraft.items[index]] = [Tasks.splitDraft.items[index], Tasks.splitDraft.items[index + 1]];
    if (event.target.closest('.step-remove') || move) Tasks.renderSplitSteps();
  });
  document.getElementById('splitCancel').addEventListener('click', async () => {
    if (Tasks.splitDraft) await AgentTasks.cancel(Tasks.splitDraft.agentTaskId, '用户取消了计划应用');
    Tasks.splitDraft = null;
    Modal.close('splitPlanModal');
  });
  document.getElementById('splitConfirm').addEventListener('click', () => Tasks.confirmSplit());

  /* 任务弹窗 */
  document.getElementById('tmCancel').addEventListener('click', () => Modal.close('taskModal'));
  document.getElementById('tmSave').addEventListener('click', async () => {
    const title = document.getElementById('tmTitle').value.trim();
    if (!title) { App.toast('请填写任务标题', 'error'); return; }
    const id = document.getElementById('taskModal').dataset.editingId;
    const assigneeSel = document.getElementById('tmAssignee');
    // 服务器模式兜底：选「我自己」（空值）时存当前登录用户 id，避免分配给自己却显示待分配
    let assigneeId = (assigneeSel && assigneeSel.value) ? assigneeSel.value : null;
    if (!assigneeId && window.apiClient && window.apiClient.mode === 'server' && window.apiClient.isLoggedIn()) {
      const me = window.apiClient.getCurrentUser();
      if (me && me.id) assigneeId = me.id;
    }
    const payload = {
      title,
      priority: document.getElementById('tmPriority').value,
      dueDate: document.getElementById('tmDue').value || null,
      projectId: document.getElementById('tmProject').value || null,
      assigneeId,
      note: document.getElementById('tmNote').value.trim(),
      noteImages: currentNoteImages.length > 0 ? currentNoteImages.slice() : [],
      repeatType: (document.getElementById('tmRepeatType') || {}).value || 'none',
      repeatDay: ((document.getElementById('tmRepeatType') || {}).value === 'monthly') ? (parseInt((document.getElementById('tmRepeatDay') || {}).value) || 1) : null
    };
    if (id) {
      await Tasks.saveTask(id, payload);
      App.toast('任务已更新', 'ok');
    } else {
      await Tasks.addTask({ ...payload, status: 'todo', completedAt: null, aiSplit: null });
      if (!Tasks.serverActive()) {
        await window.api.store.create('activity', { date: App.todayStr(), action: '创建', content: `创建任务：${payload.title}` });
      }
      App.toast('任务已创建', 'ok');
    }
    Modal.close('taskModal');
    Tasks.render();
    window.Board && window.Board.invalidate();
  });

  function openTaskEditor(id) {
    document.getElementById('taskModalTitle').textContent = id ? '编辑任务' : '新建任务';
    document.getElementById('taskModal').dataset.editingId = id || '';
    const t = id ? Tasks.current.find((x) => x.id === id) : null;
    document.getElementById('tmTitle').value = t ? t.title : '';
    document.getElementById('tmPriority').value = t ? t.priority : 'medium';
    document.getElementById('tmDue').value = t && t.dueDate ? t.dueDate : '';
    document.getElementById('tmProject').value = t && t.projectId ? t.projectId : '';
    document.getElementById('tmNote').value = t ? (t.note || '') : '';
    
    // 图片处理
    currentNoteImages = t && t.noteImages ? t.noteImages.slice() : [];
    renderNoteImagePreview();
    initNoteImageUpload();
    
    // 提醒方式
    var rpEl = document.getElementById('tmRepeatType');
    if (rpEl) {
      rpEl.value = t ? (t.repeatType || 'none') : 'none';
      var rpWrap = document.getElementById('tmRepeatDayWrap');
      if (rpWrap) rpWrap.style.display = rpEl.value === 'monthly' ? 'block' : 'none';
      var rpDay = document.getElementById('tmRepeatDay');
      if (rpDay) rpDay.value = t ? (t.repeatDay || 1) : 1;
    }

    // 负责人字段：打开前确保已注入并回填（本地模式下 sync-client 会自动隐藏该字段）
    var assigneeId = t ? (t.assigneeId || '') : '';
    if (window.refreshTaskAssignee) {
      window.refreshTaskAssignee(assigneeId);
    } else {
      var asEl = document.getElementById('tmAssignee');
      if (asEl) asEl.value = assigneeId;
    }

    Modal.open('taskModal');
    document.getElementById('tmTitle').focus();
  }
});


/* ======== 自定义功能增强 ======== */
(function() {
  var noteImages = [];
  var pendingId = null;
  var filterDate = null;

  /* 完成确认 */
  function doConfirm(taskId) {
    var task = Tasks.current.find(function(t){ return t.id === taskId; });
    if (!task) return;
    pendingId = taskId;
    if (task.repeatType && task.repeatType !== 'none') {
      var el = document.getElementById('completeTaskTitle');
      if (el) el.textContent = task.title;
      Modal.open('completeConfirmModal');
    } else {
      finishTask(taskId, false);
    }
  }

  async function finishTask(taskId, forever) {
    var task = Tasks.current.find(function(t){ return t.id === taskId; });
    if (!task) return;
    var data = { status: 'done', completedAt: new Date().toISOString() };
    if (forever) { data.repeatType = 'none'; data.repeatDay = null; }
    // 必须走 Tasks.saveTask：服务器模式下发 HTTP 到数据中心，本地模式才走 store。
    // 直接用 store.update 会导致完成只写本地，render 从服务器重拉后任务仍是未完成（圆圈回弹）。
    await Tasks.saveTask(taskId, data);
    saveHistory(taskId, task.title, task.note);
    pendingId = null;
    await Tasks.render();
    if (window.Board) window.Board.invalidate();
    var repeating = task.repeatType && task.repeatType !== 'none';
    App.toast(forever ? '任务已彻底结束' : (repeating ? '今日完成，明天继续提醒' : '任务已完成'), 'ok');
  }

  async function undoTask(taskId) {
    await Tasks.saveTask(taskId, { status: 'todo', completedAt: null });
    await Tasks.render();
    if (window.Board) window.Board.invalidate();
    App.toast('已撤销完成', 'ok');
  }

  /* 历史记录 */
  function saveHistory(id, title, note) {
    var h = JSON.parse(localStorage.getItem('taskHistory') || '[]');
    h.push({ id: 'h-' + Date.now(), taskId: id, title: title, note: note || '', date: new Date().toISOString().slice(0,10), completedAt: new Date().toISOString() });
    localStorage.setItem('taskHistory', JSON.stringify(h));
  }

  /* 重复任务跨天重置（服务器模式从数据中心拉取并通过 HTTP 重置，本地模式走 store） */
  function checkReset() {
    var today = new Date();
    var todayStr = today.getFullYear() + '-' + String(today.getMonth()+1).padStart(2,'0') + '-' + String(today.getDate()).padStart(2,'0');
    var needReset = function(t) {
      var rt = t.repeatType || t.repeat_type;
      if (!rt || rt === 'none' || t.status !== 'done') return false;
      var cd = t.completedAt || t.completed_at;
      cd = cd ? String(cd).slice(0,10) : null;
      if (!cd || cd >= todayStr) return false;
      return rt === 'daily' || (rt === 'monthly' && today.getDate() >= (Number(t.repeatDay || t.repeat_day) || 1));
    };
    if (Tasks.serverActive && Tasks.serverActive()) {
      window.apiClient.getTasks().then(function(r) {
        return Promise.all((r.tasks || []).filter(needReset).map(function(t) {
          return Tasks.saveTask(t.id, { status: 'todo', completedAt: null });
        }));
      }).then(function() { Tasks.render(); if (window.Board) window.Board.invalidate(); }).catch(function(){});
    } else {
      window.api.store.list('tasks').then(function(tasks) {
        tasks.forEach(function(t) {
          if (needReset(t)) window.api.store.update('tasks', t.id, { status: 'todo', completedAt: null });
        });
      });
    }
  }

  /* 时间筛选 */
  function applyDateFilter(tasks) {
    if (!filterDate) return tasks;
    return tasks.filter(function(t) {
      if (t.status !== 'done') return true;
      return t.completedAt && t.completedAt.slice(0,10) === filterDate;
    });
  }

  /* 图片备注 */
  function initImages() {
    var addBtn = document.getElementById('tmAddImage');
    var fileInput = document.getElementById('tmImageInput');
    var pasteBtn = document.getElementById('tmPasteImage');
    if (addBtn && fileInput) {
      addBtn.onclick = function() { fileInput.click(); };
      fileInput.onchange = function(e) {
        Array.from(e.target.files).forEach(function(f) { if (f.type.startsWith('image/')) loadImg(f); });
        fileInput.value = '';
      };
    }
    if (pasteBtn) pasteBtn.onclick = async function() {
      try {
        var items = await navigator.clipboard.read();
        for (var item of items) for (var type of item.types) if (type.startsWith('image/')) { loadImg(new File([await item.getType(type)], 'p.png', {type:type})); return; }
      } catch(e) { App.toast('粘贴失败', 'error'); }
    };
  }
  function loadImg(file) {
    var r = new FileReader();
    r.onload = function(e) { noteImages.push(e.target.result); showImages(); };
    r.readAsDataURL(file);
  }
  function showImages() {
    var el = document.getElementById('tmImagePreview');
    if (!el) return;
    el.innerHTML = noteImages.map(function(img, i) {
      return '<div class="note-image-item"><img src="'+img+'"><button class="remove-btn" onclick="window._removeNoteImg('+i+')">×</button></div>';
    }).join('');
  }
  window._removeNoteImg = function(i) { noteImages.splice(i,1); showImages(); };
  window._openImgViewer = function(src) {
    var m = document.createElement('div');
    m.className = 'modal-mask';
    m.style.display = 'flex';
    m.style.alignItems = 'center';
    m.style.justifyContent = 'center';
    m.style.cursor = 'pointer';
    m.innerHTML = '<img src="'+src+'" style="max-width:90%;max-height:90%;object-fit:contain">';
    m.onclick = function() { m.remove(); };
    document.body.appendChild(m);
  };

  /* 覆盖原始 toggle：待办 → 进行中（直接保存，不弹窗）→ 完成（弹确认）；已完成点击则撤销 */
  var origToggle = Tasks.toggle;
  Tasks.toggle = async function(id) {
    var t = this.current.find(function(x){ return x.id === id; });
    if (!t) return;
    if (t.status === 'todo') {
      await Tasks.saveTask(id, { status: 'doing' });
      await Tasks.render();
      if (window.Board) window.Board.invalidate();
      App.toast('已开始进行', 'ok');
      return;
    }
    if (t.status !== 'done') { doConfirm(id); return; }
    await undoTask(id);
  };

  /* 覆盖原始 filtered，添加日期筛选 */
  var origFiltered = Tasks.filtered;
  Tasks.filtered = function() { return applyDateFilter(origFiltered.call(this)); };

  /* 覆盖原始 openTaskEditor，添加提醒方式 */
  document.addEventListener('DOMContentLoaded', function() {
    var origEditor = window.openTaskEditor;
    if (origEditor) {
      window.openTaskEditor = function(id) {
        origEditor(id);
        var t = id ? Tasks.current.find(function(x){ return x.id === id; }) : null;
        var rp = document.getElementById('tmRepeatType');
        if (rp) { rp.value = t ? (t.repeatType || 'none') : 'none'; }
        var rw = document.getElementById('tmRepeatDayWrap');
        if (rw) rw.style.display = (rp && rp.value === 'monthly') ? 'block' : 'none';
        var rd = document.getElementById('tmRepeatDay');
        if (rd) rd.value = t ? (t.repeatDay || 1) : 1;
        noteImages = t && t.noteImages ? t.noteImages.slice() : [];
        showImages();
        initImages();
      };
    }
  });

  /* 覆盖保存按钮，添加提醒方式和图片 */
  document.addEventListener('DOMContentLoaded', function() {
    var saveBtn = document.getElementById('tmSave');
    if (saveBtn) {
      saveBtn.addEventListener('click', function() {
        var rp = document.getElementById('tmRepeatType');
        var rd = document.getElementById('tmRepeatDay');
        setTimeout(function() {
          var tasks = JSON.parse(localStorage.getItem('research-workbench.browser-preview.v2') || '{}');
          // 图片和提醒方式通过 store.update 追加
        }, 100);
      }, true); // 使用捕获阶段，先于原始保存执行
    }
  });

  /* DOMContentLoaded 初始化 */
  document.addEventListener('DOMContentLoaded', function() {
    setTimeout(checkReset, 3000);
    setInterval(checkReset, 3600000);

    // 筛选标签 → 时间筛选显示
    var fb = document.getElementById('taskFilter');
    if (fb) fb.addEventListener('click', function(e) {
      var btn = e.target.closest('.seg-btn');
      if (!btn) return;
      var show = btn.dataset.f === 'done';
      var cf = document.getElementById('completedFilter');
      if (cf) { cf.classList.toggle('hidden', !show); }
      if (!show) { filterDate = null; }
    });

    // 时间筛选按钮
    var di = document.getElementById('completedDate');
    if (di) di.addEventListener('change', function() { filterDate = di.value || null; Tasks.render(); });
    var ct = document.getElementById('completedToday');
    if (ct) ct.addEventListener('click', function() {
      var d = new Date(); var s = d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
      if (di) di.value = s; filterDate = s; Tasks.render();
    });
    var ca = document.getElementById('completedAll');
    if (ca) ca.addEventListener('click', function() { if (di) di.value=''; filterDate=null; Tasks.render(); });

    // 提醒方式切换
    var rpt = document.getElementById('tmRepeatType');
    if (rpt) rpt.addEventListener('change', function() {
      var w = document.getElementById('tmRepeatDayWrap');
      if (w) w.style.display = rpt.value === 'monthly' ? 'block' : 'none';
    });

    // 完成确认弹窗按钮
    var cT = document.getElementById('completeToday');
    if (cT) cT.addEventListener('click', function() { if (pendingId) { finishTask(pendingId, false); Modal.close('completeConfirmModal'); } });
    var cF = document.getElementById('completeForever');
    if (cF) cF.addEventListener('click', function() { if (pendingId) { finishTask(pendingId, true); Modal.close('completeConfirmModal'); } });
    var cC = document.getElementById('completeCancel');
    if (cC) cC.addEventListener('click', function() { pendingId = null; Modal.close('completeConfirmModal'); });
  });
})();


/* ======== 图片上传功能 ======== */
var currentNoteImages = [];

function initNoteImageUpload() {
  var addBtn = document.getElementById('tmAddImage');
  var fileInput = document.getElementById('tmImageInput');
  var pasteBtn = document.getElementById('tmPasteImage');
  
  if (!addBtn || !fileInput) return;
  
  // 点击添加图片按钮
  addBtn.onclick = function() { fileInput.click(); };
  
  // 文件选择变化
  fileInput.onchange = function(e) {
    var files = Array.from(e.target.files);
    files.forEach(function(file) { 
      if (file.type.startsWith('image/')) addImageToPreview(file); 
    });
    fileInput.value = '';
  };
  
  // 粘贴图片按钮
  if (pasteBtn) {
    pasteBtn.onclick = async function() {
      try {
        var items = await navigator.clipboard.read();
        for (var item of items) {
          for (var type of item.types) {
            if (type.startsWith('image/')) {
              var blob = await item.getType(type);
              addImageToPreview(new File([blob], 'paste.png', { type: type }));
              return;
            }
          }
        }
        App.toast('剪贴板中没有图片', 'error');
      } catch (err) {
        App.toast('粘贴失败，请用添加按钮', 'error');
      }
    };
  }
}

function addImageToPreview(file) {
  var reader = new FileReader();
  reader.onload = function(e) {
    currentNoteImages.push(e.target.result);
    renderNoteImagePreview();
  };
  reader.readAsDataURL(file);
}

function removeNoteImage(index) {
  currentNoteImages.splice(index, 1);
  renderNoteImagePreview();
}

function renderNoteImagePreview() {
  var preview = document.getElementById('tmImagePreview');
  if (!preview) return;
  preview.innerHTML = currentNoteImages.map(function(img, i) {
    return '<div class="note-image-item"><img src="' + img + '"><button class="remove-btn" onclick="removeNoteImage(' + i + ')">×</button></div>';
  }).join('');
}

window.removeNoteImage = removeNoteImage;


'use strict';

/* ============ 核心工具与导航 ============ */

const App = {
  state: {
    settings: null,
    projects: [],
    activePage: 'tasks',
    customModules: []   // 用户添加的自定义模块列表
  },

  /* ---------- 可选模块预设（点击"+ 新增模块"可添加回侧边栏） ---------- */
  PRESET_MODULES: [
    { key: 'schedule',     name: '排期管理',    enTag: 'SCHED',   desc: '项目排期与档期管理 · 时间轴视图',              pageId: 'page-schedule',     js: 'Schedule',     icon: 'assets/factions/schedule.png' },
    { key: 'dailyPlan',    name: '每日计划',    enTag: 'DAILY',   desc: '按日/按周规划日程 · 每日/每周模板 · 一键转任务', pageId: 'page-dailyPlan',    js: 'DailyPlan',    icon: 'assets/factions/dailyplan.png' },
    { key: 'github',       name: 'GitHub 热点', enTag: 'GITHUB',  desc: '订阅关键词与仓库 · 官网热榜 · 更新动态',         pageId: 'page-github',       js: 'Github',       icon: 'assets/factions/github.png' },
    { key: 'time',         name: '时间规划',    enTag: 'TIME',    desc: '番茄钟 · 时间分布图表 · 手动时间块',            pageId: 'page-time',         js: 'Time',         icon: 'assets/factions/time.png' },
    { key: 'fitness',      name: '运动健身',    enTag: 'FIT',     desc: '健身计划 · 打卡追踪 · 近7天记录',               pageId: 'page-fitness',      js: 'Fitness',      icon: 'assets/factions/fitness.png' },
    { key: 'literature',   name: '文献中心',    enTag: 'ARCHIVE', desc: '文献收藏与归档管理 · 检索与标签分类',           pageId: 'page-literature',   js: 'Literature',   icon: 'assets/factions/literature.png' },
    { key: 'inspirations', name: '创作灵感',    enTag: 'IDEAS',   desc: '灵感捕捉与创意收集 · 随手记录随时翻阅',          pageId: 'page-inspirations', js: 'Inspirations', icon: 'assets/factions/inspirations.png' },
    { key: 'approval',     name: '项目审批',    enTag: 'APPROVAL', desc: '项目成片提交 · 审批状态 / 备注 / 文件管理',     pageId: 'page-approval',     js: 'Approval', icon: 'assets/factions/schedule.png' },
    { key: 'workstations', name: '人员任务查看', enTag: 'WORKMAP', desc: '平面工位看板 · 自定义排版 · 人员状态与备注',     pageId: 'page-workstations', js: 'Workstations', icon: 'assets/factions/board.png', serverOnly: true }
  ],

  /* 不可删除的核心模块（固定侧边栏） */
  LOCKED_PAGES: new Set(['tasks', 'board', 'projects', 'reports', 'account', 'settings']),

  /* ---------- 通用工具 ---------- */
  el(id) { return document.getElementById(id); },

  esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  },

  toast(msg, type = 'info', ms = 3200) {
    const root = this.el('toastRoot');
    const t = document.createElement('div');
    t.className = `toast ${type === 'error' ? 'err' : type === 'ok' ? 'ok' : ''}`;
    t.textContent = msg;
    root.appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .3s'; }, ms - 300);
    setTimeout(() => t.remove(), ms);
  },

  // 右侧滑入通知（任务分配/项目指派等定向提醒）：右上角堆叠、自动消失、点击可跳转对应页面
  notify(title, body, opts = {}) {
    let root = document.getElementById('notifyStack');
    if (!root) {
      root = document.createElement('div');
      root.id = 'notifyStack';
      root.style.cssText = 'position:fixed;top:64px;right:16px;z-index:99999;display:flex;flex-direction:column;gap:10px;width:340px;pointer-events:none;';
      document.body.appendChild(root);
    }
    const accent = opts.type === 'error' ? '#ff4d4f' : opts.type === 'ok' ? '#5fb96a' : '#f5a623';
    const card = document.createElement('div');
    card.style.cssText = 'pointer-events:auto;cursor:' + (opts.onClick ? 'pointer' : 'default') +
      ';background:#1a1d21;border:1px solid #3a3a3a;border-left:4px solid ' + accent +
      ';box-shadow:4px 4px 0 rgba(0,0,0,.35);padding:12px 14px;display:flex;gap:10px;align-items:flex-start;' +
      'transform:translateX(120%);transition:transform .35s cubic-bezier(.2,.8,.25,1),opacity .3s;opacity:0;';
    const main = document.createElement('div');
    main.style.cssText = 'flex:1;min-width:0;';
    const t = document.createElement('div');
    t.style.cssText = 'font:700 13px/1.4 "HarmonyOS Sans SC","Microsoft YaHei",sans-serif;color:#fff;';
    t.textContent = title;
    const b = document.createElement('div');
    b.style.cssText = 'margin-top:4px;font:400 12px/1.5 "HarmonyOS Sans SC","Microsoft YaHei",sans-serif;color:#c9d1d9;word-break:break-all;';
    b.textContent = body;
    main.appendChild(t); main.appendChild(b);
    const x = document.createElement('div');
    x.style.cssText = 'flex:none;width:20px;height:20px;line-height:18px;text-align:center;color:#9aa4ad;font-size:14px;cursor:pointer;border:1px solid #3a3a3a;border-radius:3px;';
    x.textContent = '×';
    card.appendChild(main); card.appendChild(x);
    root.appendChild(card);
    const dismiss = () => {
      if (card._gone) return; card._gone = true;
      card.style.transform = 'translateX(120%)'; card.style.opacity = '0';
      setTimeout(() => card.remove(), 380);
    };
    x.onclick = (ev) => { ev.stopPropagation(); dismiss(); };
    if (opts.onClick) card.onclick = () => { dismiss(); try { opts.onClick(); } catch (e) {} };
    requestAnimationFrame(() => { card.style.transform = 'translateX(0)'; card.style.opacity = '1'; });
    setTimeout(dismiss, opts.ms || 6500);
  },

  todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },

  fmtDate(input) {
    if (!input) return '';
    // 兼容 Date 对象与 YYYY-MM-DD 字符串；非法输入原样返回
    let s = input instanceof Date
      ? `${input.getFullYear()}-${String(input.getMonth() + 1).padStart(2, '0')}-${String(input.getDate()).padStart(2, '0')}`
      : String(input);
    if (!/^\d{4}-\d{2}-\d{2}/.test(s)) return s;
    const d = new Date(s.slice(0, 10) + 'T00:00:00');
    if (Number.isNaN(d.getTime())) return s;
    const w = ['日', '一', '二', '三', '四', '五', '六'][d.getDay()];
    const [, m, day] = s.slice(0, 10).split('-');
    return `${Number(m)}月${Number(day)}日 周${w}`;
  },

  priorityLabel(p) { return { high: '高', medium: '中', low: '低' }[p] || '中'; },

  /* ---------- Markdown 渲染（轻量） ---------- */
  markdown(text) {
    if (!text) return '';
    let s = this.esc(text);
    // 代码块（``` 围栏，优先于行内代码处理；esc 已转义 < > &，lang 为纯标识符）
    s = s.replace(/```([\w+-]*)\s*\n?([\s\S]*?)```/g, (m, lang, code) => `<pre class="code-block">${lang ? `<span class="code-lang">${lang}</span>` : ''}${code}</pre>`);
    // 代码行
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    // 标题
    s = s.replace(/^### (.*)$/gm, '<h3>$1</h3>');
    s = s.replace(/^## (.*)$/gm, '<h2>$1</h2>');
    s = s.replace(/^# (.*)$/gm, '<h1>$1</h1>');
    // 引用
    s = s.replace(/^&gt; (.*)$/gm, '<blockquote>$1</blockquote>');
    // 无序列表
    s = s.replace(/^[-*] (.*)$/gm, '<li>$1</li>');
    // 有序列表
    s = s.replace(/^\d+[.、] (.*)$/gm, '<li>$1</li>');
    // 粗体
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    // 链接
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank">$1</a>');
    // 分割线
    s = s.replace(/^---$/gm, '<hr>');
    // 段落换行
    const lines = s.split('\n');
    let html = '';
    let inList = false;
    let listType = null;
    for (const line of lines) {
      if (line.startsWith('<li>')) {
        const type = /^\d+[.、]/.test(line.replace(/<[^>]+>/g, '')) ? 'ol' : 'ul';
        if (!inList || listType !== type) {
          if (inList) html += `</${listType}>`;
          html += `<${type}>`;
          inList = true;
          listType = type;
        }
        html += line;
      } else {
        if (inList) { html += `</${listType}>`; inList = false; listType = null; }
        if (line === '' || line === '<hr>') html += line;
        else if (/^<(h1|h2|h3|blockquote|hr)>/.test(line)) html += line;
        else html += `<p>${line}</p>`;
      }
    }
    if (inList) html += `</${listType}>`;
    // 提取 li 里的纯文本用于有序/无序判断时已处理，这里修正 ul/ol 标签
    html = html.replace(/<ol><li/g, '<ul><li').replace(/<\/li><\/ol>/g, '</li></ul>');
    return html;
  },

  /* ---------- 导航 ---------- */
  sinkNavItem(item) {
    if (!item) return;
    clearTimeout(item._projectionTimer);
    item.classList.remove('hologram', 'departing');
    void item.offsetWidth;
    item.classList.add('departing');
    item._projectionTimer = setTimeout(() => item.classList.remove('departing'), 360);
  },

  liftNavItem(item) {
    if (!item || this.projectedNavItem === item) return;
    const items = [...document.querySelectorAll('.nav-item')];
    const previous = this.projectedNavItem;

    this.sinkNavItem(previous);
    items.forEach((navItem) => {
      const isMutedActive = navItem.classList.contains('active') && navItem !== item;
      navItem.classList.toggle('projection-muted', isMutedActive);
      if (navItem !== item && navItem !== previous) navItem.classList.remove('hologram');
    });

    clearTimeout(item._projectionTimer);
    item.classList.remove('departing', 'projection-muted');
    void item.offsetWidth;
    item.classList.add('hologram');
    this.projectedNavItem = item;
  },

  resetNavProjection() {
    const items = [...document.querySelectorAll('.nav-item')];
    const active = items.find((item) => item.classList.contains('active'));
    const previous = this.projectedNavItem;

    if (previous && previous !== active) this.sinkNavItem(previous);
    items.forEach((item) => {
      item.classList.remove('projection-muted');
      if (item !== active && item !== previous) item.classList.remove('hologram');
    });
    if (active) {
      clearTimeout(active._projectionTimer);
      active.classList.remove('departing');
      active.classList.add('hologram');
    }
    this.projectedNavItem = active || null;
  },

  initNavProjection() {
    const nav = document.getElementById('nav');
    const items = [...document.querySelectorAll('.nav-item')];
    items.forEach((item) => {
      item.tabIndex = 0;
      item.addEventListener('pointerenter', () => this.liftNavItem(item));
      item.addEventListener('focus', () => this.liftNavItem(item));
      item.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          item.click();
        }
      });
    });
    nav.addEventListener('pointerleave', () => this.resetNavProjection());
    nav.addEventListener('focusout', (event) => {
      if (!nav.contains(event.relatedTarget)) this.resetNavProjection();
    });
    this.resetNavProjection();
  },

  async init() {
    const settings = await window.api.store.getSettings();
    this.state.settings = settings;
    this.state.projects = await window.api.store.list('projects');
    this.updateAiStatus();

    // nav 点击采用容器级事件委托（见文件底部 bindNav），此处不再逐项绑定，避免双重触发
    this.initSidebarToggle();
    this.initNavProjection();
    const assistantToggle = document.getElementById('assistantToggle');
    assistantToggle.addEventListener('click', () => window.Assistant.open());
    assistantToggle.addEventListener('pointermove', (e) => {
      const rect = assistantToggle.getBoundingClientRect();
      const px = ((e.clientX - rect.left) / rect.width - .5) * 2;
      const py = ((e.clientY - rect.top) / rect.height - .5) * 2;
      assistantToggle.style.setProperty('--assistant-rx', `${(-py * 4.5).toFixed(2)}deg`);
      assistantToggle.style.setProperty('--assistant-ry', `${(px * 7).toFixed(2)}deg`);
      assistantToggle.style.setProperty('--avatar-x', `${(px * 6).toFixed(2)}px`);
      assistantToggle.style.setProperty('--avatar-y', `${(py * 4).toFixed(2)}px`);
    });
    assistantToggle.addEventListener('pointerleave', () => {
      assistantToggle.style.removeProperty('--assistant-rx');
      assistantToggle.style.removeProperty('--assistant-ry');
      assistantToggle.style.removeProperty('--avatar-x');
      assistantToggle.style.removeProperty('--avatar-y');
    });
    document.getElementById('assistantClose').addEventListener('click', () => window.Assistant.close());
    document.getElementById('assistantMask').addEventListener('click', () => window.Assistant.close());

    // 自定义模块：读取持久化 → 渲染侧边栏 → 绑定"+ 新增模块"按钮
    await this.initCustomModules();

    this.navigate('tasks');
  },

  initSidebarToggle() {
    const sidebar = document.getElementById('sidebar');
    const toggle = document.getElementById('sidebarToggle');
    let collapsed = false;
    try { collapsed = localStorage.getItem('research-workbench.sidebar-collapsed') === '1'; } catch (error) { /* ignore */ }
    const apply = () => {
      sidebar.classList.toggle('collapsed', collapsed);
      document.querySelector('.app').classList.toggle('sidebar-collapsed', collapsed);
      toggle.setAttribute('aria-label', collapsed ? '展开侧边栏' : '收起侧边栏');
      toggle.setAttribute('aria-expanded', String(!collapsed));
    };
    apply();
    toggle.addEventListener('click', () => {
      collapsed = !collapsed;
      apply();
      try { localStorage.setItem('research-workbench.sidebar-collapsed', collapsed ? '1' : '0'); } catch (error) { /* ignore */ }
      setTimeout(() => window.dispatchEvent(new Event('resize')), 280);
    });
  },

  animatePage(page) {
    if (!page) return;
    clearTimeout(page._entryTimer);
    page.classList.remove('page-entering');
    void page.offsetWidth;
    page.classList.add('page-entering');
    page._entryTimer = setTimeout(() => page.classList.remove('page-entering'), 760);
  },

  navigate(page) {
    console.log('[navigate] 目标页面:', page);
    this.state.activePage = page;
    const main = document.querySelector('.main');
    const lightWorkspaces = new Set(['tasks', 'literature', 'inspirations', 'reports', 'github', 'settings', 'account', 'schedule', 'dailyPlan']);
    main.dataset.workspace = page;
    main.classList.toggle('workspace-light', lightWorkspaces.has(page));
    const bgWord = document.getElementById('bgWord');
    if (bgWord) bgWord.textContent = page.replace(/(?<!^)(?=[A-Z])/g, ' ').toUpperCase();
    document.querySelectorAll('.nav-item').forEach((n) => n.classList.toggle('active', n.dataset.page === page));
    document.querySelectorAll('.page').forEach((p) => p.classList.toggle('active', p.id === `page-${page}`));
    this.resetNavProjection();

    const routers = { tasks: 'Tasks', board: 'Board', literature: 'Literature', projects: 'Projects', inspirations: 'Inspirations', reports: 'Reports', github: 'Github', schedule: 'Schedule', dailyPlan: 'DailyPlan', time: 'Time', fitness: 'Fitness', settings: 'Settings', account: 'Account', approval: 'Approval', workstations: 'Workstations' };
    const routerName = routers[page];
    console.log('[navigate] 查找 window.' + routerName + ': ', !!window[routerName]);
    const fn = window[routerName];
    const activePage = document.getElementById(`page-${page}`);
    if (fn && typeof fn.render === 'function') {
      Promise.resolve(fn.render())
        .then(() => { console.log('[navigate] render 成功:', page); this.animatePage(activePage); })
        .catch((error) => {
          console.error(`页面加载失败 (${page}):`, error);
          this.toast(`页面加载失败：${error.message}`, 'error');
        });
    } else {
      console.warn('[navigate] 未找到 render 函数或模块对象:', routerName, fn);
      this.animatePage(activePage);
    }
  },

  async updateAiStatus() {
    const on = await window.api.ai.isConfigured();
    document.getElementById('aiStatusDot').classList.toggle('on', !!on);
  },

  projectName(id) {
    const p = this.state.projects.find((x) => x.id === id);
    return p ? p.name : null;
  },

  /* ============ 自定义模块：初始化 / 渲染 / 持久化 ============ */

  async initCustomModules() {
    // 1) 读取已保存的模块列表
    const saved = await window.api.store.getModules();
    this.state.customModules = Array.isArray(saved) ? saved : [];

    // 2) 给硬编码的非锁定 nav-item 也加上删除按钮
    document.querySelectorAll('.nav-item').forEach((el) => {
      const page = el.dataset.page;
      if (!page || this.LOCKED_PAGES.has(page)) return;
      // 如果它还没被标记为 nav-custom，加上
      if (!el.classList.contains('nav-custom')) {
        el.classList.add('nav-custom');
        if (!el.querySelector('.nav-remove')) {
          const btn = document.createElement('span');
          btn.className = 'nav-remove';
          btn.title = '移除';
          btn.dataset.remove = page;
          btn.textContent = '×';
          el.appendChild(btn);
        }
      }
    });

    // 3) 渲染用户新增的模块到 customModulesContainer
    this.renderCustomModules();
    // 注意："+ 新增模块" 的点击绑定已在 HTML inline onclick + bindNav 里处理，这里不重复
  },

  renderCustomModules() {
    const container = document.getElementById('customModulesContainer');
    if (!container) return;
    container.innerHTML = '';
    this.state.customModules.forEach((mod) => {
      const el = document.createElement('a');
      el.className = 'nav-item nav-custom';
      el.dataset.page = mod.pageId;
      el.href = 'javascript:void(0)';
      const icon = mod.icon || (this.PRESET_MODULES.find((p) => p.key === mod.key) || {}).icon || '';
      const icoStyle = icon ? ` style="background-image:url('${icon}')"` : '';
      el.innerHTML = `
        <span class="nav-ico"${icoStyle}>${mod.ico}</span>
        <span>${mod.name}</span>
        <small>${mod.enTag}</small>
        <span class="nav-remove" title="移除" data-remove="${mod.pageId}">×</span>
      `;
      container.appendChild(el);
    });
  },

  renderCustomPage(mod) {
    const titleEl = document.getElementById('customModuleTitle');
    const subEl = document.getElementById('customModuleSub');
    const bodyEl = document.getElementById('customModuleBody');
    if (titleEl) titleEl.textContent = mod.name;
    if (subEl) subEl.textContent = mod.desc || `${mod.enTag} · 功能开发中`;
    if (bodyEl) {
      bodyEl.innerHTML = `
        <div class="empty-tip" style="font-size:15px;line-height:1.8;">
          <div style="font-family:var(--display-cjk);font-weight:700;font-size:22px;margin-bottom:10px;color:var(--accent);">${mod.name}</div>
          <p>${mod.desc || '模块功能正在开发中，敬请期待。'}</p>
          <p style="margin-top:8px;font-size:13px;color:#888;">Module Key: ${mod.key} · Page ID: ${mod.pageId}</p>
        </div>
      `;
    }
  },

  openModulePicker() {
    try {
      this.closeModulePicker();
      // 动态创建弹窗：不依赖预置 DOM 和外部 CSS，内联样式保证一定显示
      const mask = document.createElement('div');
      mask.id = 'dynModulePicker';
      mask.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.76);backdrop-filter:blur(5px);';
      const modal = document.createElement('div');
      modal.style.cssText = 'width:640px;max-width:92vw;max-height:80vh;overflow:auto;background:#12161d;border:1px solid #2b303a;border-top:3px solid #d8b77e;box-shadow:0 24px 60px rgba(0,0,0,.6);padding:24px;';
      modal.innerHTML = `
        <h3 style="margin:0 0 12px;font-size:20px;color:#e8eaec;">新增模块 <small style="font-size:12px;color:#8a9099;font-weight:normal;">选择一个模块加入侧边栏</small></h3>
        <input id="dynModuleSearch" placeholder="搜索模块…" style="width:100%;padding:10px 12px;margin-bottom:14px;border:1px solid #2b303a;background:#0e1218;color:#e8eaec;font-size:14px;box-sizing:border-box;">
        <div id="dynModuleGrid" style="display:grid;grid-template-columns:1fr 1fr;gap:12px;"></div>
        <div style="display:flex;justify-content:flex-end;margin-top:18px;">
          <button id="dynModuleClose" style="padding:10px 22px;border:1px solid #2b303a;background:#1a2028;color:#e8eaec;font-weight:700;cursor:pointer;">取消</button>
        </div>
      `;
      mask.appendChild(modal);
      document.body.appendChild(mask);
      mask.addEventListener('click', (e) => { if (e.target === mask) this.closeModulePicker(); });
      modal.querySelector('#dynModuleClose').addEventListener('click', () => this.closeModulePicker());
      const search = modal.querySelector('#dynModuleSearch');
      search.addEventListener('input', () => this.renderModulePickerGrid(search.value));
      this.renderModulePickerGrid('');
      setTimeout(() => { try { search.focus(); } catch (_) {} }, 50);
    } catch (e) {
      console.error('openModulePicker 失败:', e);
    }
  },

  closeModulePicker() {
    const dyn = document.getElementById('dynModulePicker');
    if (dyn) dyn.remove();
    const legacy = document.getElementById('modulePickerModal');
    if (legacy) legacy.classList.add('hidden');
  },

  renderModulePickerGrid(filter = '') {
    try {
      const grid = document.getElementById('dynModuleGrid');
      if (!grid) return;
      const modules = this.state && this.state.customModules ? this.state.customModules : [];
      const preset = this.PRESET_MODULES || [];
      const addedKeys = new Set(modules.map((m) => m.key));
      const kw = (filter || '').trim().toLowerCase();
      const serverOn = !!(window.apiClient && window.apiClient.mode === 'server' && window.apiClient.isLoggedIn());
      const list = preset.filter((m) =>
        (!m.serverOnly || serverOn) &&
        (!kw || m.name.toLowerCase().includes(kw) || m.enTag.toLowerCase().includes(kw) || m.desc.toLowerCase().includes(kw))
      );
      grid.innerHTML = list.map((m) => {
        const added = addedKeys.has(m.key);
        const bg = added ? '#1a2028' : '#0d2e3f';
        return `
          <div data-key="${m.key}" data-added="${added}" title="${m.desc}" style="display:flex;align-items:center;gap:14px;padding:14px 16px;border:1px solid ${added ? '#2b303a' : '#1d7ba6'};background:${bg};cursor:${added ? 'default' : 'pointer'};opacity:${added ? 0.55 : 1};">
            <img src="${m.icon || ''}" alt="" style="width:40px;height:40px;object-fit:contain;flex:0 0 auto;filter:drop-shadow(0 0 6px rgba(216, 183, 126,.25));" onerror="this.style.visibility='hidden'">
            <div style="min-width:0;">
              <div style="font-weight:800;font-size:15px;color:#e8eaec;">[${m.enTag}] ${m.name}${added ? ' · 已添加' : ''}</div>
              <div style="font-size:12px;color:#8a9099;margin-top:6px;">${m.desc}</div>
            </div>
          </div>
        `;
      }).join('');
      grid.querySelectorAll('[data-key][data-added="false"]').forEach((card) => {
        card.addEventListener('click', () => {
          this.addModuleByKey(card.dataset.key);
        });
      });
    } catch (e) {
      console.error('renderModulePickerGrid 失败:', e);
    }
  },

  async addModuleByKey(key) {
    try {
      console.log('[addModuleByKey] 收到 key:', key);
      const preset = this.PRESET_MODULES.find((m) => m.key === key);
      if (!preset) { console.warn('[addModuleByKey] 未找到预设模块:', key); return; }
      if (this.state.customModules.some((m) => m.key === key)) {
        this.toast('该模块已添加', 'info'); return;
      }
      // 检查是否已在侧边栏（硬编码 nav-item）
      const existingNav = document.querySelector(`.nav-item[data-page="${preset.key}"]`);
      if (existingNav) {
        this.toast('该模块已在侧边栏中', 'info');
        this.navigate(preset.key);
        this.closeModulePicker();
        return;
      }
      // 分配 nav-ico 编号（锁定项占 01-06，动态模块从 07 起）
      const existingNums = this.state.customModules.map((m) => parseInt(m.ico, 10) || 0);
      const nextNum = Math.max(6, ...existingNums) + 1;
      const mod = {
        key: preset.key,
        name: preset.name,
        enTag: preset.enTag,
        desc: preset.desc,
        ico: String(nextNum).padStart(2, '0'),
        icon: preset.icon || '',
        pageId: preset.key
      };
      console.log('[addModuleByKey] 创建模块对象:', mod);
      this.state.customModules.push(mod);
      await this.persistModules();
      console.log('[addModuleByKey] 持久化完成，渲染侧边栏...');
      this.renderCustomModules();
      this.initNavProjection();
      console.log('[addModuleByKey] 跳转到页面:', mod.pageId);
      this.navigate(mod.pageId);
      this.toast(`已添加「${mod.name}」`, 'ok');
      this.closeModulePicker();
    } catch (e) {
      console.error('[addModuleByKey] 失败:', e);
      this.toast('添加失败: ' + e.message, 'error');
    }
  },

  async removeModule(pageId) {
    // 1) 先从 customModules 持久化列表里找
    const idx = this.state.customModules.findIndex((m) => m.pageId === pageId);
    if (idx >= 0) {
      const mod = this.state.customModules[idx];
      this.state.customModules.splice(idx, 1);
      await this.persistModules();
      this.renderCustomModules();
      this.toast(`已移除「${mod.name}」`, 'info');
    } else {
      // 2) 硬编码 nav-item：直接从 DOM 移除
      const item = document.querySelector(`.nav-item[data-page="${pageId}"]`);
      if (item) {
        const name = item.querySelector('span:last-child')?.textContent || pageId;
        item.remove();
        this.toast(`已移除「${name}」`, 'info');
      }
    }
    this.navigate('tasks');
  },

  async persistModules() {
    try { await window.api.store.saveModules(this.state.customModules); }
    catch (e) { console.error('保存模块列表失败:', e); }
  }
};

/* ---------- 弹窗通用 ---------- */
const Modal = {
  open(elId) { document.getElementById(elId).classList.remove('hidden'); },
  close(elId) { document.getElementById(elId).classList.add('hidden'); }
};

/* 挂载到 window，供各模块使用 */
window.App = App;
window.Modal = Modal;

/*
 * 导航容器级事件委托
 * 脚本加载即绑定，不依赖 App.init() 完成（前置 await/异步失败不影响导航可用）。
 * 通过 closest() 命中 .nav-item，preventDefault 阻止 <a> 默认导航/刷新，
 * 再调用 App.navigate 切换功能区域。
 */
(function bindNav() {
  const nav = document.getElementById('nav');
  if (!nav) return;
  nav.addEventListener('click', (event) => {
    // 自定义模块的 × 移除按钮：单独处理，阻止冒泡
    const removeBtn = event.target.closest('[data-remove]');
    if (removeBtn) {
      event.preventDefault();
      event.stopPropagation();
      App.removeModule(removeBtn.dataset.remove);
      return;
    }
    const item = event.target.closest('.nav-item');
    if (!item) return;
    // 排除 "+ 新增模块"按钮和没有 data-page 的条目
    if (item.classList.contains('nav-add-module')) return;
    const page = item.dataset.page;
    if (!page) return;
    event.preventDefault();
    App.navigate(page);
  });

  // 模块选择弹窗：关闭 / 搜索
  const closeBtn = document.getElementById('modulePickerClose');
  if (closeBtn) closeBtn.addEventListener('click', () => App.closeModulePicker());
  const mask = document.getElementById('modulePickerModal');
  if (mask) mask.addEventListener('click', (e) => { if (e.target === mask) App.closeModulePicker(); });
  const search = document.getElementById('modulePickerSearch');
  if (search) search.addEventListener('input', () => App.renderModulePickerGrid(search.value));
})();

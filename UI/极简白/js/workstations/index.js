/**
 * 人员任务查看（平面工位看板）
 * - 仅数据中心（服务器模式）可用
 * - 逻辑画布尺寸可自定义（800~8000，像素坐标存储，放大/缩小位置不位移），尺寸随数据中心多端同步
 * - 滚轮缩放、拖空白平移；添加工位：先选图片（工位 / 墙壁），图片落到画布
 * - 左键点中图片 → 浮动工具条：旋转90° / 编辑 / 删除；工位右键也可编辑，墙壁无右键菜单
 * - 位置冻结开关：开启后不能拖动，防止误触
 * - 工位：名称 / 状态（工作中·闲置·下班·离职）/ 备注（显示在状态牌下方），多端实时同步
 * 样式自包含（.ws- 前缀），四个主题表现一致
 */
(function () {
  'use strict';

  const DEFAULT_CANVAS = { w: 2400, h: 1600 };
  const CANVAS_MIN = 800;
  const CANVAS_MAX = 8000;
  const CANVAS_PRESETS = [[2400, 1600], [3200, 2000], [4000, 2600], [4800, 3200]];
  const MIN_SCALE = 0.2;
  const MAX_SCALE = 2.5;
  const LABEL_H = 58; // 外置状态牌（样式一/二）+备注占用的高度（拖拽边界用）
  const BADGE_INSET = 10; // 样式三状态牌距桌面视觉上边向内的距离（放在桌子内部，便于对照归属）
  const SNAP_PX = 8; // 拖拽边缘吸附阈值（屏幕像素，按当前缩放换算为画布像素）
  const ITEM_MIN_SCALE = 0.4;
  const ITEM_MAX_SCALE = 3;
  const WALL_MIN_STRETCH = 0.3;
  const WALL_MAX_STRETCH = 4;

  // w/h 为图片在逻辑画布上的占位尺寸（像素），kind=wall 为墙壁装饰，无信息牌/无右键菜单
  const ICONS = [
    { key: 'desk1', label: '样式一 · 电脑工位', src: 'assets/workstations/desk1.png', w: 130, h: 130, kind: 'station' },
    { key: 'desk2', label: '样式二 · 桌位',     src: 'assets/workstations/desk2.png', w: 130, h: 130, kind: 'station' },
    { key: 'desk3', label: '样式三 · 笔记本工位', src: 'assets/workstations/desk3.png', w: 176, h: 135, kind: 'station', innerBadge: true },
    { key: 'wall',  label: '墙壁隔断',          src: 'assets/workstations/wall.png',  w: 44,  h: 184, kind: 'wall' }
  ];

  const Workstations = {
    list: [],
    canvas: { w: DEFAULT_CANVAS.w, h: DEFAULT_CANVAS.h },
    view: { scale: 1, tx: 0, ty: 0 },
    selectedId: null,
    frozen: false,
    _loaded: false,
    _dragging: false,
    _bound: false,

    STATUS_META: {
      working:  { label: '工作中', color: '#3a9d47' },
      idle:     { label: '闲置',   color: '#d98e04' },
      off:      { label: '下班',   color: '#9aa0a6' },
      resigned: { label: '离职',   color: '#d33' }
    },

    iconMeta(key) {
      return ICONS.find(i => i.key === key) || ICONS[0];
    },

    serverActive() {
      return !!(window.apiClient && window.apiClient.mode === 'server' && window.apiClient.isLoggedIn());
    },

    async render() {
      const root = document.getElementById('page-workstations');
      if (!root) return;
      this.injectStyle();
      this.frozen = localStorage.getItem('ws-frozen') === '1';
      this.selectedId = null;

      if (!this.serverActive()) {
        root.innerHTML =
          '<div class="ws-wrap">' +
            '<header class="ws-head"><div><h1>人员任务查看</h1>' +
            '<p class="ws-sub">平面办公工位 · 人员状态一目了然</p></div></header>' +
            '<div class="ws-offline">📡 开通并连接数据中心后，即可使用人员任务查看面板</div>' +
          '</div>';
        return;
      }

      const me = window.apiClient.getCurrentUser();
      const isAdmin = !!(me && me.role === 'admin');
      const clearBtn = isAdmin
        ? '<button class="ws-btn ws-btn-danger" id="wsClearBtn" title="清空所有工位和墙壁（不可恢复）">🧹 清空布局</button>'
        : '';

      root.innerHTML =
        '<div class="ws-wrap">' +
          '<header class="ws-head">' +
            '<div><h1>人员任务查看</h1><p class="ws-sub">平面图 · 滚轮缩放 / 拖空白平移 / 拖图片自动吸附对齐 / 左键点图片出操作条 / 工位右键编辑</p></div>' +
            '<div class="ws-head-actions">' +
              '<div class="ws-legend">' +
                '<span><i style="background:#3a9d47"></i>工作中</span>' +
                '<span><i style="background:#d98e04"></i>闲置</span>' +
                '<span><i style="background:#9aa0a6"></i>下班</span>' +
                '<span><i style="background:#d33"></i>离职</span>' +
              '</div>' +
              clearBtn +
              '<button class="ws-btn" id="wsCanvasBtn">📐 画布大小</button>' +
              '<button class="ws-btn" id="wsFreeze"></button>' +
              '<button class="ws-btn ws-btn-primary" id="wsAddBtn">＋ 添加图片</button>' +
            '</div>' +
          '</header>' +
          '<div class="ws-board" id="wsBoard">' +
            '<div class="ws-canvas" id="wsCanvas">' +
              '<div class="ws-empty" id="wsEmpty">还没有内容，点击右上角「＋ 添加图片」选择工位或墙壁</div>' +
              '<div class="ws-guides" id="wsGuides"></div>' +
            '</div>' +
            '<div class="ws-zoombar">' +
              '<button class="ws-zb" id="wsZoomOut" title="缩小">－</button>' +
              '<span class="ws-zoomval" id="wsZoomVal">100%</span>' +
              '<button class="ws-zb" id="wsZoomIn" title="放大">＋</button>' +
              '<button class="ws-zb ws-zb-fit" id="wsFit" title="适应画布">适应</button>' +
            '</div>' +
            '<div class="ws-hint" id="wsHint"></div>' +
          '</div>' +
        '</div>';

      document.getElementById('wsAddBtn').onclick = () => this.openIconPicker();
      document.getElementById('wsCanvasBtn').onclick = () => this.openCanvasModal();
      document.getElementById('wsFreeze').onclick = () => this.toggleFreeze();
      const clearEl = document.getElementById('wsClearBtn');
      if (clearEl) clearEl.onclick = () => this.confirmClearAll();
      document.getElementById('wsZoomIn').onclick = () => this.zoomAtCenter(1.2);
      document.getElementById('wsZoomOut').onclick = () => this.zoomAtCenter(1 / 1.2);
      document.getElementById('wsFit').onclick = () => this.fitView();
      this.applyCanvasSize();
      this.updateFreezeUI();

      this.bindBoard();
      requestAnimationFrame(() => this.fitView());
      await this.loadList();
      this.bindWs();
    },

    async loadList() {
      try {
        const r = await window.apiClient.request('GET', '/workstations');
        this.list = (r && r.workstations) || [];
        this._loaded = true;
        if (this.applyServerCanvas(r && r.canvas)) this.applyCanvasSize();
        this.renderItems();
      } catch (e) {
        App.toast('工位数据加载失败：' + (e.message || ''), 'error');
      }
    },

    async fetchInBackground() {
      if (!this.serverActive() || this._dragging) return;
      const active = document.getElementById('page-workstations');
      if (!active || !active.classList.contains('active')) return;
      try {
        const r = await window.apiClient.request('GET', '/workstations');
        this.list = (r && r.workstations) || [];
        // 别人改了画布大小时同步尺寸，但不抢当前视野（仅夹取）
        if (this.applyServerCanvas(r && r.canvas)) {
          this.applyCanvasSize();
          this.clampView();
          this.applyView();
        }
        this.renderItems();
      } catch (e) {}
    },

    // 采纳服务器下发的画布尺寸，返回是否发生变化
    applyServerCanvas(c) {
      if (!c) return false;
      const w = parseInt(c.w, 10), h = parseInt(c.h, 10);
      if (!isFinite(w) || !isFinite(h)) return false;
      if (w === this.canvas.w && h === this.canvas.h) return false;
      this.canvas = { w, h };
      return true;
    },

    // 把逻辑尺寸写到画布 DOM（CSS 中仅保留默认兜底值）
    applyCanvasSize() {
      const canvas = document.getElementById('wsCanvas');
      if (canvas) {
        canvas.style.width = this.canvas.w + 'px';
        canvas.style.height = this.canvas.h + 'px';
      }
      const empty = document.getElementById('wsEmpty');
      if (empty) empty.style.top = Math.round(this.canvas.h / 2 - 60) + 'px';
    },

    /* ============ 冻结位置 ============ */
    toggleFreeze() {
      this.frozen = !this.frozen;
      localStorage.setItem('ws-frozen', this.frozen ? '1' : '0');
      this.selectedId = null;
      this.updateFreezeUI();
      this.renderItems();
      App.toast(this.frozen ? '位置已冻结，无法拖动图片' : '已解除冻结，可以拖动排版', this.frozen ? 'info' : 'ok');
    },

    updateFreezeUI() {
      const btn = document.getElementById('wsFreeze');
      const board = document.getElementById('wsBoard');
      const hint = document.getElementById('wsHint');
      if (btn) {
        btn.textContent = this.frozen ? '🔒 位置已冻结' : '🔓 位置可移动';
        btn.classList.toggle('ws-btn-on', this.frozen);
      }
      if (board) board.classList.toggle('ws-frozen', this.frozen);
      if (hint) hint.textContent = this.frozen
        ? '已冻结：滚轮缩放 · 左键点图片出操作条（不能拖动/缩放）'
        : '滚轮缩放画布 · 拖空白平移 · 拖图片排版 · 左键点图片：工位旋转/缩放，墙壁旋转/沿墙拉伸';
    },

    /* ============ 画布视图（缩放/平移） ============ */
    applyView() {
      const canvas = document.getElementById('wsCanvas');
      if (canvas) {
        canvas.style.transform = 'translate(' + this.view.tx + 'px,' + this.view.ty + 'px) scale(' + this.view.scale + ')';
      }
      const z = document.getElementById('wsZoomVal');
      if (z) z.textContent = Math.round(this.view.scale * 100) + '%';
    },

    fitView() {
      const board = document.getElementById('wsBoard');
      if (!board) return;
      const w = board.clientWidth - 48, h = board.clientHeight - 48;
      const scale = Math.min(w / this.canvas.w, h / this.canvas.h, 1);
      this.view.scale = Math.max(MIN_SCALE, scale);
      this.view.tx = (board.clientWidth - this.canvas.w * this.view.scale) / 2;
      this.view.ty = (board.clientHeight - this.canvas.h * this.view.scale) / 2;
      this.applyView();
    },

    zoomAtCenter(factor) {
      const board = document.getElementById('wsBoard');
      if (!board) return;
      this.zoomAt(board.clientWidth / 2, board.clientHeight / 2, factor);
    },

    zoomAt(mx, my, factor) {
      const v = this.view;
      const s2 = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.scale * factor));
      if (s2 === v.scale) return;
      const lx = (mx - v.tx) / v.scale;
      const ly = (my - v.ty) / v.scale;
      v.scale = s2;
      v.tx = mx - lx * s2;
      v.ty = my - ly * s2;
      this.clampView();
      this.applyView();
    },

    clampView() {
      const board = document.getElementById('wsBoard');
      if (!board) return;
      const v = this.view, cw = this.canvas.w * v.scale, ch = this.canvas.h * v.scale;
      const pad = 120;
      if (cw >= board.clientWidth) {
        v.tx = Math.min(pad, Math.max(board.clientWidth - cw - pad, v.tx));
      } else {
        v.tx = (board.clientWidth - cw) / 2;
      }
      if (ch >= board.clientHeight) {
        v.ty = Math.min(pad, Math.max(board.clientHeight - ch - pad, v.ty));
      } else {
        v.ty = (board.clientHeight - ch) / 2;
      }
    },

    screenToCanvas(clientX, clientY) {
      const rect = document.getElementById('wsBoard').getBoundingClientRect();
      return {
        x: (clientX - rect.left - this.view.tx) / this.view.scale,
        y: (clientY - rect.top - this.view.ty) / this.view.scale
      };
    },

    bindBoard() {
      const board = document.getElementById('wsBoard');
      if (!board || board._wsBound) return;
      board._wsBound = true;

      board.addEventListener('wheel', (ev) => {
        if (ev.target.closest('.ws-zoombar') || ev.target.closest('.ws-tools')) return;
        ev.preventDefault();
        const rect = board.getBoundingClientRect();
        const factor = ev.deltaY < 0 ? 1.12 : 1 / 1.12;
        this.zoomAt(ev.clientX - rect.left, ev.clientY - rect.top, factor);
      }, { passive: false });

      // 左键拖空白平移；点空白取消选中；右键空白不出菜单
      board.addEventListener('mousedown', (ev) => {
        if (ev.target.closest('.ws-item') || ev.target.closest('.ws-zoombar')) return;
        if (ev.button === 2) { ev.preventDefault(); return; }
        if (ev.button !== 0) return;
        const startX = ev.clientX, startY = ev.clientY;
        const ox = this.view.tx, oy = this.view.ty;
        let panning = false;
        board.classList.add('ws-panning');

        const move = (e2) => {
          const dx = e2.clientX - startX, dy = e2.clientY - startY;
          if (!panning && Math.hypot(dx, dy) > 4) panning = true;
          if (!panning) return;
          this.view.tx = ox + dx;
          this.view.ty = oy + dy;
          this.clampView();
          this.applyView();
        };
        const up = () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          board.classList.remove('ws-panning');
          if (!panning) this.selectItem(null);
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });

      board.addEventListener('contextmenu', (ev) => {
        if (!ev.target.closest('.ws-item')) ev.preventDefault();
      });
    },

    /* ============ 选中 ============ */
    selectItem(id) {
      if (this.selectedId === id) return;
      this.selectedId = id;
      this.renderItems();
    },

    /* ============ 元素渲染 ============ */
    // 元素局部尺寸（未旋转）：工位等比缩放；墙壁宽度恒定，只沿长度方向拉伸
    localSize(s, meta) {
      const sc = s.scale || 1;
      if (s.kind === 'wall') {
        // 忽略任何历史 scale，墙的粗细永远是原始宽度
        return { w: meta.w, h: meta.h * (s.stretchY || 1) };
      }
      return { w: meta.w * sc, h: meta.h * sc };
    },

    // 图片旋转后的视觉宽高（不含标签）
    visualSize(s, meta) {
      const loc = this.localSize(s, meta);
      const swap = (Math.round(s.rotation) % 180) !== 0;
      return { loc, iw: swap ? loc.h : loc.w, ih: swap ? loc.w : loc.h };
    },

    // 旋转后视觉矩形（画布坐标系 AABB，90° 步进所以无斜框）；x/y 省略时取元素当前原点
    visualRect(s, meta, x, y) {
      const { loc, iw, ih } = this.visualSize(s, meta);
      const px = x === undefined ? s.posX : x;
      const py = y === undefined ? s.posY : y;
      return { x: px + (loc.w - iw) / 2, y: py + (loc.h - ih) / 2, w: iw, h: ih };
    },

    // 按旋转后的视觉边界夹取盒子原点（图片绕盒中心旋转，90° 时原点可以为负，这样才能贴住画布边缘）
    clampItemPos(s, meta, x, y) {
      const { loc, iw, ih } = this.visualSize(s, meta);
      const W = this.canvas.w, H = this.canvas.h;
      const minX = (iw - loc.w) / 2;
      const maxX = W - (iw + loc.w) / 2;
      const minY = (ih - loc.h) / 2;
      let maxY = H - (ih + loc.h) / 2;
      // 样式一/二状态牌固定在盒子下方（不随旋转），底边要给状态牌留位；样式三状态牌在桌面内部，四面可贴边
      if (s.kind === 'station' && !meta.innerBadge) maxY = Math.min(maxY, H - loc.h - LABEL_H);
      return {
        x: Math.min(maxX, Math.max(minX, x)),
        y: Math.min(maxY, Math.max(minY, y))
      };
    },

    // 拖拽吸附：自身 左/中/右（上/中/下）对齐其他元素的【同名线】及画布边，返回吸附后的盒子原点并显示辅助线
    // 规则（元素多时避免“处处被吸、上下拖不动”）：
    //  1) 只做同名线对齐（左对左/中对中/右对右），禁止任意交叉配对；
    //  2) 只与「垂直于对齐方向上投影有交集」的元素对齐（上下对齐要求 x 范围相交，左右对齐要求 y 范围相交）
    //     —— 远处的排、高墙不再在整个行程里乱吸；
    //  3) 画布边只参与边对边（顶/底边，不参与中线）。
    snapPosition(s, meta, x, y) {
      const p = this.clampItemPos(s, meta, x, y);
      const rect = this.visualRect(s, meta, p.x, p.y);
      const thr = SNAP_PX / Math.max(0.05, this.view.scale);
      // 扁平数组，每元素固定压入 [起点, 中点, 终点] 三条同名线
      const vLines = []; // 垂直线（对齐 x）：候选必须与我在 y 方向投影相交
      const hLines = []; // 水平线（对齐 y）：候选必须与我在 x 方向投影相交
      this.list.forEach((o) => {
        if (o.id === s.id) return;
        const r = this.visualRect(o, this.iconMeta(o.icon));
        if (r.y < rect.y + rect.h && r.y + r.h > rect.y) {
          vLines.push(r.x, r.x + r.w / 2, r.x + r.w);
        }
        if (r.x < rect.x + rect.w && r.x + r.w > rect.x) {
          hLines.push(r.y, r.y + r.h / 2, r.y + r.h);
        }
      });
      const myV = [rect.x, rect.x + rect.w / 2, rect.x + rect.w];
      const myH = [rect.y, rect.y + rect.h / 2, rect.y + rect.h];
      // 同名线（索引 k 对齐）+ 画布边只比起点(k=0)/终点(k=2)
      const bestSame = (mine, lines, edgeStart, edgeEnd) => {
        let best = null;
        const consider = (m, c) => {
          const d = Math.abs(m - c);
          if (d <= thr && (!best || d < best.d)) best = { d, m, c };
        };
        for (let i = 0; i + 2 < lines.length; i += 3) {
          for (let k = 0; k < 3; k++) consider(mine[k], lines[i + k]);
        }
        consider(mine[0], edgeStart);
        consider(mine[2], edgeEnd);
        return best;
      };
      const bv = bestSame(myV, vLines, 0, this.canvas.w);
      const bh = bestSame(myH, hLines, 0, this.canvas.h);
      if (bv) rect.x += bv.c - bv.m;
      if (bh) rect.y += bh.c - bh.m;
      const { loc, iw, ih } = this.visualSize(s, meta);
      // 视觉左上 → 盒子原点；再夹一次兜底（贴画布边时夹取边界与吸附线一致，不会互斥）
      const pc = this.clampItemPos(s, meta, rect.x + (iw - loc.w) / 2, rect.y + (ih - loc.h) / 2);
      this.showGuides(bv ? bv.c : null, bh ? bh.c : null);
      return pc;
    },

    showGuides(vx, vy) {
      const g = document.getElementById('wsGuides');
      if (!g) return;
      let html = '';
      if (vx !== null && vx !== undefined) {
        html += '<div class="ws-g-v" style="left:' + Math.round(vx) + 'px"></div>';
      }
      if (vy !== null && vy !== undefined) {
        html += '<div class="ws-g-h" style="top:' + Math.round(vy) + 'px"></div>';
      }
      g.innerHTML = html;
    },

    hideGuides() {
      const g = document.getElementById('wsGuides');
      if (g) g.innerHTML = '';
    },

    clampItemScale(v) {
      return Math.min(ITEM_MAX_SCALE, Math.max(ITEM_MIN_SCALE, Math.round(v * 100) / 100));
    },
    clampWallStretch(v) {
      return Math.min(WALL_MAX_STRETCH, Math.max(WALL_MIN_STRETCH, Math.round(v * 100) / 100));
    },

    renderItems() {
      const canvas = document.getElementById('wsCanvas');
      if (!canvas) return;
      canvas.querySelectorAll('.ws-item').forEach(n => n.remove());
      const empty = document.getElementById('wsEmpty');
      if (empty) empty.style.display = this.list.length ? 'none' : '';

      this.list.forEach((s) => {
        const meta = this.iconMeta(s.icon);
        const { loc, iw, ih } = this.visualSize(s, meta);
        const el = document.createElement('div');
        el.className = 'ws-item ws-kind-' + s.kind + (s.kind === 'station' ? ' ws-st-' + s.status : '') +
          (this.selectedId === s.id ? ' ws-selected' : '');
        el.dataset.id = s.id;
        // 外层命中盒 = 旋转后的视觉 AABB（90° 步进下与可见图形完全一致），
        // 避免墙旋转/拉伸后视觉是横条、命中盒却还是竖条，空白处也能点中
        el.style.left = (s.posX + (loc.w - iw) / 2) + 'px';
        el.style.top = (s.posY + (loc.h - ih) / 2) + 'px';
        el.style.width = iw + 'px';
        el.style.height = ih + 'px';

        // 手柄放在 spin 内，随图片一起旋转；墙壁只有沿墙拉伸手柄，工位为等比缩放手柄
        let handles = '';
        if (this.selectedId === s.id && !this.frozen) {
          if (s.kind === 'wall') {
            handles += '<div class="ws-h ws-h-stretch" data-h="stretch" title="拖动沿墙方向拉长/缩短（粗细不变）"></div>';
          } else {
            handles += '<div class="ws-h ws-h-scale" data-h="scale" title="拖动等比放大缩小"></div>';
          }
        }

        // spin 用未旋转的局部尺寸 loc，绝对定位于视觉盒中心，再绕中心旋转（与命中盒共享同一中心基准）
        const rotDeg = Math.round(s.rotation) || 0;
        let html = '<div class="ws-item-spin" style="width:' + loc.w + 'px;height:' + loc.h +
          'px;transform:translate(-50%,-50%) rotate(' + rotDeg + 'deg)">' +
          '<img class="ws-item-img" src="' + meta.src + '" draggable="false" alt="">' +
          handles +
          '</div>';

        if (s.kind === 'station') {
          const stm = this.STATUS_META[s.status] || this.STATUS_META.idle;
          const tip = App.esc(s.name) + '（' + stm.label + '）' + (s.note ? '\n' + s.note : '') + '\n左键选中 · 右键设置';
          el.title = tip;
          html += '<div class="ws-item-labels">' +
            '<div class="ws-badge"><i style="background:' + stm.color + '"></i>' +
              '<span class="ws-badge-name">' + App.esc(s.name) + '</span>' +
              '<em style="color:' + stm.color + '">' + stm.label + '</em>' +
            '</div>' +
            (s.note ? '<div class="ws-note">' + App.esc(s.note) + '</div>' : '') +
          '</div>';
        } else {
          el.title = '墙壁隔断 · 左键选中后可旋转 / 缩放 / 拉伸 / 删除';
        }

        if (this.selectedId === s.id) {
          html += this.toolsHTML(s);
        }
        el.innerHTML = html;
        canvas.appendChild(el);
        this.positionLabels(el, s, loc, meta);
        this.positionTools(el, s, loc);
        this.attachItem(el, s, meta);
      });
    },

    // 状态牌定位（外层 .ws-item 已是旋转后的视觉 AABB，labels 不在 spin 内，文字永远水平）：
    // - 样式三（长方形笔记本桌）：视觉上边向内 BADGE_INSET、横向居中
    // - 样式一/二（方形桌）：固定在视觉矩形正下方外侧居中
    positionLabels(el, s, loc, meta) {
      const box = el.querySelector('.ws-item-labels');
      if (!box) return;
      const swap = (Math.round(s.rotation) % 180) !== 0;
      const iw = swap ? loc.h : loc.w;
      const ih = swap ? loc.w : loc.h;
      box.style.left = iw / 2 + 'px';
      box.style.top = (meta.innerBadge ? BADGE_INSET : ih) + 'px';
      box.style.transform = 'translateX(-50%)';
    },

    // 工具条贴在「视觉矩形上边中点」外 10px（工具条在不旋转的外层，锚点与角度无关）
    positionTools(el, s, loc) {
      const tools = el.querySelector('.ws-tools');
      if (!tools) return;
      const swap = (Math.round(s.rotation) % 180) !== 0;
      const iw = swap ? loc.h : loc.w;
      tools.style.left = iw / 2 + 'px';
      tools.style.top = '-10px';
      tools.style.transform = 'translate(-50%, -100%)';
    },

    toolsHTML(s) {
      const dis = this.frozen ? ' ws-tb-off' : '';
      const lockTip = this.frozen ? '（已冻结，先解冻）' : '';
      let btns =
        '<button class="ws-tb' + dis + '" data-act="rotl" title="向左旋转90°' + lockTip + '">⟲</button>' +
        '<button class="ws-tb' + dis + '" data-act="rotr" title="向右旋转90°' + lockTip + '">⟳</button>';
      if (s.kind !== 'wall') {
        // 工位：缩小 / 倍数输入 / 放大；墙壁只有旋转，粗细恒定，沿墙拉伸拖底部黄条
        btns += '<button class="ws-tb' + dis + '" data-act="zout" title="缩小' + lockTip + '">－</button>' +
          '<input class="ws-tb-in js-scale-in" type="text" inputmode="decimal" value="' + ((s.scale || 1)).toFixed(1) + '"' +
          ' title="缩放倍数（0.4 ~ 3），输入数字后回车" autocomplete="off"' + (this.frozen ? ' disabled' : '') + '>' +
          '<button class="ws-tb' + dis + '" data-act="zin" title="放大' + lockTip + '">＋</button>';
      }
      if (s.kind === 'station') {
        btns += '<button class="ws-tb" data-act="edit" title="编辑名称 / 状态 / 备注">✎</button>';
      }
      btns += '<button class="ws-tb ws-tb-danger" data-act="del" title="删除">🗑</button>';
      return '<div class="ws-tools">' + btns + '</div>';
    },

    attachItem(el, s, meta) {
      // 工具条按钮：不触发拖拽/平移/取消选中
      el.querySelectorAll('.ws-tb').forEach(btn => {
        btn.addEventListener('mousedown', (ev) => { ev.stopPropagation(); ev.preventDefault(); });
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const act = btn.dataset.act;
          if (this.frozen && (act === 'rotl' || act === 'rotr' || act === 'zout' || act === 'zin')) {
            App.toast('已冻结位置，请先点击右上角「🔒 位置已冻结」解冻', 'info');
            return;
          }
          if (act === 'rotl' || act === 'rotr') {
            this.rotateItem(s, act === 'rotr' ? 90 : -90);
          } else if (act === 'zout' || act === 'zin') {
            this.zoomItem(s, act === 'zin' ? 0.1 : -0.1);
          } else if (act === 'edit') {
            this.openEditModal(s.id);
          } else if (act === 'del') {
            this.confirmDelete(s.id);
          }
        });
      });

      // 缩放倍数输入框：回车或失焦按数字缩放，Esc 还原
      const scaleInp = el.querySelector('.js-scale-in');
      if (scaleInp) {
        const resetInp = () => { scaleInp.value = (s.scale || 1).toFixed(1); };
        scaleInp.addEventListener('mousedown', (ev) => ev.stopPropagation());
        scaleInp.addEventListener('click', (ev) => ev.stopPropagation());
        scaleInp.addEventListener('wheel', (ev) => ev.stopPropagation(), { passive: true });
        scaleInp.addEventListener('keydown', (ev) => {
          ev.stopPropagation();
          if (ev.key === 'Enter') { ev.preventDefault(); scaleInp.blur(); }
          if (ev.key === 'Escape') { ev.preventDefault(); resetInp(); scaleInp.blur(); }
        });
        scaleInp.addEventListener('focus', () => scaleInp.select());
        scaleInp.addEventListener('change', () => {
          const v = parseFloat(scaleInp.value);
          if (!isFinite(v)) {
            App.toast('请输入数字倍数，例如 1.5（范围 0.4 ~ 3）', 'info');
            resetInp();
            return;
          }
          this.setItemScale(s, v);
        });
      }

      // 缩放 / 拉伸手柄
      el.querySelectorAll('.ws-h').forEach(h => {
        h.addEventListener('mousedown', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (this.frozen) return;
          this.startHandleDrag(s, meta, h.dataset.h, ev, el);
        });
      });

      el.addEventListener('mousedown', (ev) => {
        if (ev.button !== 0) return;
        if (ev.target.closest('.ws-tools') || ev.target.closest('.ws-h')) return;
        ev.preventDefault();
        ev.stopPropagation();

        // 冻结状态：不能拖，点一下只做选中
        if (this.frozen) {
          const up = () => { document.removeEventListener('mouseup', up); this.selectItem(s.id); };
          document.addEventListener('mouseup', up);
          return;
        }

        const startX = ev.clientX, startY = ev.clientY;
        const originX = s.posX, originY = s.posY;
        let moved = false;

        const move = (e2) => {
          const dx = (e2.clientX - startX) / this.view.scale;
          const dy = (e2.clientY - startY) / this.view.scale;
          if (!moved && Math.hypot(e2.clientX - startX, e2.clientY - startY) > 5) {
            moved = true;
            this._dragging = true;
            el.classList.add('ws-dragging');
          }
          if (!moved) return;
          const p = this.snapPosition(s, meta, originX + dx, originY + dy);
          s.posX = p.x; s.posY = p.y;
          const vl = this.visualSize(s, meta);
          el.style.left = (p.x + (vl.loc.w - vl.iw) / 2) + 'px';
          el.style.top = (p.y + (vl.loc.h - vl.ih) / 2) + 'px';
        };
        const up = () => {
          document.removeEventListener('mousemove', move);
          document.removeEventListener('mouseup', up);
          el.classList.remove('ws-dragging');
          this._dragging = false;
          this.hideGuides();
          if (moved) {
            this.savePosition(s.id, Math.round(s.posX), Math.round(s.posY));
          } else {
            this.selectItem(s.id);
          }
        };
        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', up);
      });

      // 右键：仅工位有菜单；墙壁无右键功能
      el.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (s.kind === 'station') this.openContextMenu(s, ev.clientX, ev.clientY);
      });

      // 双击工位直接编辑
      if (s.kind === 'station') {
        el.addEventListener('dblclick', () => this.openEditModal(s.id));
      }
    },

    async rotateItem(s, delta) {
      const old = Math.round(s.rotation) || 0;
      const r2 = (old + delta + 360) % 360;
      const el = document.querySelector('.ws-item[data-id="' + s.id + '"]');
      s.rotation = r2;
      // 本地立即呈现（唯一旋转写入点）
      const spin = el && el.querySelector('.ws-item-spin');
      if (spin) spin.style.transform = 'translate(-50%,-50%) rotate(' + r2 + 'deg)';
      try {
        await window.apiClient.request('PUT', '/workstations/' + s.id, { rotation: r2 });
        // 旋转可能改变占位与标签位置/手柄方向，重渲染
        this.renderItems();
      } catch (e) {
        s.rotation = old;
        App.toast('旋转保存失败：' + (e.message || ''), 'error');
        this.renderItems();
      }
    },

    // 工具条等比缩放（以元素中心为锚；墙壁不支持整体放大）
    zoomItem(s, delta) {
      if (s.kind === 'wall') return;
      const oldScale = s.scale || 1;
      const newScale = this.clampItemScale(oldScale + delta);
      if (newScale === oldScale) {
        App.toast(newScale >= ITEM_MAX_SCALE ? '已放到最大（3 倍）' : '已缩到最小（0.4 倍）', 'info');
        return;
      }
      this.setItemScale(s, newScale);
    },

    // 直接设置工位缩放倍数（输入数字或按钮步进共用，中心锚，按视觉占位限制不出画布）
    setItemScale(s, target) {
      if (s.kind === 'wall') return;
      const meta = this.iconMeta(s.icon);
      // 一位小数粒度，与 －/＋ 步进一致，范围 0.4 ~ 3
      const goal = Math.round(Math.min(ITEM_MAX_SCALE, Math.max(ITEM_MIN_SCALE, target)) * 10) / 10;
      const old = s.scale || 1;
      const pos0X = s.posX, pos0Y = s.posY;
      const w0 = meta.w * old, h0 = meta.h * old;
      s.scale = goal;
      const w1 = meta.w * goal, h1 = meta.h * goal;
      const p = this.clampItemPos(s, meta, pos0X - (w1 - w0) / 2, pos0Y - (h1 - h0) / 2);
      s.posX = Math.round(p.x);
      s.posY = Math.round(p.y);
      this.renderItems();
      this.saveTransform(s, meta);
    },

    // 手柄拖拽：工位等比缩放 / 墙壁沿长度拉伸（中心为锚，墙壁粗细恒定）
    startHandleDrag(s, meta, type, ev, el) {
      const rot = (Math.round(s.rotation) || 0) * Math.PI / 180;
      const cos = Math.cos(rot), sin = Math.sin(rot);
      const startScale = s.scale || 1;
      const startStretch = s.kind === 'wall' ? (s.stretchY || 1) : 1;
      const size0 = this.localSize(s, meta);
      const rw0 = size0.w, rh0 = size0.h;
      const pos0X = s.posX, pos0Y = s.posY;
      const D0 = Math.hypot(rw0, rh0);
      let moved = false;
      this._dragging = true;
      document.body.style.cursor = type === 'stretch' ? 'ns-resize' : 'nwse-resize';

      const screenToLocal = (clientX, clientY) => {
        // 屏幕位移 → 画布像素 → 元素局部坐标（反向旋转）
        const dx = (clientX - ev.clientX) / this.view.scale;
        const dy = (clientY - ev.clientY) / this.view.scale;
        return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
      };

      const move = (e2) => {
        if (!moved && Math.hypot(e2.clientX - ev.clientX, e2.clientY - ev.clientY) > 3) {
          moved = true;
          el.classList.add('ws-dragging');
        }
        if (!moved) return;
        const loc = screenToLocal(e2.clientX, e2.clientY);

        if (type === 'stretch') {
          // 墙壁：手柄在底边中点，向下拉长、向上缩短，宽度（粗细）始终不变
          const minH = meta.h * WALL_MIN_STRETCH, maxH = meta.h * WALL_MAX_STRETCH;
          const newH = Math.max(minH, Math.min(maxH, rh0 + 2 * loc.y));
          s.stretchY = this.clampWallStretch(newH / meta.h);
        } else {
          // 工位：右下角手柄，位移投影到局部 (1,1) 方向，中心锚等比缩放
          const proj = (loc.x + loc.y) / Math.SQRT2;
          const ratio = Math.max(0.01, (D0 + 2 * proj) / D0);
          s.scale = this.clampItemScale(startScale * ratio);
        }

        const sz = this.localSize(s, meta);
        // 中心锚：同步左上坐标，按旋转后的视觉边界限制不出画布
        const pc = this.clampItemPos(s, meta, pos0X - (sz.w - rw0) / 2, pos0Y - (sz.h - rh0) / 2);
        s.posX = Math.round(pc.x);
        s.posY = Math.round(pc.y);

        // 不重渲染（避免拖拽中手柄 DOM 重建），直接更新：
        // 外层命中盒取旋转后视觉 AABB；spin 保持局部尺寸并居中
        const hSwap = (Math.round(s.rotation) % 180) !== 0;
        const vw = hSwap ? sz.h : sz.w, vh = hSwap ? sz.w : sz.h;
        el.style.width = vw + 'px';
        el.style.height = vh + 'px';
        el.style.left = (s.posX + (sz.w - vw) / 2) + 'px';
        el.style.top = (s.posY + (sz.h - vh) / 2) + 'px';
        const spinEl = el.querySelector('.ws-item-spin');
        if (spinEl) { spinEl.style.width = sz.w + 'px'; spinEl.style.height = sz.h + 'px'; }
        this.positionLabels(el, s, sz, meta);
        this.positionTools(el, s, sz);
      };

      const up = () => {
        document.removeEventListener('mousemove', move);
        document.removeEventListener('mouseup', up);
        document.body.style.cursor = '';
        el.classList.remove('ws-dragging');
        this._dragging = false;
        if (moved) {
          this.saveTransform(s, meta);
        }
        this.renderItems();
      };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    },

    // 保存缩放/拉伸/位置（合并为一次请求）；墙壁粗细恒定，scale 永远为 1
    async saveTransform(s, meta) {
      const payload = { posX: s.posX, posY: s.posY };
      if (s.kind === 'wall') {
        payload.scale = 1;
        payload.stretchY = s.stretchY;
      } else {
        payload.scale = s.scale;
      }
      try {
        await window.apiClient.request('PUT', '/workstations/' + s.id, payload);
      } catch (e) {
        App.toast('尺寸保存失败：' + (e.message || ''), 'error');
        this.loadList();
      }
    },

    async savePosition(id, x, y) {
      try {
        await window.apiClient.request('PUT', '/workstations/' + id, { posX: x, posY: y });
        const s = this.list.find(x => x.id === id);
        if (s) { s.posX = x; s.posY = y; }
      } catch (e) {
        App.toast('位置保存失败：' + (e.message || ''), 'error');
      }
    },

    /* ============ 右键菜单（仅工位） ============ */
    openContextMenu(station, sx, sy) {
      this.closeContextMenu();
      const menu = document.createElement('div');
      menu.className = 'ws-menu';
      menu.id = 'wsContextMenu';
      menu.innerHTML =
        '<div class="ws-menu-item" data-act="edit">✎ 编辑信息（名称 / 状态 / 备注）</div>' +
        '<div class="ws-menu-item ws-menu-danger" data-act="delete">🗑 删除工位</div>';
      document.body.appendChild(menu);
      const mw = menu.offsetWidth, mh = menu.offsetHeight;
      menu.style.left = Math.min(sx, window.innerWidth - mw - 8) + 'px';
      menu.style.top = Math.min(sy, window.innerHeight - mh - 8) + 'px';

      const close = () => this.closeContextMenu();
      setTimeout(() => {
        document.addEventListener('mousedown', (e) => {
          if (!menu.contains(e.target)) close();
        }, { once: true });
      }, 0);
      menu.querySelector('[data-act="edit"]').onclick = () => { close(); this.openEditModal(station.id); };
      menu.querySelector('[data-act="delete"]').onclick = () => { close(); this.confirmDelete(station.id); };
    },

    closeContextMenu() {
      const m = document.getElementById('wsContextMenu');
      if (m) m.remove();
    },

    async confirmDelete(id) {
      const me = window.apiClient.getCurrentUser();
      const s = this.list.find(x => x.id === id);
      if (!s) return;
      if (!(me && (me.role === 'admin' || s.creatorId === me.id))) {
        App.toast('只有管理员或创建者可以删除', 'error');
        return;
      }
      const label = s.kind === 'wall' ? '这面墙壁' : '「' + s.name + '」';
      if (!confirm('确定删除' + label + '？此操作不可恢复。')) return;
      try {
        await window.apiClient.request('DELETE', '/workstations/' + id);
        if (this.selectedId === id) this.selectedId = null;
        App.toast('已删除', 'ok');
        this.loadList();
      } catch (e) {
        App.toast('删除失败：' + (e.message || ''), 'error');
      }
    },

    /* ============ 清空全部工位和墙壁（仅管理员，二次确认） ============ */
    async confirmClearAll() {
      const me = window.apiClient.getCurrentUser();
      if (!(me && me.role === 'admin')) {
        App.toast('只有管理员可以清空全部工位和墙壁', 'error');
        return;
      }
      const desks = this.list.filter(x => x.kind !== 'wall').length;
      const walls = this.list.filter(x => x.kind === 'wall').length;
      if (!this.list.length) {
        App.toast('画布上已经没有工位和墙壁了', 'info');
        return;
      }
      if (!confirm('确定清空当前全部布局吗？\n\n将删除 ' + desks + ' 个工位、' + walls +
        ' 面墙壁。\n此操作不可恢复，其他成员的画布会同步清空。')) return;
      if (!confirm('请再次确认：真的要删除全部 ' + this.list.length + ' 个工位和墙壁吗？')) return;
      try {
        const r = await window.apiClient.request('DELETE', '/workstations/clear/all');
        this.selectedId = null;
        App.toast('已清空全部工位和墙壁（' + ((r && r.deleted) != null ? r.deleted : this.list.length) + ' 项）', 'ok');
        this.loadList();
      } catch (e) {
        App.toast('清空失败：' + (e.message || ''), 'error');
      }
    },

    /* ============ 画布大小设置 ============ */
    openCanvasModal() {
      this.closeModal();
      const cur = this.canvas;
      const presetHtml = CANVAS_PRESETS.map(([w, h]) => {
        const active = (w === cur.w && h === cur.h) ? ' ws-cp-active' : '';
        return '<div class="ws-canvas-preset' + active + '" data-w="' + w + '" data-h="' + h + '">' +
          '<b>' + w + ' × ' + h + '</b><span>' + (w === DEFAULT_CANVAS.w && h === DEFAULT_CANVAS.h ? '默认尺寸' : '加大画布') +
          '</span></div>';
      }).join('');

      const mask = document.createElement('div');
      mask.className = 'ws-modal-mask';
      mask.id = 'wsModal';
      mask.innerHTML =
        '<div class="ws-modal">' +
          '<div class="ws-modal-title">画布大小</div>' +
          '<div class="ws-canvas-presets">' + presetHtml + '</div>' +
          '<label class="ws-field-label">自定义尺寸（' + CANVAS_MIN + ' ~ ' + CANVAS_MAX + ' 像素，留空则不修改）</label>' +
          '<div class="ws-canvas-custom">' +
            '<input class="ws-input js-cw" type="number" min="' + CANVAS_MIN + '" max="' + CANVAS_MAX + '" step="100" placeholder="宽 ' + cur.w + '">' +
            '<span class="ws-canvas-x">×</span>' +
            '<input class="ws-input js-ch" type="number" min="' + CANVAS_MIN + '" max="' + CANVAS_MAX + '" step="100" placeholder="高 ' + cur.h + '">' +
          '</div>' +
          '<p class="ws-tip">当前画布 <b id="wsCurSize">' + cur.w + ' × ' + cur.h + '</b>；放大后可摆更多工位，尺寸对所有成员实时生效。已有内容不会丢失。</p>' +
          '<div class="ws-modal-actions">' +
            '<span style="flex:1"></span>' +
            '<button class="ws-btn" id="wsCancel">取消</button>' +
            '<button class="ws-btn ws-btn-primary" id="wsCanvasSave">应用</button>' +
          '</div>' +
        '</div>';
      document.body.appendChild(mask);

      const close = () => this.closeModal();
      mask.addEventListener('mousedown', (e) => { if (e.target === mask) close(); });
      mask.querySelector('#wsCancel').onclick = close;

      let picked = null;
      mask.querySelectorAll('.ws-canvas-preset').forEach(tile => {
        tile.onclick = () => {
          mask.querySelectorAll('.ws-canvas-preset').forEach(t => t.classList.remove('ws-cp-active'));
          tile.classList.add('ws-cp-active');
          picked = { w: parseInt(tile.dataset.w, 10), h: parseInt(tile.dataset.h, 10) };
        };
      });

      mask.querySelector('#wsCanvasSave').onclick = async () => {
        const wv = parseInt(mask.querySelector('.js-cw').value, 10);
        const hv = parseInt(mask.querySelector('.js-ch').value, 10);
        let w = picked ? picked.w : (isFinite(wv) ? wv : cur.w);
        let h = picked ? picked.h : (isFinite(hv) ? hv : cur.h);
        // 只填了一边时，另一边沿用当前值
        if (!picked) {
          if (!isFinite(wv) && isFinite(hv)) w = cur.w;
          if (isFinite(wv) && !isFinite(hv)) h = cur.h;
        }
        if (w < CANVAS_MIN || w > CANVAS_MAX || h < CANVAS_MIN || h > CANVAS_MAX) {
          App.toast('宽高需在 ' + CANVAS_MIN + ' ~ ' + CANVAS_MAX + ' 之间', 'error');
          return;
        }
        if (w === cur.w && h === cur.h) { close(); return; }
        const btn = mask.querySelector('#wsCanvasSave');
        btn.disabled = true;
        try {
          const r = await window.apiClient.request('PUT', '/workstations/canvas', { width: w, height: h });
          if (r && r.canvas) this.canvas = { w: r.canvas.w, h: r.canvas.h };
          this.applyCanvasSize();
          this.fitView();
          App.toast('画布已调整为 ' + this.canvas.w + ' × ' + this.canvas.h, 'ok');
          close();
        } catch (e) {
          btn.disabled = false;
          App.toast('画布尺寸保存失败：' + (e.message || ''), 'error');
        }
      };
    },

    /* ============ 添加：图片选择（工位 / 墙壁） ============ */
    openIconPicker() {
      this.closeModal();
      const stationTiles = ICONS.filter(i => i.kind === 'station').map(i =>
        '<div class="ws-pick" data-icon="' + i.key + '">' +
          '<img src="' + i.src + '" draggable="false" alt=""><span>' + i.label + '</span>' +
        '</div>').join('');
      const wallTiles = ICONS.filter(i => i.kind === 'wall').map(i =>
        '<div class="ws-pick ws-pick-narrow" data-icon="' + i.key + '">' +
          '<img src="' + i.src + '" draggable="false" alt=""><span>' + i.label + '</span>' +
        '</div>').join('');

      const mask = document.createElement('div');
      mask.className = 'ws-modal-mask';
      mask.id = 'wsModal';
      mask.innerHTML =
        '<div class="ws-modal ws-modal-wide">' +
          '<div class="ws-modal-title">选择图片</div>' +
          '<div class="ws-picker-title">工位（可填写名称 / 状态 / 备注）</div>' +
          '<div class="ws-picker">' + stationTiles + '</div>' +
          '<div class="ws-picker-title">墙壁隔断（无信息牌、无右键，选中后可旋转 / 沿墙拉长缩短，粗细不变 / 删除）</div>' +
          '<div class="ws-picker">' + wallTiles + '</div>' +
          '<div class="ws-modal-actions"><span style="flex:1"></span>' +
            '<button class="ws-btn" id="wsCancel">取消</button></div>' +
          '<p class="ws-tip">图片放到当前视野中央；拖动时靠近其他图片 / 墙壁 / 画布边缘会<b>自动吸附对齐</b>（显示黄色辅助线）。<b>左键点中</b>后：工位可用工具条旋转、点 －/＋ 或直接输入倍数（0.4~3）缩放，也可拖右下角黄点；墙壁用 ⟲⟳ 旋转，拖底部黄条沿墙拉长/缩短（粗细不变）</p>' +
        '</div>';
      document.body.appendChild(mask);
      const close = () => this.closeModal();
      mask.addEventListener('mousedown', (e) => { if (e.target === mask) close(); });
      mask.querySelector('#wsCancel').onclick = close;

      mask.querySelectorAll('.ws-pick').forEach(tile => {
        tile.onclick = async () => {
          const icon = tile.dataset.icon;
          const meta = this.iconMeta(icon);
          const board = document.getElementById('wsBoard');
          const c = this.screenToCanvas(
            board.getBoundingClientRect().left + board.clientWidth / 2,
            board.getBoundingClientRect().top + board.clientHeight / 2
          );
          const draft = { kind: meta.kind, rotation: 0, scale: 1, stretchY: 1 };
          const pp = this.clampItemPos(draft, meta, c.x - meta.w / 2, c.y - meta.h / 2);
          const posX = Math.round(pp.x);
          const posY = Math.round(pp.y);
          tile.classList.add('ws-pick-busy');
          try {
            await window.apiClient.request('POST', '/workstations', { icon, kind: meta.kind, posX, posY });
            App.toast(meta.kind === 'wall' ? '墙壁已放置，左键点中可旋转' : '工位已放置，右键图片填写信息', 'ok');
            close();
            this.loadList();
          } catch (e) {
            tile.classList.remove('ws-pick-busy');
            App.toast('添加失败：' + (e.message || ''), 'error');
          }
        };
      });
    },

    /* ============ 工位编辑弹窗 ============ */
    openEditModal(id) {
      const editing = this.list.find(s => s.id === id && s.kind === 'station');
      if (!editing) return;
      this.closeModal();

      const mask = document.createElement('div');
      mask.className = 'ws-modal-mask';
      mask.id = 'wsModal';
      const statusOpts = Object.keys(this.STATUS_META).map(k =>
        '<option value="' + k + '"' + (editing.status === k ? ' selected' : '') + '>' +
        this.STATUS_META[k].label + '</option>').join('');

      mask.innerHTML =
        '<div class="ws-modal">' +
          '<div class="ws-modal-title">工位设置</div>' +
          '<label class="ws-field-label">名称（工位 / 人员）</label>' +
          '<input class="ws-input" id="wsName" maxlength="40" placeholder="如：剪辑工位 · 张三" value="' + App.esc(editing.name) + '">' +
          '<label class="ws-field-label">工作状态</label>' +
          '<select class="ws-input" id="wsStatus">' + statusOpts + '</select>' +
          '<label class="ws-field-label">备注信息（显示在状态牌下方）</label>' +
          '<textarea class="ws-input" id="wsNote" maxlength="500" rows="3" placeholder="当前任务、联系方式等（选填）">' + App.esc(editing.note) + '</textarea>' +
          '<div class="ws-modal-actions">' +
            '<span></span><span style="flex:1"></span>' +
            '<button class="ws-btn" id="wsCancel">取消</button>' +
            '<button class="ws-btn ws-btn-primary" id="wsSave">保存</button>' +
          '</div>' +
        '</div>';
      document.body.appendChild(mask);

      const close = () => this.closeModal();
      mask.addEventListener('mousedown', (e) => { if (e.target === mask) close(); });
      mask.querySelector('#wsCancel').onclick = close;
      const nameInput = mask.querySelector('#wsName');
      setTimeout(() => nameInput.focus(), 50);

      mask.querySelector('#wsSave').onclick = async () => {
        const name = nameInput.value.trim();
        if (!name) { App.toast('请填写名称', 'error'); return; }
        try {
          await window.apiClient.request('PUT', '/workstations/' + editing.id, {
            name,
            status: mask.querySelector('#wsStatus').value,
            note: mask.querySelector('#wsNote').value.trim()
          });
          App.toast('工位已更新', 'ok');
          close();
          this.loadList();
        } catch (e) {
          App.toast('保存失败：' + (e.message || ''), 'error');
        }
      };
    },

    closeModal() {
      const m = document.getElementById('wsModal');
      if (m) m.remove();
      this.closeContextMenu();
    },

    /* ============ WS 实时同步 ============ */
    bindWs() {
      if (this._bound || !window.apiClient) return;
      this._bound = true;
      window.apiClient.on('workstation:changed', () => this.fetchInBackground());
    },

    /* ============ 自包含样式（仅注入一次） ============ */
    injectStyle() {
      if (document.getElementById('wsStyle')) return;
      const css = `
.ws-wrap { padding: 4px 2px 24px; }
.ws-head { display:flex; align-items:flex-end; justify-content:space-between; gap:16px; margin-bottom:16px; flex-wrap:wrap; }
.ws-head h1 { font-size:34px; margin:0; letter-spacing:2px; color:var(--text,#e8e6e0); }
.ws-sub { margin:6px 0 0; font-size:13px; opacity:.62; }
.ws-head-actions { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
.ws-legend { display:flex; gap:14px; font-size:12px; opacity:.85; }
.ws-legend span { display:inline-flex; align-items:center; gap:5px; white-space:nowrap; }
.ws-legend i { width:10px; height:10px; border-radius:2px; display:inline-block; }
.ws-btn { padding:8px 16px; border:1px solid #4a4f55; background:#2a2e33; color:#e8e6e0; font-size:13px; cursor:pointer; border-radius:4px; font-family:inherit; }
.ws-btn:hover { border-color:#fff44f; }
.ws-btn-primary { background:#fff44f; color:#14161a; border-color:#fff44f; font-weight:700; box-shadow:3px 3px 0 rgba(0,0,0,.4); }
.ws-btn-on { background:#3a3520; color:#fff44f; border-color:#fff44f; font-weight:700; }
.ws-btn-danger { background:transparent; color:#ff6b66; border-color:#ff6b66; font-weight:700; }
.ws-btn-danger:hover { background:#ff6b66; color:#1a1d21; border-color:#ff6b66; }
.ws-offline { margin-top:40px; padding:48px 24px; text-align:center; background:#1a1d21; border:1px dashed #4a4f55; border-radius:8px; color:#9aa4ad; font-size:15px; }

.ws-board {
  position:relative; width:100%; height:calc(100vh - 250px); min-height:480px;
  background:#cfcabf; border:1px solid #33383d; border-radius:8px; overflow:hidden;
}
.ws-board.ws-panning { cursor:grabbing; }
.ws-canvas {
  position:absolute; left:0; top:0; width:2400px; height:1600px;
  background:#efece4;
  background-image:
    linear-gradient(rgba(120,110,90,.10) 1px, transparent 1px),
    linear-gradient(90deg, rgba(120,110,90,.10) 1px, transparent 1px);
  background-size:40px 40px;
  border:2px solid #b9b3a4;
  box-shadow:0 0 0 9999px rgba(0,0,0,.35);
  transform-origin:0 0;
}
.ws-empty { position:absolute; left:0; top:740px; width:100%; text-align:center; color:#8a857a; font-size:20px; pointer-events:none; }

/* 图片元素（工位/墙壁） */
.ws-item { position:absolute; cursor:grab; user-select:none; }
.ws-board.ws-frozen .ws-item { cursor:default; }
.ws-item.ws-dragging { z-index:70; }
.ws-item.ws-selected { z-index:60; }
.ws-item-spin { position:absolute; left:50%; top:50%; transform-origin:center center; }
.ws-item-img {
  width:100%; height:100%; object-fit:fill;
  pointer-events:none; -webkit-user-drag:none;
  filter:drop-shadow(0 4px 5px rgba(0,0,0,.28));
}
.ws-item:hover .ws-item-img { filter:drop-shadow(0 0 6px rgba(255,180,0,.55)) drop-shadow(0 4px 5px rgba(0,0,0,.28)); }
.ws-item.ws-selected .ws-item-spin { outline:2px dashed rgba(255,244,79,.9); outline-offset:3px; }
.ws-item.ws-dragging .ws-item-img { filter:drop-shadow(0 10px 10px rgba(0,0,0,.4)); }
.ws-st-off .ws-item-img { opacity:.62; }
.ws-st-resigned .ws-item-img { opacity:.5; filter:grayscale(.7); }

/* 缩放 / 拉伸手柄（在 spin 内，随图片旋转；手柄本体在元素外溢出几像素，父级不能 overflow:hidden） */
.ws-h { position:absolute; z-index:6; box-sizing:border-box; cursor:nwse-resize; }
.ws-h:hover { filter:brightness(1.1); }
.ws-h-scale {
  right:-9px; bottom:-9px; width:14px; height:14px; border-radius:50%;
  background:#fff44f; border:2px solid #1a1d21; box-shadow:0 1px 4px rgba(0,0,0,.5); cursor:nwse-resize;
}
.ws-h-stretch {
  left:50%; bottom:-13px; width:24px; height:11px; border-radius:3px;
  background:#fff44f; border:2px solid #1a1d21; box-shadow:0 1px 4px rgba(0,0,0,.5);
  transform:translateX(-50%); cursor:ns-resize;
}
.ws-h-stretch::after {
  content:''; position:absolute; left:50%; top:1px; bottom:1px;
  border-left:1px solid #1a1d21; transform:translateX(-50%);
}

/* 状态牌 + 备注（不随图片旋转，定位/反向旋转由 JS 设置）；z-index 高于普通/选中/拖拽元素，避免被相邻图片压住 */
.ws-item-labels {
  position:absolute; z-index:80; transform-origin:0 0;
  display:flex; flex-direction:column; align-items:center; gap:4px; pointer-events:none;
}
.ws-badge {
  display:inline-flex; align-items:center; gap:6px;
  background:rgba(26,29,33,.9); color:#f2f0ea; border-radius:12px;
  padding:2px 11px; font-size:13px; line-height:1.6; white-space:nowrap;
  box-shadow:0 2px 6px rgba(0,0,0,.3);
}
.ws-badge i { width:9px; height:9px; border-radius:50%; flex:0 0 auto; }
.ws-badge-name { font-weight:700; max-width:150px; overflow:hidden; text-overflow:ellipsis; }
.ws-badge em { font-style:normal; font-size:12px; font-weight:700; }
.ws-note {
  max-width:210px; min-width:34px; box-sizing:border-box;
  background:rgba(26,29,33,.82); color:#dcd8cc;
  border:1px solid rgba(255,244,79,.45); border-radius:8px;
  padding:3px 9px; font-size:11px; line-height:1.5; text-align:center; word-break:break-word;
  display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden;
}

/* 拖拽吸附辅助线（贯穿画布的黄色虚线） */
.ws-guides { position:absolute; inset:0; z-index:85; pointer-events:none; }
.ws-g-v {
  position:absolute; top:0; bottom:0; width:0;
  border-left:1px dashed #fff44f; filter:drop-shadow(0 0 2px rgba(0,0,0,.75));
}
.ws-g-h {
  position:absolute; left:0; right:0; height:0;
  border-top:1px dashed #fff44f; filter:drop-shadow(0 0 2px rgba(0,0,0,.75));
}

/* 左键选中后的浮动工具条 */
.ws-tools {
  position:absolute; left:50%; top:-38px; transform:translateX(-50%);
  display:flex; gap:2px; z-index:5;
  background:#1f2328; border:1px solid #fff44f; border-radius:6px; padding:2px;
  box-shadow:3px 3px 0 rgba(0,0,0,.4); white-space:nowrap;
}
.ws-tb {
  width:30px; height:26px; padding:0; border:none; border-radius:4px;
  background:transparent; color:#f2f0ea; font-size:14px; line-height:1; cursor:pointer; font-family:inherit;
}
.ws-tb:hover { background:#3a3f45; }
.ws-tb-danger { color:#ff7875; }
.ws-tb-danger:hover { background:#3a2022; }
.ws-tb.ws-tb-off { opacity:.4; }
.ws-tb-in {
  width:42px; height:26px; padding:0 2px 0 5px; box-sizing:border-box;
  background:#101215; color:#fff44f; border:1px solid #5a5f33; border-radius:4px;
  font-size:12px; font-family:inherit; text-align:center; outline:none;
}
.ws-tb-in:focus { border-color:#fff44f; }
.ws-tb-in:disabled { opacity:.4; }

/* 缩放工具条 */
.ws-zoombar {
  position:absolute; right:14px; bottom:14px; display:flex; align-items:center; gap:2px;
  background:rgba(26,29,33,.9); border:1px solid #4a4f55; border-radius:6px; padding:3px; z-index:20;
}
.ws-zb { width:34px; height:30px; border:none; background:transparent; color:#e8e6e0; font-size:16px; cursor:pointer; border-radius:4px; font-family:inherit; }
.ws-zb:hover { background:#3a3f45; }
.ws-zb-fit { width:auto; padding:0 10px; font-size:12px; }
.ws-zoomval { font-size:12px; color:#cfcac0; min-width:46px; text-align:center; }
.ws-hint { position:absolute; left:14px; bottom:16px; font-size:12px; color:rgba(40,40,40,.55); pointer-events:none; }

/* 右键菜单 */
.ws-menu {
  position:fixed; z-index:100000; min-width:230px;
  background:#1f2328; border:1px solid #4a4f55; border-radius:6px;
  box-shadow:6px 6px 0 rgba(0,0,0,.4); padding:5px;
}
.ws-menu-item { padding:9px 12px; font-size:13px; color:#e8e6e0; cursor:pointer; border-radius:4px; white-space:nowrap; }
.ws-menu-item:hover { background:#33383d; }
.ws-menu-danger { color:#ff7875; }
.ws-menu-danger:hover { background:#3a2022; }

/* 弹窗 */
.ws-modal-mask { position:fixed; inset:0; z-index:99999; background:rgba(0,0,0,.72); display:flex; align-items:center; justify-content:center; }
.ws-modal { width:420px; max-width:92vw; background:#1a1d21; border:1px solid #3a3f45; border-top:5px solid #fff44f; box-shadow:10px 10px 0 rgba(0,0,0,.5); padding:22px 24px; }
.ws-modal-wide { width:640px; }
.ws-modal-title { font-size:18px; font-weight:800; color:#fff; margin-bottom:16px; }
.ws-field-label { display:block; font-size:12px; color:#9aa4ad; margin:12px 0 6px; }
.ws-input { width:100%; box-sizing:border-box; padding:9px 11px; background:#101215; border:1px solid #3a3f45; color:#e8e6e0; border-radius:4px; font-size:14px; font-family:inherit; }
.ws-input:focus { outline:none; border-color:#fff44f; }
textarea.ws-input { resize:vertical; }
.ws-modal-actions { display:flex; gap:10px; margin-top:20px; align-items:center; }
.ws-tip { margin:12px 0 0; font-size:12px; color:#9aa4ad; line-height:1.6; }
.ws-tip b { color:#fff44f; }

/* 图片选择 */
.ws-picker-title { font-size:12px; color:#9aa4ad; margin:14px 0 8px; }
.ws-picker { display:flex; gap:14px; }
.ws-pick {
  flex:1; border:2px solid #3a3f45; border-radius:8px; background:#101215;
  padding:12px 8px; text-align:center; cursor:pointer; transition:border-color .12s, transform .12s;
}
.ws-pick:hover { border-color:#fff44f; transform:translateY(-2px); }
.ws-pick img { width:100%; height:120px; object-fit:contain; background:#efece4; border-radius:6px; }
.ws-pick-narrow { flex:0 0 160px; }
.ws-pick-narrow img { height:150px; }
.ws-pick span { display:block; margin-top:8px; font-size:13px; color:#e8e6e0; }
.ws-pick-busy { opacity:.55; pointer-events:none; }

/* 画布大小弹窗 */
.ws-canvas-presets { display:grid; grid-template-columns:1fr 1fr; gap:10px; }
.ws-canvas-preset {
  border:2px solid #3a3f45; border-radius:8px; background:#101215;
  padding:12px 10px; text-align:center; cursor:pointer; transition:border-color .12s, transform .12s;
  display:flex; flex-direction:column; gap:4px;
}
.ws-canvas-preset:hover { border-color:#fff44f; transform:translateY(-2px); }
.ws-canvas-preset.ws-cp-active { border-color:#fff44f; background:#2a2610; box-shadow:0 0 0 1px #fff44f inset; }
.ws-canvas-preset b { font-size:17px; color:#f2f0ea; letter-spacing:1px; }
.ws-canvas-preset span { font-size:11px; color:#9aa4ad; }
.ws-canvas-custom { display:flex; align-items:center; gap:8px; margin-top:6px; }
.ws-canvas-custom .ws-input { flex:1; }
.ws-canvas-x { color:#9aa4ad; font-size:16px; }
`;
      const style = document.createElement('style');
      style.id = 'wsStyle';
      style.textContent = css;
      document.head.appendChild(style);
    }
  };

  window.Workstations = Workstations;
})();

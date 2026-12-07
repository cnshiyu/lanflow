/**
 * 项目审批模块
 * 字段：名称 / 制作者 / 任务状态(待审·通过·驳回) / 审批备注 / 文件上传
 * 流程：主管创建项目并从已有账号中指派制作者（可暂不指派）→ 制作者登录后上传附件 → 主管审批
 * 提示：被指派人收到新指派 / 审批结果变更的实时提示，页面顶部有「待上传」待办条
 * 权限：管理员/创建者可改字段、审核与审批；「项目审核」可编辑审批备注；「项目审批」可改任务状态；制作者可上传/删除附件；全员可查看
 * 页面骨架与弹窗均为动态注入，四个主题通用；服务器模式附件落盘，本地模式 dataURL 兜底
 */
(function () {
  'use strict';

  var STATUS = {
    pending:  { label: '待审', color: '#0a0b0d', bg: '#fff44f', border: '#fff44f' },
    approved: { label: '通过', color: '#8eef5b', bg: 'rgba(142,239,91,.12)', border: '#8eef5b' },
    rejected: { label: '驳回', color: '#ff625d', bg: 'rgba(255,98,93,.12)', border: '#ff625d' }
  };

  // 自包含深色样式（不依赖主题亮/暗工作区，保证四主题下文字均清晰）
  var CSS = {
    h1: 'color:#f6f7f3;font-family:var(--display-cjk,var(--sans,sans-serif));font-weight:900;',
    sub: 'color:#9b9fa5;',
    input: 'background:#0f1114;border:1px solid rgba(255,255,255,.22);color:#f6f7f3;padding:7px 10px;font-size:13px;outline:none;box-sizing:border-box;',
    panel: 'background:#1a1d21;border:1px solid rgba(255,255,255,.12);border-top:4px solid #fff44f;box-shadow:8px 8px 0 #050607;padding:20px;',
    th: 'color:#c9ccd2;font-size:12px;font-weight:700;letter-spacing:.06em;text-align:left;padding:10px 10px;border-bottom:1px solid rgba(255,255,255,.14);',
    td: 'color:#e6e8e4;padding:10px 10px;border-bottom:1px solid rgba(255,255,255,.07);font-size:13px;',
    empty: 'color:#9b9fa5;text-align:center;padding:26px 10px;font-size:13px;',
    banner: 'margin:0 0 14px;padding:10px 16px;background:rgba(255,244,79,.1);border:1px solid rgba(255,244,79,.5);border-left:5px solid #fff44f;color:#f6f7f3;font-size:13px;cursor:pointer;display:flex;justify-content:space-between;align-items:center;box-shadow:5px 5px 0 #050607;',
    chip: 'max-width:280px;display:inline-flex;align-items:center;gap:5px;overflow:hidden;text-decoration:none;',
    mono: 'font-family:Consolas,"Courier New",monospace;color:#fff44f;word-break:break-all;'
  };

  var Approval = {
    _list: [],
    _users: [],
    _filter: 'all',
    _group: 'all',
    _kw: '',
    _detail: null,
    _uploading: 0,
    _knownMineIds: null,
    _knownStatus: {},
    _root: null,
    _activeId: null,        // 当前打开详情的项目 id，null = 列表视图

    async render() {
      var root = document.getElementById('page-approval');
      if (!root) return;
      root.innerHTML = this.skeleton();
      if (!window.apiClient) return;
      if (!window.apiClient.isLoggedIn()) {
        var grid = document.getElementById('apvCardGrid');
        if (grid) grid.innerHTML = '<div style="' + CSS.empty + 'grid-column:1/-1;">请先登录</div>';
        return;
      }
      this.loadUsers();
      this.loadConfig();
      await this.loadList();
    },

    skeleton: function () {
      return '' +
      '<style>' +
        '#apvTableBody .apvCell{cursor:pointer;transition:color .12s;}' +
        '#apvTableBody .apvCell:hover{color:#fff44f;text-decoration:underline;}' +
        '.apvGroupBar{display:flex;gap:4px;align-items:center;margin-bottom:14px;}' +
        '.apvGroupBar button{background:transparent;border:1px solid rgba(255,255,255,.18);color:#c9ccd2;padding:6px 14px;font-size:12px;font-weight:700;letter-spacing:.04em;cursor:pointer;transition:all .12s;}' +
        '.apvGroupBar button:hover{border-color:#fff44f;color:#fff44f;}' +
        '.apvGroupBar button.active{background:#fff44f;border-color:#fff44f;color:#0a0b0d;}' +
        '.apvGroupBar .count{margin-left:4px;opacity:.7;font-weight:400;}' +
        '.apvCardGrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:14px;}' +
        '.apvCard{background:#1a1d21;border:1px solid rgba(255,255,255,.12);border-top:3px solid #fff44f;box-shadow:4px 4px 0 #050607;overflow:hidden;cursor:pointer;transition:transform .12s,box-shadow .12s;position:relative;}' +
        '.apvCard:hover{transform:translate(-1px,-1px);box-shadow:6px 6px 0 #050607;}' +
        '.apvCard .cover{width:100%;aspect-ratio:16/10;background:#0f1114;display:flex;align-items:center;justify-content:center;overflow:hidden;}' +
        '.apvCard .cover img{width:100%;height:100%;object-fit:cover;}' +
        '.apvCard .cover .ph{color:#4a4d52;font-size:32px;font-weight:700;letter-spacing:2px;}' +
        '.apvCard .info{padding:10px 12px;}' +
        '.apvCard .code-row{display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;}' +
        '.apvCard .code{font-family:Consolas,"Courier New",monospace;font-size:12px;color:#fff44f;font-weight:700;}' +
        '.apvCard .status-tag{display:inline-block;padding:2px 8px;font-size:10px;font-weight:700;border-radius:2px;letter-spacing:.06em;}' +
        '.apvCard .title{font-size:14px;font-weight:700;color:#f6f7f3;line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}' +
        '.apvCard .desc{margin-top:6px;font-size:11px;color:#7a8088;line-height:1.4;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;}' +
        '.apvCard .meta{margin-top:8px;display:flex;justify-content:space-between;align-items:center;font-size:10px;color:#5a5f66;}' +
        '.apvCard .del-btn{position:absolute;top:8px;right:8px;width:22px;height:22px;line-height:19px;text-align:center;background:rgba(0,0,0,.6);border:1px solid #3a3a3a;color:#9aa4ad;font-size:12px;cursor:pointer;border-radius:3px;opacity:0;transition:opacity .12s;}' +
        '.apvCard:hover .del-btn{opacity:1;}' +
        '.apvCard .del-btn:hover{background:#ff4d4f;color:#fff;border-color:#ff4d4f;}' +
      '</style>' +
      '<header class="page-head">' +
        '<div><h1 style="' + CSS.h1 + '">项目审批</h1>' +
        '<p class="page-sub" style="' + CSS.sub + '">主管创建并指派制作者 · 制作者上传成片 · 主管审批</p></div>' +
        '<div class="head-actions" style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">' +
          '<input id="apvSearch" class="input" placeholder="搜索名称 / 制作者 / 代码" style="' + CSS.input + 'width:180px;" oninput="Approval.onSearch(this.value)">' +
          '<span id="apvRootCtl" style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;"></span>' +
          '<button class="btn btn-sm" onclick="Approval.openCreate()">+ 新增项目</button>' +
          '<button class="btn btn-sm" style="background:#fff44f;color:#0a0b0d;font-weight:700;" title="将全部项目信息导出为 xlsx 表格（上传的文件本体不会进入表格）" onclick="Approval.exportXlsx()">⬇ 导出表格</button>' +
        '</div>' +
      '</header>' +
      '<div id="apvMyBanner" style="display:none;' + CSS.banner + '" onclick="Approval.gotoMine()" title="点击只看指派给我的项目">' +
        '<span id="apvMyBannerText"></span><span style="color:#fff44f;font-weight:700;">查看 →</span>' +
      '</div>' +
      '<div style="' + CSS.panel + '">' +
        '<div class="apvGroupBar" id="apvGroupBar"></div>' +
        '<div class="apvCardGrid" id="apvCardGrid"><div style="' + CSS.empty + '">加载中...</div></div>' +
        '<div id="apvDetail" style="display:none;"></div>' +
      '</div>';
    },

    onSearch: function (v) { this._kw = String(v || '').trim().toLowerCase(); this.renderList(); },
    onFilter: function (v) { this._filter = v; this.renderList(); },
    onGroup: function (g) { this._group = g; this.renderList(); },
    gotoMine: function () {
      this._filter = 'mine';
      this.renderList();
    },

    // 分组统计条：全部 / 暂停(未指派) / 进行中(已指派+待审) / 归档(已审批)
    renderGroupBar: function () {
      var bar = document.getElementById('apvGroupBar');
      if (!bar) return;
      var list = this._list || [];
      var me = this.currentUser();
      var counts = {
        all: list.length,
        pending: list.filter(function (x) { return !x.makerId && !x.maker; }).length,
        doing: list.filter(function (x) { return (x.makerId || x.maker) && x.status === 'pending'; }).length,
        archive: list.filter(function (x) { return x.status === 'approved' || x.status === 'rejected'; }).length,
        mine: me ? list.filter(function (x) { return this.isMaker(x); }.bind(this)).length : 0
      };
      var groups = [
        { k: 'all', label: '全部' },
        { k: 'pending', label: '暂停' },
        { k: 'doing', label: '进行中' },
        { k: 'archive', label: '归档' }
      ];
      var self = this;
      bar.innerHTML = groups.map(function (g) {
        var active = self._group === g.k ? ' active' : '';
        return '<button class="' + active + '" onclick="Approval.onGroup(\'' + g.k + '\')">' +
          g.label + '<span class="count">' + counts[g.k] + '</span></button>';
      }).join('');
    },

    // 取项目封面：从 files 里找第一张图片，否则返回空字符串
    cardCover: function (rec) {
      var files = rec.files || [];
      for (var i = 0; i < files.length; i++) {
        var f = files[i];
        var ext = (f.name || '').toLowerCase().split('.').pop() || '';
        if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'].indexOf(ext) >= 0) {
          if (f.dataUrl) return f.dataUrl;
          // 有 fileId 时走下载接口
          if (f.id && rec.id) return '/api/approvals/' + rec.id + '/file/' + f.id;
        }
      }
      return '';
    },

    // 状态标签 HTML
    statusTag: function (status) {
      var s = STATUS[status] || STATUS.pending;
      return '<span class="status-tag" style="background:' + s.bg + ';border:1px solid ' + s.border + ';color:' + s.color + ';">' + s.label + '</span>';
    },

    // 卡片 HTML
    cardHtml: function (rec) {
      var self = this;
      var cover = this.cardCover(rec);
      var coverHtml = cover
        ? '<img src="' + App.esc(cover) + '" alt="">'
        : '<div class="ph">' + App.esc((rec.code || 'A000').slice(-3)) + '</div>';
      var desc = rec.reviewNote || (rec.files && rec.files.length ? rec.files.length + ' 个附件' : '暂无描述');
      var makerName = this.makerName(rec) || '未指派';
      var metaDate = (rec.createdAt || '').slice(0, 10);
      var isMine = this.isMaker(rec) ? ' · 我的' : '';
      var delBtn = this.canManage(rec)
        ? '<div class="del-btn" title="删除项目" onclick="event.stopPropagation();Approval.deleteItem(\'' + rec.id + '\')">×</div>'
        : '';
      return '' +
        '<div class="apvCard" onclick="Approval.openDetail(\'' + rec.id + '\')">' +
          delBtn +
          '<div class="cover">' + coverHtml + '</div>' +
          '<div class="info">' +
            '<div class="code-row">' +
              '<span class="code">' + App.esc(rec.code || 'A000') + '</span>' +
              this.statusTag(rec.status) +
            '</div>' +
            '<div class="title" title="' + App.esc(rec.name || '') + '">' + App.esc(rec.name || '未命名项目') + '</div>' +
            '<div class="desc">' + App.esc(desc) + '</div>' +
            '<div class="meta">' +
              '<span>👤 ' + App.esc(makerName) + isMine + '</span>' +
              '<span>' + App.esc(metaDate) + '</span>' +
            '</div>' +
          '</div>' +
        '</div>';
    },

    renderList: function () {
      var grid = document.getElementById('apvCardGrid');
      var detail = document.getElementById('apvDetail');

      // 详情视图：渲染单个项目的完整审片表格
      if (this._activeId) {
        grid.style.display = 'none';
        detail.style.display = 'block';
        var rec = this._list.find(function (x) { return x.id === this._activeId; }.bind(this));
        if (!rec) { this._activeId = null; this.renderList(); return; }
        try { this.renderDetail(rec); } catch (e) {
          console.error('renderDetail error:', e);
          detail.innerHTML = '<div style="' + CSS.empty + '">详情渲染出错: ' + App.esc(e.message) + '<br><a href="#" onclick="Approval.backToList();return false;" style="color:#fff44f;">← 返回列表</a></div>';
        }
        return;
      }

      // 列表视图：卡片网格 + 分组筛选
      if (grid) grid.style.display = 'grid';
      if (detail) detail.style.display = 'none';
      this.renderGroupBar();

      if (!grid) return;
      var kw = this._kw;
      var list = this._list.filter(function (x) {
        // 卡片列表只显示根项目（parentId 为空）
        if (x.parentId) return false;
        // 分组筛选（加括号确保优先级正确）
        if (this._group === 'mine' && !this.isMaker(x)) return false;
        if (this._group === 'pending' && (x.makerId || x.maker)) return false;
        if (this._group === 'doing' && !((x.makerId || x.maker) && x.status === 'pending')) return false;
        if (this._group === 'archive' && x.status !== 'approved' && x.status !== 'rejected') return false;
        // 兼容旧的 _filter
        if (this._filter === 'mine' && !this.isMaker(x)) return false;
        if (['pending', 'approved', 'rejected'].indexOf(this._filter) >= 0 && x.status !== this._filter) return false;
        // 关键词搜索
        if (kw) {
          var makerName = this.makerName(x) || '';
          var hay = (x.name || '') + ' ' + makerName + ' ' + (x.code || '');
          if (hay.toLowerCase().indexOf(kw) < 0) return false;
        }
        return true;
      }.bind(this));

      if (!list.length) {
        var msg = this._list.length
          ? '没有符合条件的项目'
          : '暂无项目，点击「+ 新增项目」创建';
        grid.innerHTML = '<div style="' + CSS.empty + 'grid-column:1/-1;">' + msg + '</div>';
        return;
      }

      var self = this;
      var html = '';
      list.forEach(function (r) {
        try { html += self.cardHtml(r); } catch (e) {
          console.error('cardHtml error:', e, r);
          html += '<div style="border:1px solid #ff4d4f;padding:10px;color:#ff4d4f;">卡片渲染错误 #' + (r.id || '?') + '</div>';
        }
      });
      grid.innerHTML = html;
    },

    // 详情视图：单个项目的子项目列表（每个子项目独立有制作者/状态/备注/附件）
    renderDetail: function (rec) {
      var self = this;
      var subItems = this._list.filter(function (x) { return x.parentId === rec.id; });
      var manageable = this.canManage(rec);

      // 渲染每行子项目
      function rowHtml(item) {
        var mName = self.makerName(item);
        var mInner = mName ? App.esc(mName) : '<span style="color:#6b7078;">未指派</span>';
        var fcount = (item.files || []).length;
        var noteInner = item.reviewNote ? App.esc(item.reviewNote) : '<span style="color:#6b7078;">—</span>';
        var canApproveItem = self.canReview(item);
        var canNoteItem = self.canEditNote(item);
        var canManageItem = self.canManage(item);
        return '' +
          '<tr>' +
            '<td style="' + CSS.td + '"><strong style="color:#fff;">' + App.esc(item.name) + '</strong></td>' +
            '<td style="' + CSS.td + '">' +
              '<span class="apvCell" title="点击指派 / 查看制作者" onclick="Approval.openMakerModal(\'' + item.id + '\')">' + mInner + '</span>' +
            '</td>' +
            '<td style="' + CSS.td + '">' +
              '<span class="apvCell" style="display:inline-block;" title="' + (canApproveItem ? '点击审批 / 查看任务状态' : '仅可查看（修改状态需「项目审批」权限）') + '" onclick="Approval.openStatusModal(\'' + item.id + '\')">' + self.statusBadge(item.status) + '</span>' +
            '</td>' +
            '<td style="' + CSS.td + '">' +
              '<span class="apvCell" style="display:block;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="' + (canNoteItem ? '点击填写 / 编辑审批备注' : '仅可查看（编辑备注需「项目审核」权限）') + '" onclick="Approval.openNoteModal(\'' + item.id + '\')">' + noteInner + '</span>' +
            '</td>' +
            '<td style="' + CSS.td + '">' +
              '<span class="apvCell" title="点击查看 / 上传附件" onclick="Approval.openFilesModal(\'' + item.id + '\')">' +
                (fcount ? '<span style="color:#fff44f;font-weight:700;">' + fcount + ' 个文件</span>' : '<span style="color:#6b7078;">无</span>') +
              '</span>' +
            '</td>' +
            '<td style="' + CSS.td + 'white-space:nowrap;">' +
              (canManageItem
                ? '<button class="btn btn-xs btn-red" onclick="Approval.remove(\'' + item.id + '\')">删除</button>'
                : '<span style="color:#6b7078;">—</span>') +
            '</td>' +
          '</tr>';
      }

      var subRows = subItems.length
        ? subItems.map(rowHtml).join('')
        : '<tr><td colspan="6" style="' + CSS.empty + '">暂无子项目，点击右上角「+ 添加子项目」创建</td></tr>';

      var html = '' +
        '<div style="margin-bottom:16px;display:flex;align-items:center;gap:12px;flex-wrap:wrap;">' +
          '<button class="btn btn-sm" onclick="Approval.backToList()" style="background:#fff44f;color:#0a0b0d;font-weight:700;border:none;box-shadow:3px 3px 0 #050607;">← 返回项目列表</button>' +
          '<span style="font-family:Consolas,monospace;color:#fff44f;font-weight:700;font-size:14px;">' + App.esc(rec.code || 'A000') + '</span>' +
          '<h2 style="margin:0;color:#f6f7f3;font-size:18px;font-weight:700;">' + App.esc(rec.name) + '</h2>' +
        '</div>' +
        // 子项目表头 + 添加按钮
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">' +
          '<h3 style="margin:0;color:#c9ccd2;font-size:14px;font-weight:700;">子项目 / 任务列表 <span style="color:#5a5f66;font-weight:400;font-size:12px;">（共 ' + subItems.length + ' 项）</span></h3>' +
          (manageable
            ? '<button class="btn btn-sm" onclick="Approval.openCreate(\'' + rec.id + '\')" style="background:#fff44f;color:#0a0b0d;font-weight:700;border:none;box-shadow:3px 3px 0 #050607;">+ 添加子项目</button>'
            : '') +
        '</div>' +
        '<table width="100%" style="border-collapse:collapse;">' +
          '<thead><tr>' +
            '<th style="' + CSS.th + '">名称</th>' +
            '<th style="' + CSS.th + '">制作者</th>' +
            '<th style="' + CSS.th + '">任务状态</th>' +
            '<th style="' + CSS.th + '">审批备注</th>' +
            '<th style="' + CSS.th + '">附件</th>' +
            '<th style="' + CSS.th + '">操作</th>' +
          '</tr></thead>' +
          '<tbody>' + subRows + '</tbody>' +
        '</table>' +
        // 根项目元信息
        '<div style="margin-top:16px;color:#5a5f66;font-size:11px;display:flex;gap:20px;flex-wrap:wrap;">' +
          '<span>创建者：' + App.esc(rec.creatorId || '') + '</span>' +
          '<span>创建时间：' + App.esc((rec.createdAt || '').slice(0, 19).replace('T', ' ')) + '</span>' +
          (rec.projectPath ? '<span style="color:#7a8088;">📁 ' + App.esc(rec.projectPath) + '</span>' : '') +
          (manageable ? '<span><button class="btn btn-xs btn-red" onclick="Approval.remove(\'' + rec.id + '\')" style="background:transparent;color:#ff4d4f;border:1px solid #ff4d4f;padding:2px 8px;font-size:11px;">删除整个项目</button></span>' : '') +
        '</div>';

      var detailEl = document.getElementById('apvDetail');
      if (detailEl) detailEl.innerHTML = html;
    },

    backToList: function () {
      this._activeId = null;
      this.renderList();
    },

    // 拉取全员账号供「指派制作者」下拉（接口对所有登录用户开放）
    async loadUsers() {
      try {
        var r = await window.apiClient.getUsers();
        this._users = ((r && r.users) || []).map(function (u) {
          return {
            id: String(u.id || ''),
            name: String(u.display_name || u.username || '').trim(),
            username: String(u.username || ''),
            canApprove: Number(u.can_approve) === 1,
            canReview: Number(u.can_review) === 1
          };
        }).filter(function (u) { return !!u.id && !!u.name; });
      } catch (e) { /* 下拉为空时仍可暂不指派 */ }
    },

    // 制作者下拉选项（value=账号ID；空值=暂不指派）
    makerOptions: function (selectedId) {
      var html = '<option value="">暂不指派（可稍后再派）</option>';
      html += this._users.map(function (u) {
        var label = u.name + (u.username && u.username !== u.name ? '（' + u.username + '）' : '');
        return '<option value="' + App.esc(u.id) + '"' + (u.id === String(selectedId || '') ? ' selected' : '') + '>' +
          App.esc(label) + '</option>';
      }).join('');
      return html;
    },

    // 拉取项目文件根目录配置（服务器模式；本地模式返回 null 不显示）
    async loadConfig() {
      try {
        if (!window.apiClient) { this.renderRootControl(); return; }
        this._root = await window.apiClient.getApprovalConfig();
      } catch (e) { this._root = null; }
      this.renderRootControl();
    },

    rootConfigured: function () { return !!(this._root && this._root.configured && this._root.projectsRoot); },

    // 长路径压缩展示：D:\…\末两级
    shortPath: function (p) {
      p = String(p || '');
      if (p.length <= 42) return p;
      var parts = p.split(/[\\/]/).filter(Boolean);
      if (parts.length <= 3) return p;
      var disk = parts[0];
      return disk + '\\…\\' + parts.slice(-2).join('\\');
    },

    // 头部「全部状态」与「新建项目」之间的紧凑路径控件
    renderRootControl: function () {
      var ctl = document.getElementById('apvRootCtl');
      if (!ctl) return;
      if (!this._root) { ctl.innerHTML = ''; return; }
      if (this.rootConfigured()) {
        var p = this._root.projectsRoot;
        ctl.innerHTML =
          '<button class="btn btn-sm" id="apvRootOpen" title="' + App.esc(p) + '\n（点击在资源管理器中打开）" style="' + CSS.chip + '">' +
            '<span>📁</span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + App.esc(this.shortPath(p)) + '</span>' +
          '</button>' +
          (this._root.canConfigure ? '<button class="btn btn-sm" id="apvRootEdit">更改</button>' : '');
        document.getElementById('apvRootOpen').onclick = function () { this.openRoot(); }.bind(this);
        var editBtn = document.getElementById('apvRootEdit');
        if (editBtn) editBtn.onclick = function () { this.editRoot(); }.bind(this);
      } else if (this._root.canConfigure) {
        ctl.innerHTML = '<button class="btn btn-sm" id="apvRootPick" style="background:#fff44f;color:#0a0b0d;font-weight:700;">📁 选择项目路径</button>';
        document.getElementById('apvRootPick').onclick = function () { this.editRoot(); }.bind(this);
      } else {
        ctl.innerHTML = '<button class="btn btn-sm" disabled title="请联系管理员设置项目存放路径">项目路径未设置</button>';
      }
    },

    async openRoot() {
      try { await window.apiClient.openProjectsRoot(); }
      catch (e) { App.toast('打开目录失败: ' + e.message, 'error'); }
    },

    // 原生选择框直选（用于点新建时引导），选完即生效
    async quickPickRoot(thenOpenCreate) {
      try {
        var r = await window.apiClient.pickProjectsRoot();
        if (r && r.canceled) return false;
        if (r && r.projectsRoot) {
          this._root.configured = true;
          this._root.projectsRoot = r.projectsRoot;
          this.renderRootControl();
          App.toast('项目路径已设置：' + r.projectsRoot, 'ok');
          if (thenOpenCreate) this.openCreate();
          return true;
        }
      } catch (e) {
        // 纯 node 环境等不支持选择框时，退化为行内手动输入
        this.editRoot();
      }
      return false;
    },

    // 管理员更改根目录：在头部控件位置展开输入框；支持原生选择框（数据中心 EXE）
    editRoot: function () {
      var ctl = document.getElementById('apvRootCtl');
      if (!ctl || !this._root) return;
      var current = this._root.projectsRoot || '';
      var browseBtn = this._root.pickerAvailable
        ? '<button class="btn btn-sm" id="apvRootBrowse">浏览…</button>' : '';
      ctl.innerHTML =
        '<input id="apvRootInput" class="input" value="' + App.esc(current) + '" placeholder="选择或粘贴项目存放目录" ' +
        'style="' + CSS.input + 'width:230px;">' +
        browseBtn +
        '<button class="btn btn-sm" style="background:#fff44f;color:#0a0b0d;font-weight:700;" id="apvRootSave">确定</button>' +
        '<button class="btn btn-sm" id="apvRootCancel">取消</button>';

      var restore = function () { this.renderRootControl(); }.bind(this);
      document.getElementById('apvRootCancel').onclick = restore;
      document.getElementById('apvRootSave').onclick = async function () {
        var v = document.getElementById('apvRootInput').value.trim();
        if (!v) { App.toast('路径不能为空', 'error'); return; }
        try {
          var r = await window.apiClient.setProjectsRoot(v);
          this._root.configured = true;
          this._root.projectsRoot = r.projectsRoot;
          App.toast('项目路径已设置，新项目将创建在该目录', 'ok');
          this.renderRootControl();
        } catch (e) { App.toast('设置失败: ' + e.message, 'error'); }
      }.bind(this);
      var browse = document.getElementById('apvRootBrowse');
      if (browse) browse.onclick = async function () {
        try {
          var r = await window.apiClient.pickProjectsRoot();
          if (r && r.canceled) return;
          if (r && r.projectsRoot) {
            var inp = document.getElementById('apvRootInput');
            if (inp) inp.value = r.projectsRoot;
            App.toast('已选择目录，点击「确定」保存', 'ok');
          }
        } catch (e) { App.toast('选择目录失败: ' + e.message, 'error'); }
      }.bind(this);
      setTimeout(function () { var i = document.getElementById('apvRootInput'); if (i) { i.focus(); i.select(); } }, 30);
    },

    async loadList() {
      var grid = document.getElementById('apvCardGrid');
      try {
        var r = await window.apiClient.getApprovals();
        var list = r.approvals || [];
        this.applyNotifications(list);
        this._list = list;
        this.renderList();
      } catch (e) {
        if (grid) grid.innerHTML = '<div style="' + CSS.empty + 'grid-column:1/-1;">加载失败: ' + App.esc(e.message) + '</div>';
      }
    },

    // 删除入口（卡片 hover 时显示的 × 按钮）
    deleteItem: function (id) {
      if (!this.canManage(this._list.find(function (x) { return x.id === id; }) || {})) {
        App.toast('只有创建者或管理员可删除', 'error'); return;
      }
      this.remove(id);
    },

    // 点击卡片 → 进入该项目的详情视图（完整审片功能）
    openDetail: function (id) {
      this._activeId = id;
      this.renderList();
    },

    // 后台静默拉取（供 WS 事件触发，不破坏当前弹窗状态）
    async fetchInBackground() {
      try {
        var r = await window.apiClient.getApprovals();
        var list = r.approvals || [];
        this.applyNotifications(list);
        var page = document.getElementById('page-approval');
        var anyModalOpen = !!document.querySelector(
          '#apvCreateMask,#apvMakerMask,#apvStatusMask,#apvNoteMask,#apvFilesMask');
        if (page && page.classList.contains('active') && !anyModalOpen) {
          this._list = list;
          this.renderList();
        }
      } catch (e) {}
    },

    // 与快照对比，给被指派人弹提示：新指派 / 审批结果变更
    applyNotifications: function (list) {
      var first = this._knownMineIds === null;
      var mine = list.filter(function (x) { return this.isMaker(x); }.bind(this));
      var mineIds = mine.map(function (x) { return x.id; });
      var mineSet = {};
      mine.forEach(function (x) { mineSet[x.id] = x; });

      if (first) {
        this._knownMineIds = new Set(mineIds);
        mine.forEach(function (x) { this._knownStatus[x.id] = x.status; }.bind(this));
        this.renderBanner(mine);
        return;
      }

      var known = this._knownMineIds;
      mine.forEach(function (x) {
        if (!known.has(x.id)) {
          // 桌面级悬浮窗通知（工作台内不再弹滑窗），点击通知跳项目审批页
          var apvTitle = '收到项目指派';
          var apvBody = '项目「' + (x.name || '未命名项目') + '」指派您为制作者，请上传成片';
          if (window.electronAPI && electronAPI.notify) {
            try { electronAPI.notify.show(apvTitle, apvBody, 'approval'); } catch (e) {}
          }
        } else {
          var prev = this._knownStatus[x.id];
          if (prev && prev !== x.status && (x.status === 'approved' || x.status === 'rejected')) {
            App.toast('项目「' + (x.name || '') + '」审批结果：' + (STATUS[x.status] ? STATUS[x.status].label : x.status),
              x.status === 'approved' ? 'ok' : 'error');
          }
        }
        this._knownStatus[x.id] = x.status;
      }.bind(this));
      mineIds.forEach(function (id) { known.add(id); });
      this.renderBanner(mine);
    },

    renderBanner: function (mineList) {
      var bar = document.getElementById('apvMyBanner');
      if (!bar) return;
      var pending = (mineList || []).filter(function (x) { return x.status === 'pending'; });
      if (pending.length) {
        bar.style.display = 'flex';
        document.getElementById('apvMyBannerText').innerHTML =
          '你有 <strong style="color:#fff44f;margin:0 3px;">' + pending.length + '</strong> 个指派给你的项目待上传成片';
      } else {
        bar.style.display = 'none';
      }
    },

    currentUser: function () { return (window.apiClient && window.apiClient.getCurrentUser()) || null; },

    // 管理员或创建者：可改名称/制作者、删项目
    canManage: function (rec) {
      var me = this.currentUser();
      if (!me) return false;
      return me.role === 'admin' || rec.creatorId === me.id;
    },

    // 是否持有「项目审批」权限（可改任务状态：通过 / 驳回）
    hasApprovePerm: function () {
      var me = this.currentUser();
      if (!me) return false;
      if (me.role === 'admin') return true;
      if (me.canApprove === true) return true;
      // 兼容升级前已登录的会话：登录信息可能还是旧的，以用户列表最新权限位为准
      var u = this._users.find(function (x) { return x.id === String(me.id); });
      return !!(u && u.canApprove);
    },

    // 是否持有「项目审核」权限（可填写 / 编辑审批备注）
    hasReviewPerm: function () {
      var me = this.currentUser();
      if (!me) return false;
      if (me.role === 'admin') return true;
      if (me.canReview === true) return true;
      // 兼容权限刚被管理员修改、本会话登录信息尚未刷新的情况
      var u = this._users.find(function (x) { return x.id === String(me.id); });
      return !!(u && u.canReview);
    },

    // 该项目可审批（改任务状态 待审/通过/驳回）：管理员/创建者/被授予「项目审批」权限的用户
    canReview: function (rec) {
      return this.canManage(rec) || this.hasApprovePerm();
    },

    // 该项目可审核（填写 / 编辑审批备注）：管理员/创建者/被授予「项目审核」权限的用户
    canEditNote: function (rec) {
      return this.canManage(rec) || this.hasReviewPerm();
    },

    // 是否为被指派的制作者（优先按账号 ID，兼容旧数据按姓名）
    isMaker: function (rec) {
      var me = this.currentUser();
      if (!me) return false;
      if (rec.makerId) return String(rec.makerId) === String(me.id);
      var maker = String(rec.maker || '').trim();
      if (!maker) return false;
      return maker === String(me.display_name || '').trim() || maker === String(me.username || '').trim();
    },

    // 管理员/创建者/制作者：可上传、删除附件
    canUpload: function (rec) { return this.canManage(rec) || this.isMaker(rec); },

    // 制作者账号的显示名（优先用最新账号名，兼容旧数据）
    makerName: function (rec) {
      if (rec.makerId) {
        var u = this._users.find(function (x) { return x.id === String(rec.makerId); });
        if (u) return u.name;
      }
      return rec.maker || '';
    },

    statusBadge: function (status) {
      var st = STATUS[status] || STATUS.pending;
      return '<span style="display:inline-block;padding:3px 12px;border-radius:3px;font-size:12px;font-weight:700;' +
        'color:' + st.color + ';background:' + st.bg + ';border:1px solid ' + st.border + ';">' + st.label + '</span>';
    },

    /* ---------- 新建（只建项目并指派制作者，不需要上传文件） ---------- */
    // 新建弹窗里的建目录提示（随名称实时变化）
    // 无参 = 根项目，显示 配置根目录\项目名；传 parentPath = 子项目，显示 父项目文件夹\子任务名
    previewNewFolder: function (parentPath) {
      var box = document.getElementById('apvNewFolder');
      if (!box) return;
      var isSub = arguments.length > 0;
      var name = (document.getElementById('apvNewName').value || '').trim();
      var base = isSub ? String(parentPath || '') : ((this._root && this._root.projectsRoot) || '');
      var leaf = name || (isSub ? '子任务名称' : '项目名称');
      var title = isSub ? '将在项目文件夹内新建子文件夹：' : '将新建文件夹：';
      var note = isSub
        ? '该子任务上传的文件会直接存入此文件夹。'
        : '上传的文件会直接存入该文件夹。';
      var pathHtml = (base ? App.esc(base) + '\\' : '') +
        '<strong style="color:#fff44f;">' + App.esc(leaf) + '</strong>';
      var hint = (!base && isSub) ? '<em style="color:#6b7078;">（父项目目录将在保存时自动补建）</em>' : '';
      box.innerHTML = title +
        '<span style="' + CSS.mono + 'display:block;margin-top:2px;">' + pathHtml + '</span>' +
        hint + note;
    },

    // 批量命名规则解析：rule 如 'EP###'，连续 # 的个数=补零位数（数字超位自动展开不截断）
    // 返回 { names: [...] } 或 { error: '提示文案' }
    buildBatchNames: function (rule, startRaw, countRaw) {
      var pat = String(rule == null ? '' : rule).trim();
      if (!pat) return { error: '请填写命名规则，例如 EP###（# 表示一个数字）' };
      var m = pat.match(/#+/);
      if (!m) return { error: '规则中必须包含至少一个「#」，例如 EP###' };
      var width = m[0].length;
      var prefix = pat.slice(0, m.index);
      var suffix = pat.slice(m.index + width);
      if (/[<>:"/\\|?*\x00-\x1f]/.test(prefix + suffix)) {
        return { error: '名称中不能包含 \\ / : * ? " < > | 等字符（# 除外）' };
      }
      var startStr = String(startRaw == null ? '' : startRaw).trim();
      if (!/^\d+$/.test(startStr)) return { error: '开始数字必须是不小于 0 的整数' };
      var start = parseInt(startStr, 10);
      var countStr = String(countRaw == null ? '' : countRaw).trim();
      if (!/^\d+$/.test(countStr)) return { error: '数量必须是正整数' };
      var count = parseInt(countStr, 10);
      if (count < 1) return { error: '数量至少为 1' };
      if (count > 1000) return { error: '单次最多批量创建 1000 个' };
      var names = [];
      for (var i = 0; i < count; i++) {
        var num = start + i;
        var numStr = String(num);
        if (numStr.length < width) numStr = new Array(width - numStr.length + 1).join('0') + numStr;
        var nm = prefix + numStr + suffix;
        if (nm.length > 120) return { error: '生成的名称过长（超过 120 字符），请缩短规则前缀或减少 # 位数' };
        names.push(nm);
      }
      return { names: names };
    },

    openCreate: async function (parentId) {
      // 配置尚未加载时先拉一次
      if (!this._root) { try { await this.loadConfig(); } catch (e) {} }
      // 子项目不需要检查根目录（路径挂在父项目下）
      if (!parentId && !this.rootConfigured()) {
        if (this._root && this._root.canConfigure) {
          App.toast('请先选择项目文件存放路径', 'error');
          if (this._root.pickerAvailable) this.quickPickRoot(true);
          else this.editRoot();
        } else {
          App.toast('项目路径尚未设置，请联系管理员先选择项目存放路径', 'error');
        }
        return;
      }
      var isSub = !!parentId;
      var batchMode = false; // 子项目弹窗支持单个 / 批量切换
      var mask = document.createElement('div');
      mask.id = 'apvCreateMask';
      mask.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.72);';

      // 子项目弹窗顶部的模式切换页签
      var modeTabs = isSub
        ? '<div style="display:flex;margin-bottom:14px;border:1px solid rgba(255,255,255,.22);">' +
            '<button type="button" id="apvModeSingle" style="flex:1;padding:8px 0;font-size:13px;font-weight:700;cursor:pointer;background:#fff44f;color:#0a0b0d;border:none;">单个添加</button>' +
            '<button type="button" id="apvModeBatch" style="flex:1;padding:8px 0;font-size:13px;font-weight:700;cursor:pointer;background:transparent;color:#c9ccd2;border:none;border-left:1px solid rgba(255,255,255,.22);">批量添加</button>' +
          '</div>'
        : '';

      var lbl = 'display:block;font-size:12px;color:#9b9fa5;margin-bottom:4px;';
      var inp = 'width:100%;' + CSS.input;
      var batchFields = isSub
        ? '<div id="apvBatchWrap" style="display:none;">' +
            '<label style="' + lbl + '">规则 *</label>' +
            '<input id="apvBatchRule" class="input" style="' + inp + 'margin-bottom:12px;" placeholder="例如：EP###，其中 &quot;#&quot; 表示一个数字">' +
            '<label style="' + lbl + '">开始数字 *</label>' +
            '<input id="apvBatchStart" class="input" type="number" min="0" step="1" value="1" style="' + inp + 'margin-bottom:12px;" placeholder="例如：1">' +
            '<label style="' + lbl + '">数量 *</label>' +
            '<input id="apvBatchCount" class="input" type="number" min="1" max="1000" step="1" value="100" style="' + inp + 'margin-bottom:10px;" placeholder="例如：100">' +
            '<div id="apvBatchPreview" style="margin-bottom:6px;font-size:12px;color:#9b9fa5;line-height:1.7;"></div>' +
            '<div style="margin-bottom:14px;font-size:11px;color:#6b7078;line-height:1.7;">将按编号顺序在当前项目文件夹内批量新建同名子文件夹（如 EP001、EP002…）；与已有文件夹重名时自动追加序号。</div>' +
          '</div>'
        : '';

      mask.innerHTML =
        '<div style="width:460px;max-width:92vw;background:#1a1d21;border:1px solid rgba(255,255,255,.12);border-top:5px solid #fff44f;box-shadow:10px 10px 0 #050607;padding:22px;color:#f6f7f3;">' +
          '<h3 style="margin:0 0 6px;">' + (isSub ? '添加子项目 / 任务' : '新建审批项目') + '</h3>' +
          '<p style="margin:0 0 16px;font-size:12px;color:#9b9fa5;line-height:1.6;">' +
            (isSub
              ? '子项目会挂在当前项目下，可独立指派制作者、审批、上传文件。保存后会在该项目文件夹内按子项目名称新建文件夹。'
              : '创建后项目进入「待审」。指派制作者为选填项，可留空稍后再派。被指派人登录后即可打开项目上传成片。') +
          '</p>' +
          modeTabs +
          '<div id="apvSingleWrap">' +
            '<label style="display:block;font-size:12px;color:#9b9fa5;margin-bottom:4px;">' + (isSub ? '子项目' : '项目') + '名称 *</label>' +
            '<input id="apvNewName" class="input" style="width:100%;' + CSS.input + 'margin-bottom:8px;" placeholder="' + (isSub ? '例如：EP001 剪辑' : '例如：第一季全集') + '">' +
            '<div id="apvNewFolder" style="margin-bottom:12px;font-size:12px;color:#9b9fa5;line-height:1.7;"></div>' +
          '</div>' +
          batchFields +
          (!isSub ? '<label style="display:block;font-size:12px;color:#9b9fa5;margin-bottom:4px;">指派制作者（选填，从已有账号选择）</label>' +
          '<select id="apvNewMaker" class="input" style="width:100%;' + CSS.input + 'margin-bottom:18px;">' + this.makerOptions('') + '</select>' : '<div style="margin-bottom:18px;font-size:11px;color:#6b7078;">子项目创建后可在列表中点击「制作者」逐个指派</div>') +
          '<div style="display:flex;justify-content:flex-end;gap:10px;">' +
            '<button class="btn btn-sm" id="apvNewCancel">取消</button>' +
            '<button class="btn btn-sm" style="background:#fff44f;color:#0a0b0d;font-weight:700;" id="apvNewOk">' + (isSub ? '添加' : '创建项目') + '</button>' +
          '</div>' +
        '</div>';
      document.body.appendChild(mask);
      var close = function () { mask.remove(); };
      mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
      mask.querySelector('#apvNewCancel').addEventListener('click', close);

      // 建目录提示随名称实时变化：子项目显示「父项目文件夹\子任务名」
      var parentRec = isSub ? this.findRec(parentId) : null;
      var parentPath = parentRec ? (parentRec.projectPath || '') : '';
      var self0 = this;
      var nameInput = mask.querySelector('#apvNewName');
      nameInput.addEventListener('input', function () {
        if (batchMode) return;
        if (isSub) self0.previewNewFolder(parentPath); else self0.previewNewFolder();
      });
      if (isSub) this.previewNewFolder(parentPath); else this.previewNewFolder();

      // ---- 单个 / 批量模式切换 ----
      var singleWrap = mask.querySelector('#apvSingleWrap');
      var batchWrap = mask.querySelector('#apvBatchWrap');
      var tabSingle = mask.querySelector('#apvModeSingle');
      var tabBatch = mask.querySelector('#apvModeBatch');
      var okBtn = mask.querySelector('#apvNewOk');

      var renderBatchPreview = function () {
        var box = mask.querySelector('#apvBatchPreview');
        if (!box) return;
        var r = self0.buildBatchNames(
          mask.querySelector('#apvBatchRule').value,
          mask.querySelector('#apvBatchStart').value,
          mask.querySelector('#apvBatchCount').value);
        if (r.error) {
          box.innerHTML = '<span style="color:#ff8a8a;">' + App.esc(r.error) + '</span>';
          return null;
        }
        var names = r.names;
        var sample;
        if (names.length <= 4) sample = names.map(App.esc).join('、');
        else sample = names.slice(0, 3).map(App.esc).join('、') + ' … ' + App.esc(names[names.length - 1]);
        // 与当前项目下已有子项目重名的数量（服务端会自动追加 (2) 序号）
        var existing = {};
        self0._list.forEach(function (x) {
          if (x.parentId === parentId) existing[String(x.name || '').trim().toLowerCase()] = true;
        });
        var dup = names.filter(function (n) { return existing[n.toLowerCase()]; }).length;
        box.innerHTML =
          '<span style="color:#8eef5b;">将生成 ' + names.length + ' 个子项目：</span>' +
          '<span style="' + CSS.mono + '">' + sample + '</span>' +
          (dup ? '<br><span style="color:#f5a623;">其中 ' + dup + ' 个与已有子项目重名，保存时将自动改名为「名称 (2)」</span>' : '');
        return names;
      };

      var switchMode = function (toBatch) {
        batchMode = !!toBatch && isSub;
        if (singleWrap) singleWrap.style.display = batchMode ? 'none' : 'block';
        if (batchWrap) batchWrap.style.display = batchMode ? 'block' : 'none';
        if (tabSingle) tabSingle.style.background = batchMode ? 'transparent' : '#fff44f';
        if (tabSingle) tabSingle.style.color = batchMode ? '#c9ccd2' : '#0a0b0d';
        if (tabBatch) tabBatch.style.background = batchMode ? '#fff44f' : 'transparent';
        if (tabBatch) tabBatch.style.color = batchMode ? '#0a0b0d' : '#c9ccd2';
        okBtn.textContent = !isSub ? '创建项目' : (batchMode ? '批量添加' : '添加');
        if (batchMode) {
          renderBatchPreview();
          var ruleEl = mask.querySelector('#apvBatchRule');
          if (ruleEl) setTimeout(function () { ruleEl.focus(); }, 30);
        } else {
          setTimeout(function () { nameInput.focus(); }, 30);
        }
      };
      if (tabSingle) tabSingle.addEventListener('click', function () { switchMode(false); });
      if (tabBatch) tabBatch.addEventListener('click', function () { switchMode(true); });
      if (isSub) {
        ['#apvBatchRule', '#apvBatchStart', '#apvBatchCount'].forEach(function (sel) {
          var el = mask.querySelector(sel);
          if (el) el.addEventListener('input', renderBatchPreview);
        });
      }
      setTimeout(function () { if (nameInput) nameInput.focus(); }, 50);

      okBtn.addEventListener('click', async function () {
        try {
          // ===== 批量添加（仅子项目） =====
          if (isSub && batchMode) {
            var names = renderBatchPreview();
            if (!names) { App.toast('请检查规则、开始数字与数量', 'error'); return; }
            if (names.length > 200 &&
              !confirm('将在当前项目文件夹内一次性创建 ' + names.length + ' 个子文件夹，确定继续？')) return;
            okBtn.disabled = true;
            okBtn.textContent = '正在创建…';
            var resp = await window.apiClient.batchCreateApprovals({ parentId: parentId, names: names });
            var created = resp.createdCount || 0;
            var failed = resp.failedCount || 0;
            if (created && !failed) {
              App.toast('已批量创建 ' + created + ' 个子项目', 'ok');
            } else if (created && failed) {
              var first = (resp.failed && resp.failed[0] && resp.failed[0].name) || '';
              App.toast('成功 ' + created + ' 个，失败 ' + failed + ' 个' + (first ? '（首个失败：' + first + '）' : ''), 'info');
            } else {
              var msg = (resp.failed && resp.failed[0] && resp.failed[0].error) || '全部创建失败';
              App.toast('批量创建失败：' + msg, 'error');
              okBtn.disabled = false;
              okBtn.textContent = '批量添加';
              return;
            }
            close();
            await this.loadList();
            this._activeId = parentId;
            return;
          }

          // ===== 单个添加（原逻辑） =====
          var name = document.getElementById('apvNewName').value.trim();
          if (!name) { App.toast('请填写项目名称', 'error'); return; }
          okBtn.disabled = true;
          var payload = { name: name };
          if (!isSub) {
            var mSel = document.getElementById('apvNewMaker');
            if (mSel && mSel.value) payload.makerId = mSel.value;
          }
          if (isSub) payload.parentId = parentId;
          await window.apiClient.createApproval(payload);
          App.toast(isSub ? '子项目文件夹已创建' : '项目文件夹已创建（暂未指派制作者）', 'ok');
          close();
          await this.loadList();
          if (isSub) this._activeId = parentId;
        } catch (e) {
          App.toast('创建失败: ' + e.message, 'error');
          okBtn.disabled = false;
          okBtn.textContent = batchMode ? '批量添加' : (isSub ? '添加' : '创建项目');
        }
      }.bind(this));
    },

    /* ---------- 行内四操作：制作者 / 任务状态 / 审批备注 / 附件，各自独立弹窗 ---------- */
    // 通用弹窗骨架；opts: {id,width,title,body,actions,onMount,onClose}
    modalShell: function (opts) {
      var mask = document.createElement('div');
      mask.id = opts.id;
      mask.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.72);';
      mask.innerHTML =
        '<div style="width:' + (opts.width || 460) + 'px;max-width:94vw;max-height:88vh;overflow:auto;' +
          'background:#1a1d21;border:1px solid rgba(255,255,255,.12);border-top:5px solid #fff44f;' +
          'box-shadow:10px 10px 0 #050607;padding:22px;color:#f6f7f3;">' +
          '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">' +
            '<h3 style="margin:0;font-size:16px;">' + opts.title + '</h3>' +
            '<button class="btn btn-xs" data-close>✕ 关闭</button>' +
          '</div>' +
          opts.body +
          '<div style="display:flex;justify-content:flex-end;gap:10px;margin-top:18px;">' +
            '<button class="btn btn-sm" data-close>关闭</button>' + (opts.actions || '') +
          '</div>' +
        '</div>';
      document.body.appendChild(mask);
      var closed = false;
      var close = function () { if (closed) return; closed = true; mask.remove(); if (opts.onClose) opts.onClose(); };
      mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
      mask.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', close); });
      if (opts.onMount) opts.onMount(close);
      return mask;
    },

    findRec: function (id) {
      return this._list.find(function (x) { return x.id === id; }) || null;
    },

    readonlyHint: '<div style="margin-bottom:12px;padding:7px 10px;font-size:12px;color:#f5a623;' +
      'border:1px solid rgba(245,166,35,.4);border-radius:4px;">只读模式：项目信息由主管 / 创建者维护</div>',

    readonlyReviewHint: '<div style="margin-bottom:12px;padding:7px 10px;font-size:12px;color:#f5a623;' +
      'border:1px solid rgba(245,166,35,.4);border-radius:4px;">只读模式：编辑审批备注需要管理员在账号管理中授予「项目审核」权限</div>',

    readonlyApproveHint: '<div style="margin-bottom:12px;padding:7px 10px;font-size:12px;color:#f5a623;' +
      'border:1px solid rgba(245,166,35,.4);border-radius:4px;">只读模式：修改任务状态（通过 / 驳回）需要管理员在账号管理中授予「项目审批」权限</div>',

    // ① 制作者列：指派 / 改派
    openMakerModal: function (id) {
      var rec = this.findRec(id);
      if (!rec) { App.toast('项目不存在，请刷新列表', 'error'); return; }
      var manageable = this.canManage(rec);
      this.modalShell({
        id: 'apvMakerMask',
        width: 440,
        title: '指派制作者',
        body:
          '<p style="margin:0 0 12px;font-size:13px;color:#c9ccd2;">项目：<strong style="color:#fff;">' + App.esc(rec.name) + '</strong></p>' +
          (manageable ? '' : this.readonlyHint) +
          '<label style="display:block;font-size:12px;color:#9b9fa5;margin-bottom:4px;">制作者（选填，可留空待派）</label>' +
          '<select id="apvMaker" class="input" style="width:100%;' + CSS.input + '"' + (manageable ? '' : ' disabled') + '>' +
            this.makerOptions(rec.makerId) + '</select>',
        actions: manageable
          ? '<button class="btn btn-sm" style="background:#fff44f;color:#0a0b0d;font-weight:700;" id="apvMakerSave">保存指派</button>'
          : '',
        onMount: function (close) {
          if (!manageable) return;
          document.getElementById('apvMakerSave').addEventListener('click', async function () {
            var btn = document.getElementById('apvMakerSave');
            var makerId = document.getElementById('apvMaker').value;
            btn.disabled = true;
            try {
              await window.apiClient.updateApproval(rec.id, { makerId: makerId });
              App.toast(makerId ? '制作者已更新，已通知对方' : '已取消指派', 'ok');
              close();
              await this.loadList();
            } catch (e) {
              App.toast('保存失败: ' + e.message, 'error');
              btn.disabled = false;
            }
          }.bind(this));
        }.bind(this)
      });
    },

    // ② 任务状态列：审批（待审 / 通过 / 驳回）
    openStatusModal: function (id) {
      var rec = this.findRec(id);
      if (!rec) { App.toast('项目不存在，请刷新列表', 'error'); return; }
      var reviewable = this.canReview(rec);
      this._pickedStatus = rec.status || 'pending';
      this.modalShell({
        id: 'apvStatusMask',
        width: 440,
        title: '任务状态 / 审批',
        body:
          '<p style="margin:0 0 12px;font-size:13px;color:#c9ccd2;">项目：<strong style="color:#fff;">' + App.esc(rec.name) + '</strong></p>' +
          (reviewable ? '' : this.readonlyApproveHint) +
          '<label style="display:block;font-size:12px;color:#9b9fa5;margin-bottom:6px;">当前状态</label>' +
          (reviewable
            ? '<div id="apvStatusBtns" style="display:flex;gap:8px;"></div>'
            : '<div>' + this.statusBadge(rec.status) + '</div>') +
          (reviewable
            ? '<p style="margin:10px 0 0;font-size:12px;color:#9b9fa5;">选择后点「保存审批」，结果会实时通知被指派的制作者</p>'
            : ''),
        actions: reviewable
          ? '<button class="btn btn-sm" style="background:#fff44f;color:#0a0b0d;font-weight:700;" id="apvStatusSave">保存审批</button>'
          : '',
        onMount: function (close) {
          if (!reviewable) return;
          this.renderStatusBtns();
          document.getElementById('apvStatusSave').addEventListener('click', async function () {
            var btn = document.getElementById('apvStatusSave');
            btn.disabled = true;
            try {
              await window.apiClient.updateApproval(rec.id, { status: this._pickedStatus });
              App.toast('审批结果已保存', 'ok');
              close();
              await this.loadList();
            } catch (e) {
              App.toast('保存失败: ' + e.message, 'error');
              btn.disabled = false;
            }
          }.bind(this));
        }.bind(this)
      });
    },

    // ③ 审批备注列：编辑备注（需「项目审核」权限；管理员/创建者同样可编辑）
    openNoteModal: function (id) {
      var rec = this.findRec(id);
      if (!rec) { App.toast('项目不存在，请刷新列表', 'error'); return; }
      var reviewable = this.canEditNote(rec);
      this.modalShell({
        id: 'apvNoteMask',
        width: 540,
        title: '审批备注',
        body:
          '<p style="margin:0 0 12px;font-size:13px;color:#c9ccd2;">项目：<strong style="color:#fff;">' + App.esc(rec.name) + '</strong></p>' +
          (reviewable ? '' : this.readonlyReviewHint) +
          '<textarea id="apvNote" class="input" rows="7" placeholder="审批意见 / 修改建议…（制作者也可在此看到）" ' +
            'style="width:100%;resize:vertical;' + CSS.input + '"' + (reviewable ? '' : ' disabled') + '>' +
            App.esc(rec.reviewNote || '') + '</textarea>',
        actions: reviewable
          ? '<button class="btn btn-sm" style="background:#fff44f;color:#0a0b0d;font-weight:700;" id="apvNoteSave">保存备注</button>'
          : '',
        onMount: function (close) {
          if (!reviewable) return;
          setTimeout(function () { var t = document.getElementById('apvNote'); if (t) t.focus(); }, 40);
          document.getElementById('apvNoteSave').addEventListener('click', async function () {
            var btn = document.getElementById('apvNoteSave');
            var val = document.getElementById('apvNote').value;
            btn.disabled = true;
            try {
              await window.apiClient.updateApproval(rec.id, { reviewNote: val });
              App.toast('审批备注已保存', 'ok');
              close();
              await this.loadList();
            } catch (e) {
              App.toast('保存失败: ' + e.message, 'error');
              btn.disabled = false;
            }
          }.bind(this));
        }.bind(this)
      });
    },

    // ④ 附件列：查看 / 预览 / 下载 / 上传
    openFilesModal: function (id) {
      var rec = this.findRec(id);
      if (!rec) { App.toast('项目不存在，请刷新列表', 'error'); return; }
      this._detail = rec;
      var uploadable = this.canUpload(rec);
      var makerOnly = uploadable && !this.canManage(rec);
      var hint = '';
      if (makerOnly) {
        hint = '<div style="margin-bottom:12px;padding:7px 10px;font-size:12px;color:#fff44f;border:1px solid rgba(255,244,79,.4);border-radius:4px;">你是该项目的制作者：可上传 / 删除附件</div>';
      } else if (!uploadable) {
        hint = this.readonlyHint;
      }
      this.modalShell({
        id: 'apvFilesMask',
        width: 720,
        title: '项目附件',
        body:
          '<p style="margin:0 0 12px;font-size:13px;color:#c9ccd2;">项目：<strong style="color:#fff;">' + App.esc(rec.name) + '</strong></p>' +
          hint +
          '<div style="margin-bottom:12px;">' +
            '<label style="display:block;font-size:12px;color:#9b9fa5;margin-bottom:4px;">项目文件夹（上传的文件直接存入该目录）</label>' +
            '<div style="display:flex;gap:8px;align-items:center;">' +
              '<span id="apvFolderPath" style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;' + CSS.mono + '"></span>' +
              '<button class="btn btn-xs" id="apvOpenFolder" style="white-space:nowrap;">打开目录</button>' +
            '</div>' +
          '</div>' +
          '<div style="margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;">' +
            '<label style="font-size:12px;color:#9b9fa5;">附件文件（视频 / 音频 / 图片 / 文档）</label>' +
            (uploadable ? '<button class="btn btn-xs" id="apvUploadBtn">＋ 上传文件</button>' : '') +
            '<input type="file" id="apvFileInput" multiple style="display:none;">' +
          '</div>' +
          '<div id="apvFiles" style="border:1px solid rgba(255,255,255,.1);border-radius:4px;padding:10px;min-height:70px;"></div>',
        onMount: function () {
          this.renderFolderPath();
          document.getElementById('apvOpenFolder').addEventListener('click', function () { this.openFolder(); }.bind(this));
          this.renderFiles();
          if (uploadable) {
            var input = document.getElementById('apvFileInput');
            document.getElementById('apvUploadBtn').addEventListener('click', function () { input.click(); });
            input.addEventListener('change', function () { this.uploadFiles(input.files, input); }.bind(this));
          }
        }.bind(this),
        onClose: function () { this._detail = null; }.bind(this)
      });
    },

    pickStatus: function (s) { this._pickedStatus = s; this.renderStatusBtns(); },

    renderFolderPath: function () {
      var el = document.getElementById('apvFolderPath');
      if (!el || !this._detail) return;
      var p = this._detail.projectPath || '';
      el.textContent = p || '创建/上传后自动生成';
      el.title = p || '';
      var btn = document.getElementById('apvOpenFolder');
      if (btn) btn.style.opacity = (window.apiClient && window.apiClient.mode === 'server') ? '1' : '.5';
    },

    async openFolder() {
      var rec = this._detail;
      if (!rec) return;
      try {
        var r = await window.apiClient.openApprovalFolder(rec.id);
        if (r && r.path) { rec.projectPath = r.path; this.renderFolderPath(); }
      } catch (e) { App.toast('打开目录失败: ' + e.message, 'error'); }
    },

    renderStatusBtns: function () {
      var box = document.getElementById('apvStatusBtns');
      if (!box) return;
      var self = this;
      box.innerHTML = Object.keys(STATUS).map(function (k) {
        var st = STATUS[k];
        var on = self._pickedStatus === k;
        return '<button class="btn btn-xs" onclick="Approval.pickStatus(\'' + k + '\')" style="' +
          (on ? 'background:' + st.bg + ';color:' + st.color + ';border-color:' + st.border + ';font-weight:700;'
              : 'background:transparent;color:#9b9fa5;') + '">' + st.label + '</button>';
      }).join('');
    },

    fmtSize: function (n) {
      if (n == null) return '';
      if (n < 1024) return n + ' B';
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
      return (n / 1024 / 1024).toFixed(1) + ' MB';
    },

    fileSrc: function (f) {
      var rec = this._detail;
      return f.dataUrl || window.apiClient.approvalFileUrl(rec.id, f.id);
    },

    renderFiles: function () {
      var box = document.getElementById('apvFiles');
      if (!box || !this._detail) return;
      var rec = this._detail;
      var files = rec.files || [];
      if (this._uploading > 0) {
        box.innerHTML = '<div style="color:#9b9fa5;padding:14px;font-size:13px;">正在上传 ' + this._uploading + ' 个文件，请勿关闭窗口…</div>';
        return;
      }
      if (!files.length) {
        box.innerHTML = '<div style="color:#9b9fa5;padding:14px;font-size:13px;">' +
          (this.canUpload(rec) ? '暂无附件，点击右上角「＋ 上传文件」提交成片' : '暂无附件') + '</div>';
        return;
      }
      var uploadable = this.canUpload(rec);
      box.innerHTML = files.map(function (f) {
        var src = this.fileSrc(f);
        var preview = '';
        if ((f.type || '').indexOf('video/') === 0) {
          preview = '<video controls preload="metadata" src="' + App.esc(src) + '" style="width:240px;max-width:46%;border-radius:4px;background:#000;vertical-align:middle;"></video>';
        } else if ((f.type || '').indexOf('audio/') === 0) {
          preview = '<audio controls src="' + App.esc(src) + '" style="width:300px;max-width:60%;vertical-align:middle;"></audio>';
        } else if ((f.type || '').indexOf('image/') === 0) {
          preview = '<img src="' + App.esc(src) + '" style="max-width:120px;max-height:80px;border-radius:4px;vertical-align:middle;">';
        } else {
          preview = '<span style="font-size:26px;">📄</span>';
        }
        var dl = '<a href="' + App.esc(src) + '" download="' + App.esc(f.name) + '" class="btn btn-xs" style="margin-left:8px;">下载</a>';
        var del = uploadable ? ' <button class="btn btn-xs btn-red" style="margin-left:6px;" onclick="Approval.removeFile(\'' + f.id + '\')">删除</button>' : '';
        var time = f.uploadedAt ? String(f.uploadedAt).replace('T', ' ').slice(0, 19) : '';
        return '<div style="display:flex;align-items:center;gap:12px;padding:8px 4px;border-bottom:1px solid rgba(255,255,255,.07);">' +
          preview +
          '<div style="flex:1;min-width:0;">' +
            '<div style="font-weight:600;word-break:break-all;color:#f6f7f3;">' + App.esc(f.name) + '</div>' +
            '<small style="color:#9b9fa5;">' + this.fmtSize(f.size) + (time ? ' · ' + time : '') + '</small>' +
          '</div>' +
          '<div style="white-space:nowrap;">' + dl + del + '</div>' +
        '</div>';
      }.bind(this)).join('');
    },

    async uploadFiles(fileList, inputEl) {
      var rec = this._detail;
      var files = Array.prototype.slice.call(fileList || []);
      if (!rec || !files.length) return;
      if (!this.canUpload(rec)) { App.toast('你没有上传该项目附件的权限', 'error'); return; }
      inputEl.value = '';
      this._uploading = files.length;
      this.renderFiles();
      var ok = 0;
      for (var i = 0; i < files.length; i++) {
        try {
          var r = await window.apiClient.uploadApprovalFile(rec.id, files[i]);
          if (r && r.approval && r.approval.files) {
            rec.files = r.approval.files;
            if (r.approval.projectPath) rec.projectPath = r.approval.projectPath;
          }
          else if (r && r.file) rec.files = (rec.files || []).concat([r.file]);
          if (rec.projectPath) this.renderFolderPath();
          ok++;
        } catch (e) { App.toast('「' + files[i].name + '」上传失败: ' + e.message, 'error'); }
        this._uploading--;
        this.renderFiles();
      }
      if (ok) { App.toast('已上传 ' + ok + ' 个文件', 'ok'); this.loadList(); }
    },

    async removeFile(fileId) {
      var rec = this._detail;
      if (!rec || !confirm('确定删除该附件？')) return;
      if (!this.canUpload(rec)) { App.toast('你没有删除该附件的权限', 'error'); return; }
      try {
        var r = await window.apiClient.deleteApprovalFile(rec.id, fileId);
        if (r && r.approval) rec.files = r.approval.files;
        else rec.files = (rec.files || []).filter(function (f) { return f.id !== fileId; });
        App.toast('附件已删除', 'ok');
        this.renderFiles();
        this.loadList();
      } catch (e) { App.toast('删除失败: ' + e.message, 'error'); }
    },

    async remove(id) {
      var rec = this.findRec(id);
      if (!rec) return;
      var subCount = this._list.filter(function (x) { return x.parentId === id; }).length;
      var msg = '确定删除「' + (rec.name || '该项目') + '」？\n注意：磁盘上的项目文件夹及已上传文件会保留，不会被删除。';
      if (subCount > 0) msg += '\n\n该项目下有 ' + subCount + ' 个子项目 / 任务，会一并删除。';
      if (!confirm(msg)) return;
      try {
        // 级联删除子项目
        for (var i = 0; i < subCount; i++) {
          var sub = this._list.find(function (x) { return x.parentId === id; });
          if (sub) await window.apiClient.deleteApproval(sub.id);
        }
        await window.apiClient.deleteApproval(id);
        App.toast('已删除' + (subCount ? '（含 ' + subCount + ' 个子项目）' : ''), 'ok');
        // 删根项目 → 退回卡片列表；删子项目 → 留在父项目详情视图
        if (!rec.parentId) {
          this._activeId = null;
          await this.loadList();
        } else {
          // 子项目删除后，重新定位父项目并刷新
          var parentId = rec.parentId;
          this._activeId = parentId;
          await this.loadList();
        }
      } catch (e) { App.toast('删除失败: ' + e.message, 'error'); }
    },

    // 导出全部项目信息为表格（xlsx）；仅信息与附件文件名清单，不含上传的文件本体
    async exportXlsx() {
      if (!window.apiClient) { App.toast('API 不可用', 'error'); return; }
      if (!window.apiClient.isLoggedIn()) { App.toast('请先登录后再导出', 'error'); return; }
      if (!confirm(
        '确定导出项目信息表格吗？\n\n' +
        '表格包含：项目名称、制作者、任务状态、审批备注、附件文件名清单、项目文件夹路径、创建时间等全部项目信息。\n\n' +
        '请注意：上传的文件本体不会进入 xlsx 表格，表格中仅列出文件名。\n\n是否继续下载？')) return;
      try {
        var r = await window.apiClient.exportApprovals();
        if (!r || !r.blob) throw new Error('导出内容为空');
        var now = new Date();
        var pad = function (n) { return String(n).padStart(2, '0'); };
        var stamp = '' + now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate()) +
          '-' + pad(now.getHours()) + pad(now.getMinutes());
        var url = URL.createObjectURL(r.blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = '项目审批台账-' + stamp + '.' + (r.ext || 'xlsx');
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
        App.toast(r.ext === 'csv'
          ? '已导出 CSV（本地模式，仅信息不含文件本体）'
          : '台账已导出（仅项目信息，不含文件本体）', 'ok');
      } catch (e) {
        App.toast('导出失败: ' + e.message, 'error');
      }
    }
  };

  // 其他机器改动时：无论当前停留在哪个页面都静默检查，给被指派人实时提示
  document.addEventListener('DOMContentLoaded', function () {
    if (window.apiClient && window.apiClient.on) {
      window.apiClient.on('approval:changed', function () {
        Approval.fetchInBackground();
      });
    }
  });

  window.Approval = Approval;
})();

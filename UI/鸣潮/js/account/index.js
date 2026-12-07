const Account = {
  async render() {
    // 检查 apiClient 是否存在
    if (!window.apiClient) {
      document.getElementById('userTableBody').innerHTML = '<tr><td colspan="7" class="empty-tip">系统加载中，请稍候...</td></tr>';
      return;
    }

    // 检查是否登录
    if (!window.apiClient.isLoggedIn()) {
      document.getElementById('userTableBody').innerHTML = '<tr><td colspan="7" class="empty-tip">请先登录</td></tr>';
      return;
    }

    const user = window.apiClient.getCurrentUser();
    
    // 管理员显示创建用户按钮
    const createBtn = document.getElementById('createUserBtn');
    if (createBtn) {
      createBtn.style.display = user.role === 'admin' ? 'inline-block' : 'none';
    }
    
    // 部门管理区：仅服务器模式 + 管理员可见
    const deptSection = document.getElementById('deptManageSection');
    if (deptSection) {
      const isServer = window.apiClient.mode === 'server';
      deptSection.style.display = (isServer && user.role === 'admin') ? '' : 'none';
      if (isServer && user.role === 'admin') this.loadDepartments();
    }

    // 数据中心控制面板：仅 admin 可见（超级用户启动子进程）
    if (user.role === 'admin') {
      this.renderDcControlPanel();
    }

    // 加载用户列表
    await this.loadUsers();
  },

  /* ---------- 数据中心子进程控制面板（仅 admin 可见） ---------- */
  async renderDcControlPanel() {
    let panel = document.getElementById('dcControlPanel');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'dcControlPanel';
      panel.style.cssText = 'margin:12px 0;padding:12px;background:#1a1d21;border:1px solid #3a3a3a;border-radius:6px;';
      const deptSection = document.getElementById('deptManageSection');
      if (deptSection && deptSection.parentNode) {
        deptSection.parentNode.insertBefore(panel, deptSection);
      } else {
        document.querySelector('.main-content,.content')?.appendChild(panel);
      }
    }
    panel.innerHTML = '<div style="color:#9aa4ad;font-size:13px;">数据中心状态检查中…</div>';
    try {
      const st = await window.electronAPI.server.getChildStatus();
      if (st && st.running) {
        panel.innerHTML =
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">' +
            '<div style="color:#5fb96a;font-size:14px;">🖥 数据中心运行中 · 端口 ' + (st.port || 8899) + (st.external ? ' · <span style="color:#b8860b;">外部实例</span>' : '') + '</div>' +
            '<div style="display:flex;gap:8px;">' +
              '<button class="btn" style="padding:6px 14px;font-size:13px;background:#3a3a3a;color:#e0e0e0;border:1px solid #555;" onclick="Account.showDcInfo()">详情</button>' +
              '<button class="btn" style="padding:6px 14px;font-size:13px;background:#ff4d4f;color:#fff;" onclick="Account.confirmStopDc()">停止</button>' +
            '</div>' +
          '</div>';
      } else {
        panel.innerHTML =
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">' +
            '<div style="color:#b8860b;font-size:14px;">数据中心未运行 · 同事无法连接本机</div>' +
            '<button class="btn" style="padding:6px 14px;font-size:13px;background:#f5a623;color:#000;" onclick="Account.startDc()">🖥 启动数据中心</button>' +
          '</div>';
      }
    } catch (e) {
      panel.innerHTML = '<div style="color:#ff4d4f;font-size:13px;">状态查询失败：' + (e.message || '') + '</div>';
    }
  },

  async startDc() {
    if (!window.electronAPI || !window.electronAPI.server || !window.electronAPI.server.startChild) {
      alert('当前环境不支持启动数据中心');
      return;
    }
    try {
      const r = await window.electronAPI.server.startChild();
      if (r.ok) {
        if (r.alreadyRunning) alert('数据中心已在运行（可能是独立数据中心.exe）');
        else alert('数据中心已启动，同事可通过本机 IP:8899 连接');
      } else {
        alert('启动失败：' + (r.error || '未知错误'));
      }
      // 重新检测模式并刷新面板
      try { await window.apiClient.detectMode(); } catch (e) {}
      this.renderDcControlPanel();
    } catch (e) {
      alert('启动异常：' + e.message);
    }
  },

  async confirmStopDc() {
    if (!confirm('确定停止数据中心？所有同事将断开连接。')) return;
    try {
      const r = await window.electronAPI.server.stopChild();
      if (!r.ok) alert('停止失败：' + (r.error || '未知错误'));
      try { await window.apiClient.detectMode(); } catch (e) {}
      this.renderDcControlPanel();
    } catch (e) {
      alert('停止异常：' + e.message);
    }
  },

  async showDcInfo() {
    try {
      const info = await window.electronAPI.server.getChildInfo();
      if (!info.running) { alert('数据中心未运行'); return; }
      const ipList = (info.ips || []).join(', ') || '127.0.0.1';
      const users = (info.onlineUsers || []).map(u => u.displayName || u.username).join('、') || '无';
      alert(
        '数据中心详情\n' +
        '━━━━━━━━━━━━━━━━\n' +
        '端口：' + (info.port || 8899) + '\n' +
        '在线人数：' + (info.onlineCount || 0) + '\n' +
        '在线用户：' + users + '\n' +
        '本机 IP：' + ipList + '\n' +
        '同事连接地址：' + (info.ips && info.ips[0] ? info.ips[0] : '127.0.0.1') + ':' + (info.port || 8899) + '\n' +
        'PID：' + (info.pid || '外部实例')
      );
    } catch (e) {
      alert('详情查询失败：' + e.message);
    }
  },

  async loadDepartments() {
    const tbody = document.getElementById('deptTableBody');
    if (!tbody) return;
    try {
      const r = await window.apiClient.getDepartments();
      this._cachedDepartments = r.departments || [];
      if (!this._cachedDepartments.length) {
        tbody.innerHTML = '<tr><td colspan="3" class="empty-tip">暂无部门，点击「新增部门」创建</td></tr>';
        return;
      }
      tbody.innerHTML = this._cachedDepartments.map((d) => `
        <tr>
          <td><strong>${escapeHtml(d.name)}</strong></td>
          <td>${d.member_count || 0}</td>
          <td>
            <button class="btn btn-xs" onclick="Account.renameDepartment('${d.id}', '${escapeHtml(d.name)}')">改名</button>
            <button class="btn btn-xs btn-red" onclick="Account.deleteDepartment('${d.id}', '${escapeHtml(d.name)}')">删除</button>
          </td>
        </tr>`).join('');
    } catch (e) {
      tbody.innerHTML = '<tr><td colspan="3" class="empty-tip">加载失败: ' + escapeHtml(e.message) +
        ' <button class="btn btn-xs" onclick="Account.reconnect()">重新连接</button></td></tr>';
    }
  },

  toggleDeptCreate() {
    const row = document.getElementById('deptCreateRow');
    if (row) row.style.display = row.style.display === 'none' ? '' : 'none';
  },

  async createDepartment() {
    const name = document.getElementById('newDeptName').value.trim();
    if (!name) { App.toast('请输入部门名称', 'error'); return; }
    try {
      await window.apiClient.createDepartment(name, false);
      document.getElementById('newDeptName').value = '';
      App.toast('部门已创建', 'ok');
      this.loadDepartments();
    } catch (e) {
      App.toast('创建失败: ' + e.message, 'error');
    }
  },

  async renameDepartment(id, oldName) {
    const name = prompt('修改部门名称', oldName);
    if (!name || name === oldName) return;
    try {
      await window.apiClient.updateDepartment(id, { name: name.trim() });
      App.toast('部门已改名', 'ok');
      this.loadDepartments();
      this.loadUsers();
    } catch (e) {
      App.toast('改名失败: ' + e.message, 'error');
    }
  },

  async deleteDepartment(id, name) {
    if (!confirm('确定删除部门「' + name + '」？成员与排期将变为未分配部门。')) return;
    try {
      await window.apiClient.deleteDepartment(id);
      App.toast('部门已删除', 'ok');
      this.loadDepartments();
      this.loadUsers();
    } catch (e) {
      App.toast('删除失败: ' + e.message, 'error');
    }
  },

  async fillDepartmentSelect(sel, selectedId) {
    if (!sel) return;
    try {
      if (!this._cachedDepartments || !this._cachedDepartments.length) {
        const r = await window.apiClient.getDepartments();
        this._cachedDepartments = r.departments || [];
      }
    } catch (e) {}
    const deps = this._cachedDepartments || [];
    sel.innerHTML = '<option value="">未分配部门</option>' + deps.map((d) =>
      `<option value="${escapeHtml(d.id)}" ${d.id === selectedId ? 'selected' : ''}>${escapeHtml(d.name)}</option>`).join('');
  },

  async loadUsers() {
    const tableBody = document.getElementById('userTableBody');
    if (!tableBody) return;
    
    try {
      const data = await window.apiClient.getUsers();
      this._cachedUsers = data.users || [];
      
      if (!data.users || data.users.length === 0) {
        tableBody.innerHTML = '<tr><td colspan="7" class="empty-tip">暂无用户</td></tr>';
        document.getElementById('userTotal').textContent = '0';
        return;
      }

      const currentUser = window.apiClient.getCurrentUser();
      const isAdmin = !!(currentUser && currentUser.role === 'admin');

      tableBody.innerHTML = data.users.map((u, index) => {
        const isCurrentUser = currentUser && u.id === currentUser.id;
        const rowClass = isCurrentUser ? 'current-user' : '';
        const safeId = escapeHtml(u.id);
        const canSchedule = Number(u.can_edit_schedule) === 1;
        const canReview = Number(u.can_review) === 1;
        const canApprove = Number(u.can_approve) === 1;
        const mustPwd = Number(u.must_change_password || 0);
        // 非管理员看到的权限位只读（任何修改服务端也会拒绝）
        const permDisabled = isAdmin ? '' : 'disabled style="opacity:.55;"';
        const permCell = u.role === 'admin'
          ? '<small style="opacity:.55;">全部权限</small>'
          : '<div style="display:flex;flex-direction:column;gap:4px;font-size:12px;">' +
              '<label title="可编辑共享排期（甘特图）" style="display:flex;align-items:center;gap:4px;cursor:' + (isAdmin ? 'pointer' : 'default') + ';white-space:nowrap;">' +
                `<input type="checkbox" ${canSchedule ? 'checked' : ''} ${permDisabled} onchange="Account.togglePerm('${safeId}','canEditSchedule',this.checked)">` +
                '可编辑排期</label>' +
              '<label title="项目审核：可填写 / 编辑审批备注（审核意见、修改建议）" style="display:flex;align-items:center;gap:4px;cursor:' + (isAdmin ? 'pointer' : 'default') + ';white-space:nowrap;">' +
                `<input type="checkbox" ${canReview ? 'checked' : ''} ${permDisabled} onchange="Account.togglePerm('${safeId}','canReview',this.checked)">` +
                '项目审核</label>' +
              '<label title="项目审批：可修改任务状态（通过 / 驳回）" style="display:flex;align-items:center;gap:4px;cursor:' + (isAdmin ? 'pointer' : 'default') + ';white-space:nowrap;">' +
                `<input type="checkbox" ${canApprove ? 'checked' : ''} ${permDisabled} onchange="Account.togglePerm('${safeId}','canApprove',this.checked)">` +
                '项目审批</label>' +
            '</div>';

        // 操作列：管理员可编辑/重置任何人（不可删自己）；成员只能修改自己的密码
        let ops;
        if (isAdmin) {
          ops = '<button class="btn btn-xs" onclick="Account.editUser(\'' + safeId + '\')">编辑</button>' +
            (!isCurrentUser ? '<button class="btn btn-xs btn-red" onclick="Account.deleteUser(\'' + safeId + '\', \'' + escapeHtml(u.username) + '\')">删除</button>' : '');
        } else if (isCurrentUser) {
          ops = '<button class="btn btn-xs" onclick="Account.showChangePwd()">修改我的密码</button>';
        } else {
          ops = '<small style="opacity:.4;">—</small>';
        }

        const pwdBadge = mustPwd === 1
          ? '<br><small style="color:#ff8a8a;">待改初始密码</small>'
          : mustPwd === 2
            ? '<br><small style="color:#d98e04;">建议修改密码</small>'
            : '';

        return `
        <tr class="${rowClass}">
          <td><strong>${escapeHtml(u.username)}</strong>${u.display_name ? `<br><small style="opacity:.6;">${escapeHtml(u.display_name)}</small>` : ''}${pwdBadge}</td>
          <td><span class="role-tag ${u.role}">${u.role === 'admin' ? '超级管理员' : '成员'}</span></td>
          <td>${u.department_name ? `<span class="dep-tag">${escapeHtml(u.department_name)}</span>` : '<small style="opacity:.5;">未分配</small>'}</td>
          <td>${permCell}</td>
          <td><span class="status-tag enabled">启用</span></td>
          <td>${u.created_at ? u.created_at.slice(0, 19).replace('T', ' ') : '-'}</td>
          <td>${ops}</td>
        </tr>`;
      }).join('');
      
      // 更新统计
      document.getElementById('userTotal').textContent = data.users.length;
      
    } catch (e) {
      console.error('加载用户列表失败:', e);
      tableBody.innerHTML = '<tr><td colspan="7" class="empty-tip">加载失败: ' + escapeHtml(e.message) +
        ' <button class="btn btn-xs" onclick="Account.reconnect()">重新连接</button></td></tr>';
    }
  },

  // 行内直接授予 / 撤销用户权限：canEditSchedule（可编辑排期）/ canReview（项目审核）/ canApprove（项目审批）
  async togglePerm(id, key, checked) {
    try {
      await window.apiClient.request('PUT', '/users/' + id + '/permissions', { [key]: checked });
      App.toast('权限已更新', 'ok');
      const me = window.apiClient.getCurrentUser();
      if (me && me.id === id && (key === 'canEditSchedule' || key === 'canReview' || key === 'canApprove')) {
        // 自身权限变化时刷新登录态，避免本次会话内权限判断滞后
        try { await this.loadUsers(); } catch (e2) {}
      }
    } catch (e) {
      App.toast('权限更新失败: ' + e.message, 'error');
      this.loadUsers();
    }
  },

  // 角色变化时联动权限勾选：管理员隐式拥有全部权限（勾选并禁用）
  // clearOnMember=true 用于下拉 change 事件：降级为成员时清空待授（与服务端降权清空一致）
  syncPermInputs(clearOnMember) {
    const pairs = [
      ['newRole', 'newCanSchedule', 'newCanReview', 'newCanApprove'],
      ['editRole', 'editCanSchedule', 'editCanReview', 'editCanApprove']
    ];
    pairs.forEach(([roleId, schedId, reviewId, approveId]) => {
      const roleEl = document.getElementById(roleId);
      const schedEl = document.getElementById(schedId);
      const reviewEl = document.getElementById(reviewId);
      const approveEl = document.getElementById(approveId);
      if (!roleEl || !schedEl || !reviewEl || !approveEl) return;
      const isAdmin = roleEl.value === 'admin';
      [schedEl, reviewEl, approveEl].forEach((el) => {
        el.disabled = isAdmin;
        if (isAdmin) {
          el.checked = true;
        } else if (clearOnMember) {
          el.checked = false;
        }
      });
    });
  },

  // mode: 'normal' 普通入口 | 'force' 强制（初始/重置密码，无取消） | 'remind' 提醒（弱口令，可稍后）
  _pwdMode: 'normal',
  showChangePwd(mode) {
    this._pwdMode = mode || 'normal';
    const modal = document.getElementById('changePwdModal');
    modal.classList.remove('hidden');
    document.getElementById('cpOld').value = '';
    document.getElementById('cpNew').value = '';
    document.getElementById('cpNew2').value = '';

    // 标题/提示按模式动态注入（不改各主题 HTML）
    let h = modal.querySelector('h3');
    if (!h) h = modal.querySelector('.modal').insertBefore(document.createElement('h3'), modal.querySelector('.modal').firstChild);
    let banner = document.getElementById('cpBanner');
    if (!banner) {
      banner = document.createElement('p');
      banner.id = 'cpBanner';
      banner.style.cssText = 'font-size:12px;margin:-6px 0 12px;line-height:1.6;';
      h.parentNode.insertBefore(banner, h.nextSibling);
    }
    const cancel = document.getElementById('changePwdCancel');
    if (this._pwdMode === 'force') {
      h.textContent = '请先修改密码';
      banner.style.color = '#ff8a8a';
      banner.textContent = '当前为初始/临时密码，必须修改后才能继续使用。修改后其他已登录设备需要重新登录。';
      if (cancel) cancel.style.display = 'none';
    } else if (this._pwdMode === 'remind') {
      h.textContent = '建议修改密码';
      banner.style.color = '#d98e04';
      banner.textContent = '你的密码仍是默认/弱口令，建议尽快修改（至少 6 位）。';
      if (cancel) { cancel.style.display = ''; cancel.textContent = '稍后修改'; }
    } else {
      h.textContent = '修改密码';
      banner.textContent = '';
      if (cancel) { cancel.style.display = ''; cancel.textContent = '取消'; }
    }
    setTimeout(function () { const el = document.getElementById('cpOld'); if (el) el.focus(); }, 50);
  },

  hideChangePwd() {
    document.getElementById('changePwdModal').classList.add('hidden');
    this._pwdMode = 'normal';
  },

  async changePwd() {
    const oldPwd = document.getElementById('cpOld').value;
    const newPwd = document.getElementById('cpNew').value;
    const newPwd2 = document.getElementById('cpNew2').value;
    if (!oldPwd || !newPwd) { App.toast('请填写当前密码和新密码', 'error'); return; }
    if (newPwd.length < 6) { App.toast('新密码长度至少6位', 'error'); return; }
    if (newPwd !== newPwd2) { App.toast('两次输入的新密码不一致', 'error'); return; }
    if (newPwd === oldPwd) { App.toast('新密码不能与原密码相同', 'error'); return; }
    try {
      await window.apiClient.changePassword(oldPwd, newPwd);
      App.toast('密码已修改', 'ok');
      this.hideChangePwd();
    } catch (e) {
      App.toast('修改失败: ' + e.message, 'error');
    }
  },

  /* ---------- 登录后改密门禁：1=强制 2=提醒（每次登录会话提醒一次） ---------- */
  startPasswordGate() {
    if (this._pwdGateTimer) return;
    let tries = 0;
    this._pwdGateTimer = setInterval(() => {
      tries++;
      const boot = document.getElementById('bootSequence');
      const bootVisible = boot && boot.style.display !== 'none' && !boot.classList.contains('hidden');
      const modal = document.getElementById('changePwdModal');
      if (bootVisible || !modal || !modal.classList.contains('hidden')) return;
      clearInterval(this._pwdGateTimer);
      this._pwdGateTimer = null;
      if (tries > 60) return; // 最长等 90 秒
      const me = window.apiClient && window.apiClient.getCurrentUser();
      if (!me || window.apiClient.mode !== 'server') return;
      const flag = Number(me.mustChangePassword || 0);
      if (flag === 1) {
        this.showChangePwd('force');
      } else if (flag === 2) {
        const skipKey = 'pwd-remind-skip-' + me.id;
        if (!sessionStorage.getItem(skipKey)) this.showChangePwd('remind');
      }
    }, 1500);
  },

  // 提醒模式下"稍后修改"：本会话不再打扰
  skipPwdRemind() {
    const me = window.apiClient && window.apiClient.getCurrentUser();
    if (me) sessionStorage.setItem('pwd-remind-skip-' + me.id, '1');
    this.hideChangePwd();
  },

  showCreateModal() {
    document.getElementById('createUserModal').classList.remove('hidden');
    document.getElementById('newUsername').value = '';
    document.getElementById('newDisplayName').value = '';
    document.getElementById('newPassword').value = '';
    document.getElementById('newRole').value = 'member';
    document.getElementById('newCanSchedule').checked = false;
    document.getElementById('newCanReview').checked = false;
    document.getElementById('newCanApprove').checked = false;
    this.syncPermInputs(false);
    this.fillDepartmentSelect(document.getElementById('newDepartment'), '');
  },

  hideCreateModal() {
    document.getElementById('createUserModal').classList.add('hidden');
  },

  async createUser() {
    const username = document.getElementById('newUsername').value.trim();
    const displayName = document.getElementById('newDisplayName').value.trim();
    const password = document.getElementById('newPassword').value;
    const role = document.getElementById('newRole').value;
    const departmentId = document.getElementById('newDepartment') ? document.getElementById('newDepartment').value : '';
    const canEditSchedule = document.getElementById('newCanSchedule').checked;
    const canReview = document.getElementById('newCanReview').checked;
    const canApprove = document.getElementById('newCanApprove').checked;

    if (!username || !password) {
      App.toast('用户名和密码不能为空', 'error');
      return;
    }

    if (password.length < 6) {
      App.toast('密码长度至少6位', 'error');
      return;
    }

    try {
      await window.apiClient.request('POST', '/users/create', {
        username, password, displayName, role, departmentId, canEditSchedule, canReview, canApprove
      });
      App.toast('用户创建成功', 'ok');
      this.hideCreateModal();
      this.loadUsers();
      this.loadDepartments();
    } catch (e) {
      App.toast('创建失败: ' + e.message, 'error');
    }
  },

  async deleteUser(userId, username) {
    if (!confirm('确定要删除用户 "' + username + '" ？此操作不可撤销。')) return;
    
    try {
      await window.apiClient.request('DELETE', '/users/' + userId);
      App.toast('用户已删除', 'ok');
      this.loadUsers();
      this.loadDepartments();
    } catch (e) {
      App.toast('删除失败: ' + e.message, 'error');
    }
  },

  editUser(userId) {
    // 获取用户信息
    const users = this._cachedUsers || [];
    const user = users.find(u => u.id === userId);
    if (!user) {
      App.toast('用户不存在', 'error');
      return;
    }
    
    // 填充编辑弹窗
    document.getElementById('editUserId').value = userId;
    document.getElementById('editUsername').textContent = user.username;
    document.getElementById('editDisplayName').value = user.display_name || '';
    document.getElementById('editRole').value = user.role;
    document.getElementById('editNewPassword').value = '';
    document.getElementById('editCanSchedule').checked = Number(user.can_edit_schedule) === 1;
    document.getElementById('editCanReview').checked = Number(user.can_review) === 1;
    document.getElementById('editCanApprove').checked = Number(user.can_approve) === 1;
    this.syncPermInputs(false);
    this.fillDepartmentSelect(document.getElementById('editDepartment'), user.department_id || user.departmentId || '');

    // 显示弹窗
    document.getElementById('editUserModal').classList.remove('hidden');
  },

  hideEditModal() {
    document.getElementById('editUserModal').classList.add('hidden');
  },

  async saveEditUser() {
    const userId = document.getElementById('editUserId').value;
    const displayName = document.getElementById('editDisplayName').value.trim();
    const role = document.getElementById('editRole').value;
    const newPassword = document.getElementById('editNewPassword').value;
    const departmentId = document.getElementById('editDepartment') ? document.getElementById('editDepartment').value : '';
    const canEditSchedule = document.getElementById('editCanSchedule').checked;
    const canReview = document.getElementById('editCanReview').checked;
    const canApprove = document.getElementById('editCanApprove').checked;

    // 密码格式先校验，避免资料已更新而密码失败的部分成功
    if (newPassword && newPassword.length < 6) {
      App.toast('密码长度至少6位', 'error');
      return;
    }

    try {
      // 更新显示名称
      if (displayName) {
        await window.apiClient.request('PUT', '/users/' + userId + '/profile', { displayName });
      }

      // 更新角色（角色变更会重置权限位，必须先于权限更新）
      await window.apiClient.request('PUT', '/users/' + userId + '/role', { role });

      // 更新用户权限：可编辑排期 / 项目审核 / 项目审批
      await window.apiClient.request('PUT', '/users/' + userId + '/permissions', { canEditSchedule, canReview, canApprove });

      // 更新部门
      await window.apiClient.request('PUT', '/users/' + userId + '/department', { departmentId: departmentId || null });

      // 更新密码（填写了则设置为管理员输入的新密码，留空则不改）
      if (newPassword) {
        const pwdResp = await window.apiClient.request('PUT', '/users/' + userId + '/reset-password', { newPassword });
        App.toast('密码已重置为: ' + (pwdResp.newPassword || newPassword) + '，该账号下次登录需修改密码', 'ok');
      }

      App.toast('用户信息已更新', 'ok');
      this.hideEditModal();
      this.loadUsers();
      this.loadDepartments();
    } catch (e) {
      App.toast('更新失败: ' + e.message, 'error');
    }
  },

  // 重新连接：清除失效登录态并回到登录页（修复"用户不存在"导致的加载失败）
  async reconnect() {
    if (!confirm('重新连接将清除当前登录状态并返回登录页，确定继续？')) return;
    if (window.App && App.toast) App.toast('正在重新连接数据中心...', 'ok');
    await window.apiClient.reconnect();
  },

  logout() {
    if (confirm('确定退出登录？')) {
      window.apiClient.logout();
      window.location.href = './login.html';
    }
  }
};

function escapeHtml(text) {
  var d = document.createElement('div');
  d.textContent = text;
  return d.innerHTML;
}

document.addEventListener('DOMContentLoaded', function() {
  var createBtn = document.getElementById('createUserBtn');
  if (createBtn) createBtn.addEventListener('click', function() { Account.showCreateModal(); });

  var changePwdBtn = document.getElementById('changePwdBtn');
  if (changePwdBtn) changePwdBtn.addEventListener('click', function() { Account.showChangePwd(); });
  var changePwdCancel = document.getElementById('changePwdCancel');
  if (changePwdCancel) changePwdCancel.addEventListener('click', function () {
    if (Account._pwdMode === 'remind') Account.skipPwdRemind(); else Account.hideChangePwd();
  });
  var changePwdConfirm = document.getElementById('changePwdConfirm');
  if (changePwdConfirm) changePwdConfirm.addEventListener('click', function () { Account.changePwd(); });

  // 登录后改密门禁（等开机动画结束后弹强制/提醒改密窗）
  Account.startPasswordGate();

  var deptToggle = document.getElementById('deptCreateToggle');
  if (deptToggle) deptToggle.addEventListener('click', function() { Account.toggleDeptCreate(); });

  var deptConfirm = document.getElementById('deptCreateConfirm');
  if (deptConfirm) deptConfirm.addEventListener('click', function() { Account.createDepartment(); });

  var editConfirm = document.getElementById('editUserConfirm');
  if (editConfirm) editConfirm.addEventListener('click', function() { Account.saveEditUser(); });
  
  var editCancel = document.getElementById('editUserCancel');
  if (editCancel) editCancel.addEventListener('click', function() { Account.hideEditModal(); });
  
  var createConfirm = document.getElementById('createUserConfirm');
  if (createConfirm) createConfirm.addEventListener('click', function() { Account.createUser(); });
  
  var createCancel = document.getElementById('createUserCancel');
  if (createCancel) createCancel.addEventListener('click', function() { Account.hideCreateModal(); });
  
  var logoutBtn = document.getElementById('accountLogout');
  if (logoutBtn) logoutBtn.addEventListener('click', function() { Account.logout(); });

  var reconnectBtn = document.getElementById('accountReconnect');
  if (reconnectBtn) reconnectBtn.addEventListener('click', function() { Account.reconnect(); });

  // 角色切换时联动权限勾选（管理员隐式全选禁用；降级为成员则清空）
  ['newRole', 'editRole'].forEach(function (id) {
    var sel = document.getElementById(id);
    if (sel) sel.addEventListener('change', function () { Account.syncPermInputs(true); });
  });

  // 服务器广播部门/用户变化时自动刷新（含其他管理员在其他机器上的修改）
  if (window.apiClient && window.apiClient.on) {
    window.apiClient.on('departments:changed', function() {
      if (document.getElementById('userTableBody')) Account.loadUsers();
      if (document.getElementById('deptTableBody')) Account.loadDepartments();
    });
  }
});

window.Account = Account;

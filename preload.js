const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('electronAPI', {
  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),
  pickFile: (f) => ipcRenderer.invoke('dialog:pickFile', f),
  getDataDir: () => ipcRenderer.invoke('app:getDataDir'),
  updateLanStatus: (data) => ipcRenderer.invoke('updateLanStatus', data),
  fs: {
    scanTree: (path, depth) => ipcRenderer.invoke('fs:scanTree', path, depth),
    buildGraph: (path) => ipcRenderer.invoke('fs:buildGraph', path),
    readTextFile: (path) => ipcRenderer.invoke('fs:readTextFile', path),
    readImage: (path) => ipcRenderer.invoke('fs:readImage', path),
    pathInfo: (path) => ipcRenderer.invoke('fs:pathInfo', path)
  },
  store: {
    getSettings: () => ipcRenderer.invoke('store:getSettings'),
    saveSettings: (d) => ipcRenderer.invoke('store:saveSettings', d),
    getModules: () => ipcRenderer.invoke('store:getModules'),
    saveModules: (list) => ipcRenderer.invoke('store:saveModules', list)
  },
  system: {
    relaunch: () => ipcRenderer.invoke('app:relaunch')
  },
  notify: {
    // 系统级桌面通知（主进程判断窗口在后台时才弹，点击通知呼出窗口）
    show: (title, body, page) => ipcRenderer.invoke('notify:show', { title, body, page }),
    // 点击桌面通知时主进程下发目标页面，渲染进程据此跳转
    onNavigate: (cb) => ipcRenderer.on('notify:navigate', (e, page) => { try { cb(page); } catch (err) {} })
  },
  server: {
    getDiscoveredServer: () => ipcRenderer.invoke('server:getDiscovered'),
    startChild: () => ipcRenderer.invoke('server:startChild'),
    stopChild: () => ipcRenderer.invoke('server:stopChild'),
    getChildStatus: () => ipcRenderer.invoke('server:getChildStatus'),
    getChildInfo: () => ipcRenderer.invoke('server:getChildInfo')
  }
});

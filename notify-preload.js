// 桌面通知悬浮窗的 preload：仅暴露点击激活/关闭两个通道，严格隔离
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('notifyAPI', {
  activate: () => ipcRenderer.send('notify:activate'),
  close: () => ipcRenderer.send('notify:close')
});

const {contextBridge,ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('passwords', {
  request:(action,data) => ipcRenderer.invoke('passwords:page',action,data)
});

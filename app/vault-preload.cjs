const {contextBridge,ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('vault', {
  request:(action,data) => ipcRenderer.invoke('vault:dialog',action,data)
});

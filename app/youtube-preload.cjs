const {contextBridge,ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('videoDownload', {
  request:(action,data) => ipcRenderer.invoke('youtube:picker',action,data)
});

const {contextBridge,ipcRenderer,webUtils} = require('electron');
contextBridge.exposeInMainWorld('nourTorrents',{
  request:(action,value) => ipcRenderer.invoke('torrent:request',action,value),
  drop:file => ipcRenderer.invoke('torrent:request','drop',webUtils.getPathForFile(file)),
  listen:fn => ipcRenderer.on('torrent:update',(_,data) => fn(data))
});

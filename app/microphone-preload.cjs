const {contextBridge,ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('microphone',{request:action => ipcRenderer.invoke('microphone:card',action)});

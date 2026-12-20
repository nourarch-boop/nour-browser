'use strict';
const {contextBridge,ipcRenderer}=require('electron');
contextBridge.exposeInMainWorld('nourVPN',{
  request:(action,value)=>ipcRenderer.invoke('vpn:request',action,value),
  listen:fn=>ipcRenderer.on('vpn:state',(_,data)=>fn(data))
});

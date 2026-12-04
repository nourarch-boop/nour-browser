const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('profileCloud', {
  openVault: () => ipcRenderer.invoke('profile-cloud','vault-open'),
  restoreVault: (profile,envelope) => ipcRenderer.invoke('profile-cloud','vault-restore',{profile,envelope}),
  configStatus: () => ipcRenderer.invoke('profile-cloud', 'config-status'),
  selectConfig: () => ipcRenderer.invoke('profile-cloud', 'select-config'),
  connect: profile => ipcRenderer.invoke('profile-cloud', 'connect', profile),
  sync: snapshot => ipcRenderer.invoke('profile-cloud', 'sync', snapshot),
  backup: snapshot => ipcRenderer.invoke('profile-cloud', 'backup', snapshot),
  restore: profile => ipcRenderer.invoke('profile-cloud', 'restore', profile)
});
contextBridge.exposeInMainWorld('webTypography', {
  set: (font,weight,colors) => ipcRenderer.send('website-typography',font,weight,colors)
});

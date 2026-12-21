const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('profileCloud', {
  openPasswords: () => ipcRenderer.invoke('profile-cloud','passwords-open'),
  configStatus: () => ipcRenderer.invoke('profile-cloud', 'config-status'),
  selectConfig: () => ipcRenderer.invoke('profile-cloud', 'select-config'),
  connect: profile => ipcRenderer.invoke('profile-cloud', 'connect', profile),
  pull: profile => ipcRenderer.invoke('profile-cloud', 'pull', profile),
  sync: snapshot => ipcRenderer.invoke('profile-cloud', 'sync', snapshot),
  backup: snapshot => ipcRenderer.invoke('profile-cloud', 'backup', snapshot),
  restore: profile => ipcRenderer.invoke('profile-cloud', 'restore', profile)
});
contextBridge.exposeInMainWorld('webTypography', {
  set: (font,weight,colors,look) => ipcRenderer.send('website-typography',font,weight,colors,look)
});

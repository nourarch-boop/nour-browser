const {contextBridge, ipcRenderer} = require('electron');
contextBridge.exposeInMainWorld('browser', {
  action: (name, value) => ipcRenderer.send('browser:action', name, value),
  onVPN: callback => ipcRenderer.on('browser:vpn', (_event,data) => callback(data)),
  onTheme: callback => ipcRenderer.on('browser:chrome-theme', (_event,colors) => callback(colors)),
  onDownloads: callback => ipcRenderer.on('browser:downloads', (_event,data) => callback(data)),
  onNetworkSpeed: callback => ipcRenderer.on('browser:network-speed', (_event,speed) => callback(speed)),
  onState: callback => ipcRenderer.on('browser:state', (_event, state) => callback(state)),
  onSuggestions: callback => ipcRenderer.on('browser:address-suggestions', (_event,data) => callback(data)),
  onFocusAddress: callback => ipcRenderer.on('browser:focus-address', () => callback())
});

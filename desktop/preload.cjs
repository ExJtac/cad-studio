const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cadDesktop', {
  saveNative: (suggestedName, source) => ipcRenderer.invoke('cad:save-native', suggestedName, source),
});

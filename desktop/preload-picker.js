'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('emwPicker', {
  getData: () => ipcRenderer.invoke('picker:get-data'),
  select: (id, remember) => ipcRenderer.send('picker:select', { id, remember }),
  cancel: () => ipcRenderer.send('picker:cancel'),
});

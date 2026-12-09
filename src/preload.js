const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  list: () => ipcRenderer.invoke('prompts:list'),
  create: (payload) => ipcRenderer.invoke('prompts:create', payload),
  update: (id, patch) => ipcRenderer.invoke('prompts:update', id, patch),
  remove: (id) => ipcRenderer.invoke('prompts:remove', id),
  touch: (id) => ipcRenderer.invoke('prompts:touch', id),

  settings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  info: () => ipcRenderer.invoke('app:info'),

  insert: (payload) => ipcRenderer.invoke('insert', payload),
  readSelection: () => ipcRenderer.invoke('selection:read'),
  clipboard: () => ipcRenderer.invoke('clipboard:read'),
  saveClipboard: () => ipcRenderer.invoke('clipboard:save'),

  skills: (force) => ipcRenderer.invoke('skills:list', force),
  openSkill: (target) => ipcRenderer.invoke('skills:open', target),
  skillToPrompt: (name) => ipcRenderer.invoke('skills:copyToPrompt', name),

  hide: () => ipcRenderer.invoke('panel:hide'),
  show: (mode) => ipcRenderer.invoke('panel:show', mode),
  context: () => ipcRenderer.invoke('panel:context'),

  exportNative: (targets) => ipcRenderer.invoke('export:native', targets),
  exportFile: (format) => ipcRenderer.invoke('export:file', format),
  open: (target) => ipcRenderer.invoke('shell:open', target),

  onShow: (handler) => {
    const listener = (_event, payload) => handler(payload);
    ipcRenderer.on('panel:show', listener);
    return () => ipcRenderer.removeListener('panel:show', listener);
  },
  onReset: (handler) => {
    const listener = () => handler();
    ipcRenderer.on('panel:reset', listener);
    return () => ipcRenderer.removeListener('panel:reset', listener);
  },
});

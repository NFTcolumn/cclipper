'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getHistory: () => ipcRenderer.invoke('get-history'),
  getSnippets: () => ipcRenderer.invoke('get-snippets'),
  copyToClipboard: (content) => ipcRenderer.invoke('copy-to-clipboard', content),
  deleteSnippet: (name) => ipcRenderer.invoke('delete-snippet', name),
  pinEntry: (id) => ipcRenderer.invoke('pin-entry', id),
  deleteEntry: (id) => ipcRenderer.invoke('delete-entry', id),
  clearHistory: () => ipcRenderer.invoke('clear-history'),
  saveSnippet: (name, content) => ipcRenderer.invoke('save-snippet', { name, content }),
  onHistoryUpdate: (cb) => {
    ipcRenderer.on('history-update', (_event, data) => cb(data));
  },
  onSnippetsUpdate: (cb) => {
    ipcRenderer.on('snippets-update', (_event, data) => cb(data));
  },
});

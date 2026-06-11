'use strict'
const { contextBridge, ipcRenderer } = require('electron')

/**
 * Ponte segura entre a interface (renderer) e o processo principal.
 * Nada de Node.js fica exposto diretamente na pagina.
 */
contextBridge.exposeInMainWorld('api', {
  // Estado geral (fila, config, historico) e WhatsApp
  getState: () => ipcRenderer.invoke('state:get'),
  onState: (cb) => ipcRenderer.on('state:update', (_e, data) => cb(data)),
  onToast: (cb) => ipcRenderer.on('toast', (_e, msg) => cb(msg)),

  // WhatsApp
  waConnect: () => ipcRenderer.invoke('wa:connect'),
  waLogout: () => ipcRenderer.invoke('wa:logout'),

  // Pasta / imagens
  pickFolder: () => ipcRenderer.invoke('folder:pick'),

  // Fila
  addToQueue: (files) => ipcRenderer.invoke('queue:add', files),
  removeFromQueue: (id) => ipcRenderer.invoke('queue:remove', id),
  clearQueue: () => ipcRenderer.invoke('queue:clear'),
  reorderQueue: (ids) => ipcRenderer.invoke('queue:reorder', ids),
  postNow: (id) => ipcRenderer.invoke('queue:postNow', id),

  // Configuracao / agendamento
  saveConfig: (cfg) => ipcRenderer.invoke('config:save', cfg),

  // Controle da automacao
  startAutomation: () => ipcRenderer.invoke('automation:start'),
  pauseAutomation: () => ipcRenderer.invoke('automation:pause'),
  resumeAutomation: () => ipcRenderer.invoke('automation:resume'),
  cancelAutomation: () => ipcRenderer.invoke('automation:cancel'),

  // Historico
  clearHistory: () => ipcRenderer.invoke('history:clear'),
  retryHistory: (id) => ipcRenderer.invoke('history:retry', id)
})

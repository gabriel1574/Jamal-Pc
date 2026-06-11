'use strict'
const { app, BrowserWindow, ipcMain, dialog, protocol, net, Notification } = require('electron')
const path = require('path')
const url = require('url')

const Store = require('./store')
const WhatsApp = require('./whatsapp')
const Scheduler = require('./scheduler')
const images = require('./images')

let mainWindow = null
let store = null
let whatsapp = null
let scheduler = null

// Protocolo customizado para carregar imagens locais com seguranca na interface.
protocol.registerSchemesAsPrivileged([
  { scheme: 'sflocal', privileges: { standard: false, secure: true, supportFetchAPI: true, bypassCSP: true, stream: true } }
])

function buildState () {
  return {
    queue: store.getQueue().slice().sort((a, b) => a.order - b.order),
    config: store.getConfig(),
    history: store.getHistory(),
    whatsapp: whatsapp.state()
  }
}

function broadcast () {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('state:update', buildState())
  }
}

function toast (message) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('toast', message)
  }
}

function systemNotify (title, body) {
  try {
    if (Notification.isSupported()) {
      new Notification({ title, body }).show()
    }
  } catch (_e) {}
}

function handleSchedulerNotify (payload) {
  switch (payload.type) {
    case 'started':
      systemNotify('StatusFlow', 'Automacao iniciada.')
      toast('Automacao iniciada.')
      break
    case 'next':
      systemNotify('StatusFlow', 'Proxima postagem: ' + formatDateTime(payload.time))
      break
    case 'posted':
      systemNotify('StatusFlow', 'Imagem postada: ' + payload.fileName)
      toast('Postado no Status: ' + payload.fileName)
      break
    case 'error':
      systemNotify('StatusFlow', 'Erro ao postar ' + payload.fileName + ': ' + payload.reason)
      toast('Erro ao postar ' + payload.fileName + ': ' + payload.reason)
      break
    case 'finished':
      systemNotify('StatusFlow', 'Fila finalizada.')
      toast('Fila finalizada.')
      break
  }
}

function formatDateTime (ms) {
  try {
    return new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
  } catch (_e) {
    return String(ms)
  }
}

function createWindow () {
  mainWindow = new BrowserWindow({
    width: 460,
    height: 880,
    minWidth: 400,
    minHeight: 640,
    backgroundColor: '#0B1B2D',
    title: 'StatusFlow',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'))
  mainWindow.on('closed', () => { mainWindow = null })
}

function registerIpc () {
  ipcMain.handle('state:get', () => buildState())

  // ---------- WhatsApp ----------
  ipcMain.handle('wa:connect', async () => { await whatsapp.start(); return whatsapp.state() })
  ipcMain.handle('wa:logout', async () => { await whatsapp.logout(); return whatsapp.state() })

  // ---------- Pasta ----------
  ipcMain.handle('folder:pick', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Selecionar pasta de imagens',
      properties: ['openDirectory']
    })
    if (res.canceled || res.filePaths.length === 0) return { folder: null, images: [] }
    const folder = res.filePaths[0]
    return { folder, images: images.readImages(folder) }
  })

  // ---------- Fila ----------
  ipcMain.handle('queue:add', (_e, files) => { store.addImages(files || []); broadcast(); return true })
  ipcMain.handle('queue:remove', (_e, id) => { store.removeFromQueue(id); broadcast(); return true })
  ipcMain.handle('queue:clear', () => { scheduler.cancel(); store.clearQueue(); broadcast(); return true })
  ipcMain.handle('queue:reorder', (_e, ids) => { store.reorderQueue(ids); broadcast(); return true })
  ipcMain.handle('queue:postNow', async (_e, id) => { const r = await scheduler.postNow(id); broadcast(); return r })

  // ---------- Configuracao ----------
  ipcMain.handle('config:save', (_e, cfg) => {
    store.saveConfig(cfg || {})
    scheduler.recalculate()
    broadcast()
    return store.getConfig()
  })

  // ---------- Automacao ----------
  ipcMain.handle('automation:start', () => { const r = scheduler.start(); broadcast(); return r })
  ipcMain.handle('automation:pause', () => { scheduler.pause(); broadcast(); return true })
  ipcMain.handle('automation:resume', () => { const r = scheduler.resume(); broadcast(); return r })
  ipcMain.handle('automation:cancel', () => { scheduler.cancel(); broadcast(); return true })

  // ---------- Historico ----------
  ipcMain.handle('history:clear', () => { store.clearHistory(); broadcast(); return true })
  ipcMain.handle('history:retry', (_e, id) => {
    const entry = store.getHistory().find((h) => h.id === id)
    if (entry && entry.queueItemId) {
      store.updateItem(entry.queueItemId, { status: 'waiting' })
      scheduler.recalculate()
      broadcast()
    }
    return true
  })
}

app.whenReady().then(() => {
  // Serve imagens locais via protocolo sflocal://<caminho-encodado>
  protocol.handle('sflocal', (request) => {
    let p = request.url.slice('sflocal://'.length).replace(/^\/+/, '')
    const filePath = decodeURIComponent(p)
    return net.fetch(url.pathToFileURL(filePath).toString())
  })

  store = new Store(app.getPath('userData'))
  whatsapp = new WhatsApp(path.join(app.getPath('userData'), 'wa-auth'), (waState) => {
    broadcast()
  })
  scheduler = new Scheduler({
    store,
    whatsapp,
    onChange: broadcast,
    notify: handleSchedulerNotify
  })

  registerIpc()
  createWindow()

  // Reconecta o WhatsApp e re-arma a automacao, se estava ativa.
  whatsapp.start()
  scheduler.rearmIfActive()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  // Mantemos o padrao: encerra ao fechar (Windows/Linux).
  if (process.platform !== 'darwin') app.quit()
})

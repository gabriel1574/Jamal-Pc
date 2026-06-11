'use strict'
const fs = require('fs')
const path = require('path')

/**
 * Persistencia local simples em JSON (fila, configuracao e historico).
 * Tudo fica salvo apenas no computador, na pasta de dados do usuario.
 */
class Store {
  constructor (userDataDir) {
    this.file = path.join(userDataDir, 'statusflow-data.json')
    this.data = this._load()
  }

  _defaults () {
    return {
      queue: [], // { id, filePath, fileName, order, scheduledTime, status, attempts, createdAt }
      config: {
        mode: 'interval', // 'interval' | 'specific'
        startHour: 8,
        startMinute: 0,
        intervalMinutes: 120,
        repeatQueue: false,
        skipAlreadyPosted: true,
        automationStatus: 'idle' // 'idle' | 'active' | 'paused' | 'finished'
      },
      history: [] // { id, filePath, fileName, attemptTime, result, errorMessage }
    }
  }

  _load () {
    try {
      const raw = fs.readFileSync(this.file, 'utf8')
      const parsed = JSON.parse(raw)
      const def = this._defaults()
      return {
        queue: Array.isArray(parsed.queue) ? parsed.queue : def.queue,
        config: Object.assign(def.config, parsed.config || {}),
        history: Array.isArray(parsed.history) ? parsed.history : def.history
      }
    } catch (_e) {
      return this._defaults()
    }
  }

  save () {
    try {
      fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8')
    } catch (e) {
      console.error('Falha ao salvar dados:', e.message)
    }
  }

  // ---------- Fila ----------
  getQueue () { return this.data.queue }

  addImages (images) {
    let nextOrder = this.data.queue.reduce((m, i) => Math.max(m, i.order), -1) + 1
    const existing = new Set(this.data.queue.map((i) => i.filePath))
    for (const img of images) {
      if (existing.has(img.filePath)) continue
      this.data.queue.push({
        id: this._newId(),
        filePath: img.filePath,
        fileName: img.fileName,
        order: nextOrder++,
        scheduledTime: null,
        status: 'waiting',
        attempts: 0,
        createdAt: Date.now()
      })
    }
    this.save()
  }

  removeFromQueue (id) {
    this.data.queue = this.data.queue.filter((i) => i.id !== id)
    this.save()
  }

  clearQueue () {
    this.data.queue = []
    this.save()
  }

  reorderQueue (orderedIds) {
    const byId = new Map(this.data.queue.map((i) => [i.id, i]))
    orderedIds.forEach((id, index) => {
      const item = byId.get(id)
      if (item) item.order = index
    })
    this.data.queue.sort((a, b) => a.order - b.order)
    this.save()
  }

  updateItem (id, patch) {
    const item = this.data.queue.find((i) => i.id === id)
    if (item) {
      Object.assign(item, patch)
      this.save()
    }
    return item
  }

  getNextWaiting () {
    return this.data.queue
      .filter((i) => i.status === 'waiting')
      .sort((a, b) => a.order - b.order)[0] || null
  }

  countWaiting () {
    return this.data.queue.filter((i) => i.status === 'waiting').length
  }

  resetPostedToWaiting () {
    for (const i of this.data.queue) {
      if (i.status === 'posted' || i.status === 'skipped') i.status = 'waiting'
    }
    this.save()
  }

  // ---------- Configuracao ----------
  getConfig () { return this.data.config }

  saveConfig (patch) {
    Object.assign(this.data.config, patch)
    this.save()
    return this.data.config
  }

  setAutomationStatus (status) {
    this.data.config.automationStatus = status
    this.save()
  }

  // ---------- Historico ----------
  getHistory () { return this.data.history }

  addHistory (entry) {
    this.data.history.unshift({
      id: this._newId(),
      filePath: entry.filePath,
      fileName: entry.fileName,
      attemptTime: Date.now(),
      result: entry.result, // 'success' | 'error' | 'skipped'
      errorMessage: entry.errorMessage || null,
      queueItemId: entry.queueItemId || null
    })
    // Mantem no maximo 500 registros.
    if (this.data.history.length > 500) this.data.history.length = 500
    this.save()
  }

  clearHistory () {
    this.data.history = []
    this.save()
  }

  _newId () {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
  }
}

module.exports = Store

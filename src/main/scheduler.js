'use strict'
const images = require('./images')

/**
 * Logica de agendamento e automacao das postagens.
 * Mantem um unico timer ativo: a cada postagem, agenda a proxima imagem.
 */
class Scheduler {
  /**
   * @param {object} deps
   * @param {import('./store')} deps.store
   * @param {import('./whatsapp')} deps.whatsapp
   * @param {() => void} deps.onChange  chamado quando o estado muda (para atualizar a UI)
   * @param {(payload: object) => void} deps.notify  notificacoes para a UI/sistema
   */
  constructor ({ store, whatsapp, onChange, notify }) {
    this.store = store
    this.whatsapp = whatsapp
    this.onChange = onChange || (() => {})
    this.notify = notify || (() => {})
    this.timer = null
  }

  /** Calcula o horario inicial (epoch ms) a partir de hora/minuto da config. */
  _startMillis () {
    const cfg = this.store.getConfig()
    const now = new Date()
    const start = new Date()
    start.setHours(cfg.startHour, cfg.startMinute, 0, 0)
    if (start.getTime() < now.getTime()) start.setDate(start.getDate() + 1)
    return start.getTime()
  }

  /** Recalcula os horarios agendados de cada imagem aguardando. */
  recalculate () {
    const cfg = this.store.getConfig()
    const waiting = this.store.getQueue()
      .filter((i) => i.status === 'waiting')
      .sort((a, b) => a.order - b.order)
    if (waiting.length === 0) return null

    const intervalMs = Math.max(1, cfg.intervalMinutes) * 60000
    const start = this._startMillis()
    const now = Date.now()

    let nextTime = null
    waiting.forEach((item, index) => {
      let time
      if (cfg.mode === 'specific' && item.scheduledTime && item.scheduledTime >= now) {
        time = item.scheduledTime
      } else {
        time = start + index * intervalMs
      }
      this.store.updateItem(item.id, { scheduledTime: time })
      if (nextTime === null || time < nextTime) nextTime = time
    })
    return nextTime
  }

  start () {
    if (this.store.countWaiting() === 0) {
      return { ok: false, reason: 'empty' }
    }
    this.store.setAutomationStatus('active')
    const next = this.recalculate()
    this._armNext()
    this.onChange()
    this.notify({ type: 'started' })
    if (next) this.notify({ type: 'next', time: next })
    return { ok: true, nextTime: next }
  }

  pause () {
    this._clearTimer()
    this.store.setAutomationStatus('paused')
    this.onChange()
  }

  resume () {
    return this.start()
  }

  cancel () {
    this._clearTimer()
    this.store.setAutomationStatus('idle')
    this.onChange()
  }

  /** Re-arma o timer apos reiniciar o app, se a automacao estiver ativa. */
  rearmIfActive () {
    const cfg = this.store.getConfig()
    if (cfg.automationStatus === 'active' && this.store.countWaiting() > 0) {
      this.recalculate()
      this._armNext()
      this.onChange()
    }
  }

  _clearTimer () {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  _armNext () {
    this._clearTimer()
    const next = this.store.getNextWaiting()
    if (!next) {
      this._handleQueueEnd()
      return
    }
    const when = next.scheduledTime || Date.now()
    const delay = Math.max(0, when - Date.now())
    // setTimeout tem limite de ~24.8 dias; suficiente aqui.
    this.timer = setTimeout(() => this._runDue(), delay)
  }

  _handleQueueEnd () {
    const cfg = this.store.getConfig()
    if (cfg.repeatQueue) {
      this.store.resetPostedToWaiting()
      const next = this.recalculate()
      this.onChange()
      if (next) {
        this._armNext()
        this.notify({ type: 'next', time: next })
        return
      }
    }
    this.store.setAutomationStatus('finished')
    this.onChange()
    this.notify({ type: 'finished' })
  }

  async _runDue () {
    const cfg = this.store.getConfig()
    if (cfg.automationStatus !== 'active') return

    const item = this.store.getNextWaiting()
    if (!item) {
      this._handleQueueEnd()
      return
    }

    // 1) Arquivo ainda existe?
    if (!images.fileExists(item.filePath)) {
      this._fail(item, 'A imagem foi removida ou esta inacessivel.')
      this._armNext()
      return
    }
    // 2) WhatsApp conectado?
    if (!this.whatsapp.isConnected()) {
      this._fail(item, 'WhatsApp nao esta conectado.')
      this._armNext()
      return
    }

    // 3) Publica.
    try {
      const buffer = images.readBuffer(item.filePath)
      const res = await this.whatsapp.postImageStatus(buffer, '')
      if (res.ok) {
        this.store.updateItem(item.id, { status: 'posted', attempts: item.attempts + 1 })
        this.store.addHistory({
          filePath: item.filePath,
          fileName: item.fileName,
          result: 'success',
          queueItemId: item.id
        })
        this.notify({ type: 'posted', fileName: item.fileName })
      } else {
        this._fail(item, res.error || 'Falha ao publicar.')
      }
    } catch (e) {
      this._fail(item, (e && e.message) ? e.message : 'Falha ao publicar.')
    }

    this.onChange()
    this._armNext()
  }

  _fail (item, reason) {
    this.store.updateItem(item.id, { status: 'error', attempts: item.attempts + 1 })
    this.store.addHistory({
      filePath: item.filePath,
      fileName: item.fileName,
      result: 'error',
      errorMessage: reason,
      queueItemId: item.id
    })
    this.notify({ type: 'error', fileName: item.fileName, reason })
    this.onChange()
  }

  /** Publica imediatamente um item especifico (uso manual). */
  async postNow (id) {
    const item = this.store.getQueue().find((i) => i.id === id)
    if (!item) return { ok: false, error: 'Item nao encontrado.' }
    if (!images.fileExists(item.filePath)) {
      this._fail(item, 'A imagem foi removida ou esta inacessivel.')
      return { ok: false, error: 'Imagem inacessivel.' }
    }
    if (!this.whatsapp.isConnected()) {
      return { ok: false, error: 'WhatsApp nao esta conectado.' }
    }
    const buffer = images.readBuffer(item.filePath)
    const res = await this.whatsapp.postImageStatus(buffer, '')
    if (res.ok) {
      this.store.updateItem(item.id, { status: 'posted', attempts: item.attempts + 1 })
      this.store.addHistory({ filePath: item.filePath, fileName: item.fileName, result: 'success', queueItemId: item.id })
      this.notify({ type: 'posted', fileName: item.fileName })
    } else {
      this._fail(item, res.error)
    }
    this.onChange()
    return res
  }
}

module.exports = Scheduler

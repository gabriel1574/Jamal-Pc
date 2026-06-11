'use strict'
const path = require('path')
const fs = require('fs')
const QRCode = require('qrcode')
const pino = require('pino')

// Baileys 6.7+ e um modulo ESM: carregamos via import() dinamico (cacheado).
let makeWASocket = null
let useMultiFileAuthState = null
let DisconnectReason = null
let fetchLatestBaileysVersion = null
let _baileysPromise = null

async function loadBaileys () {
  if (makeWASocket) return
  if (!_baileysPromise) _baileysPromise = import('@whiskeysockets/baileys')
  const baileys = await _baileysPromise
  makeWASocket = baileys.default || baileys.makeWASocket
  useMultiFileAuthState = baileys.useMultiFileAuthState
  DisconnectReason = baileys.DisconnectReason
  fetchLatestBaileysVersion = baileys.fetchLatestBaileysVersion
}

/**
 * Conexao com o WhatsApp via Baileys (protocolo multi-dispositivo).
 * - Login por QR Code (mostrado dentro do app).
 * - Sessao persistida localmente (nao precisa logar toda vez).
 * - Publica imagens no Status (status@broadcast).
 *
 * AVISO: o Baileys e uma biblioteca nao-oficial. Automatizar a conta pode violar os
 * Termos do WhatsApp e ha risco de bloqueio. O uso e por conta e risco do usuario.
 */
class WhatsApp {
  /**
   * @param {string} authDir pasta para guardar as credenciais
   * @param {(state: object) => void} notify callback de atualizacao de estado para a UI
   */
  constructor (authDir, notify) {
    this.authDir = authDir
    this.notify = notify || (() => {})
    this.sock = null
    this.connection = 'close' // 'close' | 'connecting' | 'open'
    this.qrDataUrl = null
    this.me = null
    this.contactJids = new Set()
    this._starting = false
  }

  isConnected () {
    return this.connection === 'open'
  }

  state () {
    return {
      connection: this.connection,
      qrDataUrl: this.qrDataUrl,
      me: this.me,
      contacts: this.contactJids.size
    }
  }

  _emit () {
    this.notify(this.state())
  }

  async start () {
    if (this._starting) return
    this._starting = true
    try {
      await loadBaileys()
      fs.mkdirSync(this.authDir, { recursive: true })
      const { state, saveCreds } = await useMultiFileAuthState(this.authDir)
      const { version } = await fetchLatestBaileysVersion()

      this.connection = 'connecting'
      this.qrDataUrl = null
      this._emit()

      const sock = makeWASocket({
        version,
        auth: state,
        logger: pino({ level: 'silent' }),
        printQRInTerminal: false,
        browser: ['StatusFlow PC', 'Chrome', '1.0.0'],
        syncFullHistory: false,
        markOnlineOnConnect: false
      })
      this.sock = sock

      sock.ev.on('creds.update', saveCreds)

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update
        if (qr) {
          try {
            this.qrDataUrl = await QRCode.toDataURL(qr, { margin: 1, width: 320 })
          } catch (_e) {
            this.qrDataUrl = null
          }
          this.connection = 'connecting'
          this._emit()
        }
        if (connection === 'open') {
          this.connection = 'open'
          this.qrDataUrl = null
          this.me = sock.user ? { id: sock.user.id, name: sock.user.name || sock.user.verifiedName || null } : null
          this._emit()
        } else if (connection === 'close') {
          this.connection = 'close'
          const code = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output
            ? lastDisconnect.error.output.statusCode
            : null
          this._emit()
          if (code === DisconnectReason.loggedOut) {
            // Sessao encerrada: limpa credenciais para novo login.
            this.me = null
            try { fs.rmSync(this.authDir, { recursive: true, force: true }) } catch (_e) {}
            this._starting = false
            // Reinicia para gerar novo QR.
            setTimeout(() => this.start(), 1500)
          } else {
            // Queda temporaria: reconecta.
            this._starting = false
            setTimeout(() => this.start(), 3000)
          }
        }
      })

      // Coleta jids de contatos para o broadcast do Status.
      sock.ev.on('messaging-history.set', ({ contacts }) => {
        if (Array.isArray(contacts)) this._collectContacts(contacts)
      })
      sock.ev.on('contacts.upsert', (contacts) => this._collectContacts(contacts))
      sock.ev.on('contacts.update', (contacts) => this._collectContacts(contacts))
    } catch (e) {
      console.error('Erro ao iniciar WhatsApp:', e)
      this.connection = 'close'
      this._starting = false
      this._emit()
      setTimeout(() => this.start(), 5000)
    } finally {
      this._starting = false
    }
  }

  _collectContacts (list) {
    for (const c of list) {
      const id = c.id || c.jid
      if (id && id.endsWith('@s.whatsapp.net')) this.contactJids.add(id)
    }
  }

  async logout () {
    try {
      if (this.sock) await this.sock.logout()
    } catch (_e) {}
    try { fs.rmSync(this.authDir, { recursive: true, force: true }) } catch (_e) {}
    this.me = null
    this.connection = 'close'
    this.qrDataUrl = null
    this.contactJids.clear()
    this._emit()
    setTimeout(() => this.start(), 1000)
  }

  /**
   * Publica uma imagem no Status.
   * @param {Buffer} buffer conteudo da imagem
   * @param {string} caption legenda opcional
   * @returns {Promise<{ok:boolean, error?:string}>}
   */
  async postImageStatus (buffer, caption) {
    if (!this.isConnected() || !this.sock) {
      return { ok: false, error: 'WhatsApp nao esta conectado.' }
    }
    try {
      const jidList = Array.from(this.contactJids)
      const options = {}
      if (jidList.length > 0) {
        options.statusJidList = jidList
        options.backgroundColor = '#000000'
        options.font = 3
      }
      await this.sock.sendMessage(
        'status@broadcast',
        { image: buffer, caption: caption || undefined },
        options
      )
      return { ok: true }
    } catch (e) {
      return { ok: false, error: (e && e.message) ? e.message : 'Falha ao publicar no Status.' }
    }
  }
}

module.exports = WhatsApp

'use strict'

// ---------- Estado ----------
let state = { queue: [], config: {}, history: [], whatsapp: { connection: 'close' } }
let folder = { path: null, images: [], selected: new Set(), sort: 'name' }
let sched = null // edicao local do agendamento

const INTERVALS = [
  { label: '30 min', m: 30 }, { label: '1 h', m: 60 }, { label: '2 h', m: 120 },
  { label: '3 h', m: 180 }, { label: '4 h', m: 240 }, { label: '6 h', m: 360 }
]

const $ = (sel) => document.querySelector(sel)
const $$ = (sel) => Array.from(document.querySelectorAll(sel))

function fmtDateTime (ms) {
  if (!ms) return '—'
  return new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}
function imgUrl (filePath) { return 'sflocal://' + encodeURIComponent(filePath) }

const STATUS_LABEL = { waiting: 'Aguardando', posted: 'Postada', error: 'Erro', skipped: 'Pulada' }
const AUTO_LABEL = { idle: 'Parada', active: 'Ativa', paused: 'Pausada', finished: 'Finalizada' }
const RESULT_LABEL = { success: 'Sucesso', error: 'Erro', skipped: 'Pulada' }

// ---------- Toast ----------
let toastTimer = null
function showToast (msg) {
  const t = $('#toast')
  t.textContent = msg
  t.classList.remove('hidden')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => t.classList.add('hidden'), 3500)
}

// ---------- Navegacao ----------
function switchTab (tab) {
  $$('.view').forEach((v) => v.classList.remove('active'))
  const view = $('#view-' + tab)
  if (view) view.classList.add('active')
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab))
  if (tab === 'schedule') initScheduleEditor()
}

// ---------- Render principal ----------
function render () {
  renderHome()
  renderQueue()
  renderHistory()
  renderConnect()
  renderWaDot()
}

function renderWaDot () {
  const dot = $('#waDot')
  const c = state.whatsapp.connection
  dot.className = 'wa-dot ' + (c === 'open' ? 'on' : c === 'connecting' ? 'connecting' : 'off')
}

function renderHome () {
  const q = state.queue
  const waiting = q.filter((i) => i.status === 'waiting')
  const next = waiting.map((i) => i.scheduledTime).filter(Boolean).sort((a, b) => a - b)[0]
  const auto = state.config.automationStatus || 'idle'

  $('#queueTotal').textContent = q.length
  $('#queueWaiting').textContent = waiting.length
  $('#nextPost').textContent = next ? fmtDateTime(next) : '—'

  const chip = $('#autoStatusChip')
  chip.textContent = AUTO_LABEL[auto]
  chip.className = 'chip ' + (auto === 'active' ? 'active' : auto === 'paused' ? 'paused' : '')

  const connected = state.whatsapp.connection === 'open'
  $('#waSummary').textContent = connected ? 'Conectado' : (state.whatsapp.connection === 'connecting' ? 'Conectando…' : 'Desconectado')
  $('#waSummary').style.color = connected ? 'var(--green)' : 'var(--muted)'

  // Controles dinamicos
  const box = $('#homeControls')
  box.innerHTML = ''
  if (auto === 'active') {
    box.appendChild(rowBtns([
      ['Pausar', 'outline', 'pauseAuto'], ['Cancelar', 'outline', 'cancelAuto']
    ]))
  } else if (auto === 'paused') {
    box.appendChild(rowBtns([
      ['Continuar', 'primary', 'resumeAuto'], ['Cancelar', 'outline', 'cancelAuto']
    ]))
  } else {
    const b = document.createElement('button')
    b.className = 'btn primary big'
    b.textContent = auto === 'finished' ? '▶ Reiniciar automação' : '▶ Iniciar automação'
    b.dataset.action = 'startAuto'
    box.appendChild(b)
  }
}

function rowBtns (defs) {
  const row = document.createElement('div')
  row.className = 'row'
  for (const [label, kind, action] of defs) {
    const b = document.createElement('button')
    b.className = 'btn ' + kind
    b.textContent = label
    b.dataset.action = action
    row.appendChild(b)
  }
  return row
}

// ---------- Fila ----------
function renderQueue () {
  const list = $('#queueList')
  list.innerHTML = ''
  if (state.queue.length === 0) {
    list.innerHTML = '<div class="empty">Fila vazia.<br/>Adicione imagens de uma pasta.</div>'
  } else {
    state.queue.forEach((item, index) => list.appendChild(queueRow(item, index)))
  }
  $('#repeatToggle').checked = !!state.config.repeatQueue
  $('#skipToggle').checked = !!state.config.skipAlreadyPosted

  const auto = state.config.automationStatus || 'idle'
  const mainBtn = $('#queueMainBtn')
  const cancelBtn = $('#cancelAutoBtn')
  if (auto === 'active') {
    mainBtn.textContent = 'Pausar'; mainBtn.dataset.action = 'pauseAuto'
    cancelBtn.classList.remove('hidden')
  } else if (auto === 'paused') {
    mainBtn.textContent = 'Continuar'; mainBtn.dataset.action = 'resumeAuto'
    cancelBtn.classList.remove('hidden')
  } else {
    mainBtn.textContent = 'Iniciar'; mainBtn.dataset.action = 'startAuto'
    cancelBtn.classList.add('hidden')
  }
}

function queueRow (item, index) {
  const el = document.createElement('div')
  el.className = 'litem'
  el.draggable = true
  el.dataset.id = item.id
  el.dataset.index = index
  el.innerHTML = `
    <img src="${imgUrl(item.filePath)}" alt="" />
    <div class="meta">
      <div class="fname">${escapeHtml(item.fileName)}</div>
      <div class="sub">
        <span class="chip ${item.status}">${STATUS_LABEL[item.status] || item.status}</span>
        <span>${item.scheduledTime ? fmtDateTime(item.scheduledTime) : 'sem horário'}</span>
      </div>
    </div>
    <button class="icon-btn retry" title="Postar agora" data-postnow="${item.id}">📤</button>
    <button class="icon-btn del" title="Remover" data-remove="${item.id}">🗑</button>
    <span class="handle" title="Arraste para reordenar">⠿</span>`
  attachDrag(el)
  return el
}

// Drag and drop reorder
let dragId = null
function attachDrag (el) {
  el.addEventListener('dragstart', (e) => {
    dragId = el.dataset.id
    el.classList.add('dragging')
    e.dataTransfer.effectAllowed = 'move'
  })
  el.addEventListener('dragend', () => { el.classList.remove('dragging'); $$('.litem').forEach((x) => x.classList.remove('dragover')) })
  el.addEventListener('dragover', (e) => { e.preventDefault(); el.classList.add('dragover') })
  el.addEventListener('dragleave', () => el.classList.remove('dragover'))
  el.addEventListener('drop', (e) => {
    e.preventDefault()
    el.classList.remove('dragover')
    const targetId = el.dataset.id
    if (!dragId || dragId === targetId) return
    const ids = state.queue.map((i) => String(i.id))
    const from = ids.indexOf(String(dragId))
    const to = ids.indexOf(String(targetId))
    if (from < 0 || to < 0) return
    ids.splice(to, 0, ids.splice(from, 1)[0])
    window.api.reorderQueue(ids)
  })
}

// ---------- Historico ----------
function renderHistory () {
  const list = $('#historyList')
  list.innerHTML = ''
  if (state.history.length === 0) {
    list.innerHTML = '<div class="empty">Sem histórico ainda.</div>'
    return
  }
  for (const h of state.history) {
    const el = document.createElement('div')
    el.className = 'litem'
    el.innerHTML = `
      <img src="${imgUrl(h.filePath)}" alt="" />
      <div class="meta">
        <div class="fname">${escapeHtml(h.fileName)}</div>
        <div class="sub">
          <span class="chip ${h.result}">${RESULT_LABEL[h.result] || h.result}</span>
          <span>${fmtDateTime(h.attemptTime)}</span>
        </div>
        ${h.errorMessage ? `<div class="sub" style="color:var(--error)">${escapeHtml(h.errorMessage)}</div>` : ''}
      </div>
      ${h.result === 'error' ? `<button class="icon-btn retry" title="Tentar novamente" data-retry="${h.id}">⟳</button>` : ''}`
    list.appendChild(el)
  }
}

// ---------- Conexao ----------
function renderConnect () {
  const wa = state.whatsapp
  const qrBox = $('#qrBox'); const qrImg = $('#qrImg')
  const msg = $('#connectMsg'); const meBox = $('#meBox')
  if (wa.connection === 'open') {
    qrBox.classList.add('hidden')
    meBox.classList.remove('hidden')
    msg.classList.add('hidden')
    $('#meName').textContent = wa.me && wa.me.name ? wa.me.name : (wa.me && wa.me.id ? wa.me.id.split(':')[0] : '')
  } else if (wa.qrDataUrl) {
    qrImg.src = wa.qrDataUrl
    qrBox.classList.remove('hidden')
    meBox.classList.add('hidden')
    msg.classList.remove('hidden')
    msg.textContent = 'Escaneie o QR Code com o WhatsApp do celular.'
  } else {
    qrBox.classList.add('hidden')
    meBox.classList.add('hidden')
    msg.classList.remove('hidden')
    msg.textContent = wa.connection === 'connecting' ? 'Conectando…' : 'Desconectado. Clique em "Conectar".'
  }
}

// ---------- Pasta ----------
function renderFolder () {
  $('#folderInfo').textContent = folder.path
    ? `${folder.images.length} imagens • ${folder.path}`
    : 'Nenhuma pasta selecionada.'
  const grid = $('#imageGrid')
  grid.innerHTML = ''
  const sorted = sortImages(folder.images, folder.sort)
  for (const img of sorted) {
    const cell = document.createElement('div')
    cell.className = 'cell' + (folder.selected.has(img.filePath) ? ' selected' : '')
    cell.dataset.path = img.filePath
    cell.innerHTML = `<img src="${imgUrl(img.filePath)}" alt=""/><span class="check">✓</span><span class="name">${escapeHtml(img.fileName)}</span>`
    cell.addEventListener('click', () => {
      if (folder.selected.has(img.filePath)) folder.selected.delete(img.filePath)
      else folder.selected.add(img.filePath)
      renderFolder()
    })
    grid.appendChild(cell)
  }
  const btn = $('#addQueueBtn')
  btn.textContent = `Adicionar à fila (${folder.selected.size})`
  btn.classList.toggle('hidden', folder.images.length === 0)
  btn.disabled = folder.selected.size === 0
}

function sortImages (arr, sort) {
  const a = arr.slice()
  if (sort === 'name') a.sort((x, y) => x.fileName.toLowerCase().localeCompare(y.fileName.toLowerCase()))
  else if (sort === 'date') a.sort((x, y) => y.lastModified - x.lastModified)
  else if (sort === 'random') a.sort(() => Math.random() - 0.5)
  return a
}

// ---------- Agendamento ----------
function initScheduleEditor () {
  const c = state.config
  sched = {
    mode: c.mode || 'interval',
    startHour: c.startHour ?? 8,
    startMinute: c.startMinute ?? 0,
    intervalMinutes: c.intervalMinutes ?? 120,
    repeatQueue: !!c.repeatQueue,
    skipAlreadyPosted: c.skipAlreadyPosted !== false
  }
  $('#startTime').value = `${String(sched.startHour).padStart(2, '0')}:${String(sched.startMinute).padStart(2, '0')}`
  $('#schedRepeat').checked = sched.repeatQueue
  $('#schedSkip').checked = sched.skipAlreadyPosted
  renderSchedule()
}

function renderSchedule () {
  $('#modeInterval').classList.toggle('selected', sched.mode === 'interval')
  $('#modeSpecific').classList.toggle('selected', sched.mode === 'specific')
  $('#intervalCard').style.display = sched.mode === 'interval' ? '' : 'none'

  const chips = $('#intervalChips')
  chips.innerHTML = ''
  for (const it of INTERVALS) {
    const c = document.createElement('span')
    c.className = 'ichip' + (sched.intervalMinutes === it.m ? ' selected' : '')
    c.textContent = it.label
    c.addEventListener('click', () => { sched.intervalMinutes = it.m; renderSchedule() })
    chips.appendChild(c)
  }
  $('#intervalInfo').textContent = `Intervalo atual: ${sched.intervalMinutes} minutos`

  // Previa
  const start = startMillisPreview()
  const interval = Math.max(1, sched.intervalMinutes) * 60000
  const waiting = state.queue.filter((i) => i.status === 'waiting').length || 1
  const count = Math.min(waiting, 6)
  const pv = $('#previewList')
  pv.innerHTML = ''
  for (let i = 0; i < count; i++) {
    const row = document.createElement('div')
    row.className = 'info-row'
    row.innerHTML = `<span>Imagem ${i + 1}</span><b>${fmtDateTime(start + i * interval)}</b>`
    pv.appendChild(row)
  }
}

function startMillisPreview () {
  const now = new Date()
  const s = new Date()
  s.setHours(sched.startHour, sched.startMinute, 0, 0)
  if (s.getTime() < now.getTime()) s.setDate(s.getDate() + 1)
  return s.getTime()
}

// ---------- Acoes ----------
const ACTIONS = {
  goFolder: () => switchTab('folder'),
  goSchedule: () => switchTab('schedule'),
  goQueue: () => switchTab('queue'),
  goHistory: () => switchTab('history'),
  goConnect: () => switchTab('connect'),
  goPrivacy: () => switchTab('privacy'),

  waConnect: () => window.api.waConnect(),
  waLogout: () => window.api.waLogout(),

  pickFolder: async () => {
    const res = await window.api.pickFolder()
    if (res.folder) {
      folder = { path: res.folder, images: res.images, selected: new Set(), sort: folder.sort }
      renderFolder()
      if (res.images.length === 0) showToast('Nenhuma imagem (JPG/PNG/WEBP) nesta pasta.')
    }
  },
  selectAll: () => { folder.images.forEach((i) => folder.selected.add(i.filePath)); renderFolder() },
  clearSel: () => { folder.selected.clear(); renderFolder() },
  addToQueue: async () => {
    const files = folder.images
      .filter((i) => folder.selected.has(i.filePath))
      .map((i) => ({ filePath: i.filePath, fileName: i.fileName }))
    if (files.length === 0) return
    await window.api.addToQueue(files)
    folder.selected.clear()
    showToast(`${files.length} imagem(ns) adicionada(s) à fila.`)
    switchTab('queue')
  },

  startAuto: async () => {
    const r = await window.api.startAutomation()
    if (r && r.ok === false && r.reason === 'empty') showToast('A fila está vazia. Adicione imagens primeiro.')
    else if (!state.whatsapp || state.whatsapp.connection !== 'open') showToast('Atenção: conecte o WhatsApp para as postagens funcionarem.')
  },
  pauseAuto: () => window.api.pauseAutomation(),
  resumeAuto: async () => {
    const r = await window.api.resumeAutomation()
    if (r && r.ok === false && r.reason === 'empty') showToast('A fila está vazia.')
  },
  cancelAuto: () => window.api.cancelAutomation(),
  clearQueue: () => { if (confirm('Limpar toda a fila?')) window.api.clearQueue() },

  saveSchedule: async () => {
    const [h, m] = $('#startTime').value.split(':').map((x) => parseInt(x, 10))
    sched.startHour = isNaN(h) ? 8 : h
    sched.startMinute = isNaN(m) ? 0 : m
    sched.repeatQueue = $('#schedRepeat').checked
    sched.skipAlreadyPosted = $('#schedSkip').checked
    await window.api.saveConfig(sched)
    showToast('Agendamento salvo.')
    switchTab('home')
  },

  clearHistory: () => { if (confirm('Limpar o histórico?')) window.api.clearHistory() }
}

// ---------- Eventos ----------
document.addEventListener('click', (e) => {
  const actionEl = e.target.closest('[data-action]')
  if (actionEl) { const fn = ACTIONS[actionEl.dataset.action]; if (fn) fn(); return }

  const remove = e.target.closest('[data-remove]')
  if (remove) { window.api.removeFromQueue(remove.dataset.remove); return }
  const retry = e.target.closest('[data-retry]')
  if (retry) { window.api.retryHistory(retry.dataset.retry); showToast('Imagem recolocada na fila.'); return }
  const postnow = e.target.closest('[data-postnow]')
  if (postnow) {
    window.api.postNow(postnow.dataset.postnow).then((r) => {
      if (r && r.ok) showToast('Postado no Status!')
      else showToast('Falha: ' + (r && r.error ? r.error : 'erro'))
    })
    return
  }

  const tab = e.target.closest('.tab')
  if (tab) switchTab(tab.dataset.tab)
  const mode = e.target.closest('.mode-card')
  if (mode && sched) { sched.mode = mode.dataset.mode; renderSchedule() }
})

$('#sortSelect').addEventListener('change', (e) => { folder.sort = e.target.value; renderFolder() })
$('#customInterval').addEventListener('input', (e) => {
  const v = parseInt(e.target.value, 10)
  if (!isNaN(v) && v > 0 && sched) { sched.intervalMinutes = v; renderSchedule() }
})
$('#repeatToggle').addEventListener('change', (e) => window.api.saveConfig({ repeatQueue: e.target.checked }))
$('#skipToggle').addEventListener('change', (e) => window.api.saveConfig({ skipAlreadyPosted: e.target.checked }))

function escapeHtml (s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

// ---------- Inicializacao ----------
window.api.onState((s) => { state = s; render() })
window.api.onToast((msg) => showToast(msg))
window.api.getState().then((s) => { state = s; render() })

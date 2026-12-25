// DynamicBar dashboard — control & permissions for the system-wide overlay.
//
// Talks to the native DynamicBarPlugin on Android (permission checks,
// system settings intents, keep-alive service, live media state). In the
// browser preview the bridge falls back to a simulation, and the preview
// pill plays a local demo session so the animation can be tested.

import './style.css'
import { DynamicBar, isNative } from './bridge.js'

/* ── elements ───────────────────────────────────────────────────────────── */
const $ = (id) => document.getElementById(id)
const els = {
  engineLed: $('engineLed'), engineLabel: $('engineLabel'),
  topLedListener: $('topLedListener'), topLedOverlay: $('topLedOverlay'), topLedService: $('topLedService'),
  clockLabel: $('clockLabel'), phoneClock: $('phoneClock'),

  cardListener: $('cardListener'), switchListener: $('switchListener'), btnListener: $('btnListener'),
  ledListener: $('ledListener'), stateLabelListener: $('stateLabelListener'), detailListener: $('detailListener'),

  cardOverlay: $('cardOverlay'), switchOverlay: $('switchOverlay'), btnOverlay: $('btnOverlay'),
  ledOverlay: $('ledOverlay'), stateLabelOverlay: $('stateLabelOverlay'), detailOverlay: $('detailOverlay'),

  cardService: $('cardService'), switchService: $('switchService'), btnService: $('btnService'),
  ledService: $('ledService'), stateLabelService: $('stateLabelService'), detailService: $('detailService'),
  stateLabelNotif: $('stateLabelNotif'), btnNotif: $('btnNotif'),

  readinessCount: $('readinessCount'), readinessText: $('readinessText'),
  readyDots: [$('readyDot1'), $('readyDot2'), $('readyDot3')],

  phoneStage: $('phoneStage'), previewBadge: $('previewBadge'),
  previewPill: $('previewPill'), previewThumbText: $('previewThumbText'),
  previewTitle: $('previewTitle'), previewArtist: $('previewArtist'),
  previewPlayBtn: $('previewPlayBtn'), previewPlayIcon: $('previewPlayIcon'), previewPauseIcon: $('previewPauseIcon'),
  previewExpanded: $('previewExpanded'), expThumbText: $('expThumbText'),
  expTitle: $('expTitle'), expArtist: $('expArtist'), expSource: $('expSource'),
  expSeekFill: $('expSeekFill'), expTimeNow: $('expTimeNow'), expTimeTotal: $('expTimeTotal'),
  btnExpCollapse: $('btnExpCollapse'),
  previewPrevBtn: $('previewPrevBtn'), previewNextBtn: $('previewNextBtn'),
  previewExpPlayBtn: $('previewExpPlayBtn'), expPlayIcon: $('expPlayIcon'), expPauseIcon: $('expPauseIcon'),
  sourceChips: $('sourceChips'),

  roBadge: $('roBadge'), roSource: $('roSource'), roState: $('roState'),
  roTitle: $('roTitle'), roArtist: $('roArtist'), roPosition: $('roPosition'), roDuration: $('roDuration'),

  statusLine: $('statusLine'), statusLed: $('statusLed'),
}
const titleWrap = els.previewTitle.parentElement

/* ── simulation catalogue (web preview / no live session) ───────────────── */
const SIM_TRACKS = [
  { source: 'YouTube Music', title: 'Midnight Drive (Official Audio)', artist: 'Neon Coast', durationMs: 214_000, initials: 'NC' },
  { source: 'Spotify', title: 'Glasshouse', artist: 'Ava Meridian', durationMs: 187_000, initials: 'AM' },
  { source: 'Chrome · Tab Audio', title: 'LoFi Beats to Code To — 24/7 Stream', artist: 'Tab Audio', durationMs: 1_930_000, initials: 'TA' },
  { source: 'JioSaavn', title: 'Raasta (From "Highway")', artist: 'Arjun Mehta', durationMs: 243_000, initials: 'AR' },
]

/* ── state ──────────────────────────────────────────────────────────────── */
let status = {
  notificationListener: false, overlay: false, postNotifications: false, serviceRunning: false,
}
let media = null            // last native media-state event/snapshot
let mediaBasePos = 0        // positionMs from last native event
let mediaBaseAt = Date.now()
let lastLiveTitle = ''
let expanded = false

let simIndex = 0
let simPosMs = 41_000
let simPlaying = true

/* ── helpers ────────────────────────────────────────────────────────────── */
function setStatus(msg) { els.statusLine.textContent = msg }
function setText(el, val) { if (el && el.textContent !== val) el.textContent = val }

function fmt(ms) {
  const totalSec = Math.max(0, Math.floor((ms || 0) / 1000))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`
}

function initialsOf(title) {
  const words = String(title || '').replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean)
  return ((words[0]?.[0] ?? 'D') + (words[1]?.[0] ?? '')).toUpperCase()
}

function liveActive() {
  return isNative && media && media.hasMedia
}

function currentDisplay() {
  if (liveActive()) {
    let pos = mediaBasePos
    if (media.isPlaying) pos += Date.now() - mediaBaseAt
    if (media.durationMs > 0) pos = Math.min(pos, media.durationMs)
    return {
      live: true,
      title: media.title || 'Unknown title',
      artist: media.artist || '',
      source: media.sourceLabel || media.sourcePackage || 'Media session',
      durationMs: media.durationMs || 0,
      positionMs: pos,
      playing: !!media.isPlaying,
      initials: initialsOf(media.title),
    }
  }
  const t = SIM_TRACKS[simIndex]
  return {
    live: false,
    title: t.title,
    artist: t.artist,
    source: t.source,
    durationMs: t.durationMs,
    positionMs: simPosMs,
    playing: simPlaying,
    initials: t.initials,
  }
}

/* ── clocks ─────────────────────────────────────────────────────────────── */
function tickClock() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  setText(els.clockLabel, `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`)
  setText(els.phoneClock, `${d.getHours()}:${pad(d.getMinutes())}`)
}
tickClock()
setInterval(tickClock, 1000)

/* ── permission / service status rendering ──────────────────────────────── */
function renderStatus() {
  const listenerOn = !!status.notificationListener
  const overlayOn = !!status.overlay
  const serviceOn = !!status.serviceRunning
  const notifOn = !!status.postNotifications

  els.engineLed.classList.toggle('on', isNative)
  setText(els.engineLabel, isNative ? 'NATIVE' : 'WEB PREVIEW')

  for (const [on, sw, card, led, topLed] of [
    [listenerOn, els.switchListener, els.cardListener, els.ledListener, els.topLedListener],
    [overlayOn, els.switchOverlay, els.cardOverlay, els.ledOverlay, els.topLedOverlay],
    [serviceOn, els.switchService, els.cardService, els.ledService, els.topLedService],
  ]) {
    sw.classList.toggle('on', on)
    sw.setAttribute('aria-checked', String(on))
    card.classList.toggle('active', on)
    led.classList.toggle('on', on)
    if (topLed) topLed.classList.toggle('on', on)
  }

  setText(els.stateLabelListener, listenerOn ? 'GRANTED' : 'DENIED')
  setText(els.detailListener, listenerOn ? 'MediaMonitorService · bound' : 'DynamicBar Media Monitor · not bound')
  setText(els.stateLabelOverlay, overlayOn ? 'GRANTED' : 'DENIED')
  setText(els.detailOverlay, overlayOn ? 'SYSTEM_ALERT_WINDOW · on' : 'SYSTEM_ALERT_WINDOW · off')
  setText(els.stateLabelService, serviceOn ? 'RUNNING' : 'STOPPED')
  setText(els.detailService, serviceOn ? 'FGS · mediaPlayback · wake-lock armed' : 'FGS · mediaPlayback · wake-lock released')
  els.btnService.textContent = serviceOn ? 'STOP SERVICE' : 'START SERVICE'
  els.btnService.classList.toggle('danger', serviceOn)

  setText(els.stateLabelNotif, notifOn ? 'GRANTED' : 'PENDING')
  els.btnNotif.disabled = notifOn
  els.btnNotif.textContent = notifOn ? 'NOTIFICATIONS ON' : 'ENABLE NOTIFICATIONS'

  const count = [listenerOn, overlayOn, serviceOn].filter(Boolean).length
  setText(els.readinessCount, `${count} / 3 ACTIVE`)
  els.readyDots.forEach((d, i) => d.classList.toggle('on', [listenerOn, overlayOn, serviceOn][i]))
  const readyText = !listenerOn || !overlayOn
    ? 'PERMISSIONS REQUIRED'
    : !serviceOn ? 'READY — START SERVICE' : 'ALL SYSTEMS GO'
  setText(els.readinessText, readyText)
  els.readinessText.classList.toggle('ready', readyText === 'ALL SYSTEMS GO')

  els.statusLed.classList.toggle('blink', serviceOn)
}

async function refreshStatus() {
  try {
    const s = await DynamicBar.getStatus()
    if (s) { status = s; renderStatus() }
  } catch { /* native bridge unavailable — keep last known state */ }
}

async function refreshMedia() {
  if (!isNative) return
  try {
    const m = await DynamicBar.getMediaState()
    if (m) {
      media = m
      mediaBasePos = m.positionMs || 0
      mediaBaseAt = Date.now()
      renderMedia()
    }
  } catch { /* noop */ }
}

/* ── media / preview rendering ──────────────────────────────────────────── */
function renderDynamicTimes(d) {
  setText(els.expTimeNow, fmt(d.positionMs))
  setText(els.expTimeTotal, fmt(d.durationMs))
  setText(els.roPosition, fmt(d.positionMs))
  setText(els.roDuration, fmt(d.durationMs))
  const ratio = d.durationMs > 0 ? Math.min(1, d.positionMs / d.durationMs) : 0
  const pct = `${(ratio * 100).toFixed(2)}%`
  if (els.expSeekFill.style.width !== pct) els.expSeekFill.style.width = pct
}

function renderMedia() {
  const d = currentDisplay()

  setText(els.previewTitle, d.title)
  setText(els.previewArtist, d.artist || 'Unknown artist')
  setText(els.expTitle, d.title)
  setText(els.expArtist, d.artist || 'Unknown artist')
  setText(els.expSource, `VIA ${d.source.toUpperCase()}`)
  setText(els.previewThumbText, d.initials)
  setText(els.expThumbText, d.initials)

  for (const [play, pause] of [
    [els.previewPlayIcon, els.previewPauseIcon],
    [els.expPlayIcon, els.expPauseIcon],
  ]) {
    play.style.display = d.playing ? 'none' : ''
    pause.style.display = d.playing ? '' : 'none'
  }

  els.phoneStage.classList.toggle('playing', d.playing)

  setText(els.previewBadge, d.live ? 'LIVE FEED' : 'SIMULATION')
  els.previewBadge.classList.toggle('live', d.live)
  setText(els.roBadge, d.live ? 'LIVE' : 'SIM')
  els.roBadge.classList.toggle('live', d.live)

  setText(els.roSource, d.source)
  setText(els.roState, d.playing ? 'PLAYING' : 'PAUSED')
  setText(els.roTitle, d.title)
  setText(els.roArtist, d.artist || '—')

  renderDynamicTimes(d)

  // Overflow → marquee scroll on the collapsed pill title.
  requestAnimationFrame(() => {
    titleWrap.classList.toggle('scroll', els.previewTitle.scrollWidth > titleWrap.clientWidth + 4)
  })
}

function setExpanded(v) {
  expanded = v
  els.phoneStage.classList.toggle('expanded', v)
  els.previewExpanded.setAttribute('aria-hidden', String(!v))
  if (v) renderMedia()
}

/* ── transport (preview pill → real session on phone, simulation on web) ── */
function simAdvance(delta) {
  simIndex = ((simIndex + delta) % SIM_TRACKS.length + SIM_TRACKS.length) % SIM_TRACKS.length
  simPosMs = 0
  document.querySelectorAll('#sourceChips .chip').forEach((c) => {
    c.classList.toggle('active', c.dataset.source === SIM_TRACKS[simIndex].source)
  })
}

async function dispatchControl(action) {
  if (liveActive()) {
    try {
      const r = await DynamicBar.controlMedia({ action })
      if (r && typeof r.positionMs === 'number') {
        mediaBasePos = r.positionMs
        mediaBaseAt = Date.now()
      }
      setStatus(`DISPATCHED ${action.toUpperCase()} → ${media.sourceLabel || media.sourcePackage || 'MEDIA APP'}`)
    } catch {
      setStatus('TRANSPORT DISPATCH FAILED — CHECK LISTENER ACCESS')
    }
    renderMedia()
    return
  }
  // Web preview / simulation
  if (action === 'toggle') simPlaying = !simPlaying
  else if (action === 'next') simAdvance(1)
  else if (action === 'previous') {
    if (simPosMs > 3000) simPosMs = 0
    else simAdvance(-1)
  }
  renderMedia()
}

/* ── wiring: permission cards ───────────────────────────────────────────── */
async function openListenerSettings() {
  setStatus('OPENING NOTIFICATION LISTENER SETTINGS…')
  try {
    const s = await DynamicBar.openNotificationListenerSettings()
    if (s) { status = s; renderStatus() }
    setStatus(isNative
      ? 'FIND "DYNAMICBAR MEDIA MONITOR" AND SWITCH IT ON — THEN RETURN HERE.'
      : 'SIMULATED — LISTENER ACCESS GRANTED (WEB PREVIEW).')
  } catch {
    setStatus('COULD NOT OPEN SETTINGS — OPEN APP SETTINGS MANUALLY.')
  }
  refreshStatus()
}

async function openOverlaySettings() {
  setStatus('OPENING "DISPLAY OVER OTHER APPS" SETTINGS…')
  try {
    const s = await DynamicBar.openOverlaySettings()
    if (s) { status = s; renderStatus() }
    setStatus(isNative
      ? 'ENABLE "ALLOW DISPLAY OVER OTHER APPS" FOR DYNAMICBAR — THEN RETURN HERE.'
      : 'SIMULATED — OVERLAY PERMISSION GRANTED (WEB PREVIEW).')
  } catch {
    setStatus('COULD NOT OPEN SETTINGS — OPEN APP SETTINGS MANUALLY.')
  }
  refreshStatus()
}

async function toggleService() {
  if (status.serviceRunning) {
    setStatus('STOPPING KEEP-ALIVE SERVICE…')
    try {
      const s = await DynamicBar.stopKeepAlive()
      if (s) { status = s; renderStatus() }
    } catch { /* noop */ }
    setStatus('KEEP-ALIVE SERVICE STOPPED — OVERLAY DISMISSED.')
    refreshStatus()
    return
  }
  setStatus('STARTING KEEP-ALIVE SERVICE…')
  if (isNative && status.postNotifications === false) {
    try { await DynamicBar.requestNotificationPermission() } catch { /* user can enable later */ }
  }
  try {
    const s = await DynamicBar.startKeepAlive()
    if (s) { status = s; renderStatus() }
  } catch {
    setStatus('SERVICE START FAILED — CHECK PERMISSIONS AND RETRY.')
  }
  if (!status.notificationListener || !status.overlay) {
    setStatus('SERVICE RUNNING — GRANT LISTENER + OVERLAY FOR THE PILL TO DRAW.')
  } else {
    setStatus('KEEP-ALIVE RUNNING — PLAY MUSIC IN ANY APP TO SEE THE PILL.')
  }
  refreshStatus()
  refreshMedia()
}

els.btnListener.addEventListener('click', openListenerSettings)
els.switchListener.addEventListener('click', openListenerSettings)
els.btnOverlay.addEventListener('click', openOverlaySettings)
els.switchOverlay.addEventListener('click', openOverlaySettings)
els.btnService.addEventListener('click', toggleService)
els.switchService.addEventListener('click', toggleService)

els.btnNotif.addEventListener('click', async () => {
  try {
    const r = await DynamicBar.requestNotificationPermission()
    if (r && r.granted !== undefined) status.postNotifications = r.granted
    renderStatus()
    setStatus(r && r.granted ? 'NOTIFICATIONS ENABLED — MEDIA NOTIFICATION WILL SHOW.' : 'NOTIFICATION PERMISSION NOT GRANTED.')
  } catch {
    setStatus('OPENING NOTIFICATION SETTINGS…')
    try { await DynamicBar.openNotificationSettings() } catch { /* noop */ }
  }
  refreshStatus()
})

/* ── wiring: preview pill ───────────────────────────────────────────────── */
els.previewPill.addEventListener('click', () => setExpanded(true))
els.btnExpCollapse.addEventListener('click', () => setExpanded(false))
els.previewPlayBtn.addEventListener('click', (e) => {
  e.stopPropagation()
  dispatchControl('toggle')
})
els.previewExpPlayBtn.addEventListener('click', () => dispatchControl('toggle'))
els.previewPrevBtn.addEventListener('click', () => dispatchControl('previous'))
els.previewNextBtn.addEventListener('click', () => dispatchControl('next'))

els.sourceChips.addEventListener('click', (e) => {
  const chip = e.target.closest('.chip')
  if (!chip) return
  if (liveActive()) {
    setStatus('LIVE FEED ACTIVE — SIMULATION SOURCE LOCKED WHILE REAL MEDIA PLAYS.')
    return
  }
  const idx = SIM_TRACKS.findIndex((t) => t.source === chip.dataset.source)
  if (idx < 0) return
  simIndex = idx
  simPosMs = 0
  document.querySelectorAll('#sourceChips .chip').forEach((c) => c.classList.toggle('active', c === chip))
  renderMedia()
  setStatus(`SIM SOURCE — ${chip.dataset.source.toUpperCase()} · ${SIM_TRACKS[idx].artist.toUpperCase()}`)
})

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && expanded) setExpanded(false)
})

/* ── native media events + lifecycle refresh ────────────────────────────── */
try {
  const handle = DynamicBar.addListener('mediaStateChanged', (m) => {
    if (!m) return
    media = m
    if (typeof m.positionMs === 'number') mediaBasePos = m.positionMs
    mediaBaseAt = Date.now()
    renderMedia()
    if (m.hasMedia && m.title && m.title !== lastLiveTitle) {
      lastLiveTitle = m.title
      setStatus(`LIVE — "${m.title.toUpperCase()}" · ${(m.artist || '').toUpperCase()}`)
    }
  })
  if (handle && typeof handle.catch === 'function') handle.catch(() => {})
} catch { /* web preview uses the simulation ticker instead */ }

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { refreshStatus(); refreshMedia() }
})
window.addEventListener('focus', () => { refreshStatus(); refreshMedia() })

/* ── simulation ticker (advances demo playback, updates seek) ───────────── */
setInterval(() => {
  if (!liveActive() && simPlaying) {
    simPosMs += 500
    if (simPosMs >= SIM_TRACKS[simIndex].durationMs) simAdvance(1)
  }
  renderDynamicTimes(currentDisplay())
}, 500)

/* ── status polling while the dashboard is open (native only) ───────────── */
if (isNative) setInterval(() => { refreshStatus(); refreshMedia() }, 2500)

/* ── boot ───────────────────────────────────────────────────────────────── */
renderStatus()
renderMedia()
refreshStatus()
refreshMedia()
setStatus(isNative
  ? 'READY — GRANT BOTH PERMISSIONS, START THE SERVICE, THEN PLAY MUSIC ANYWHERE.'
  : 'WEB PREVIEW — TOGGLES SIMULATE ANDROID GRANTS. INSTALL THE APK FOR THE REAL SYSTEM OVERLAY.')

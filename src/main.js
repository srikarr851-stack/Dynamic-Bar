import './style.css'
import { DEMO_TRACKS, formatTime } from './playlist.js'
import { Player } from './player.js'

/* ── state ──────────────────────────────────────────────────────────────── */
const tracks = [...DEMO_TRACKS]
let expanded = false
let seeking = false // true while dragging the expanded seek slider

/* ── dom ────────────────────────────────────────────────────────────────── */
const $ = (id) => document.getElementById(id)
const els = {
  queueList: $('queueList'),
  queueCount: $('queueCount'),
  engineLed: $('engineLed'),
  engineLabel: $('engineLabel'),
  stateLabel: $('stateLabel'),
  clockLabel: $('clockLabel'),
  statusLine: $('statusLine'),
  crumbTrack: $('crumbTrack'),
  artPlate: $('artPlate'),
  stageArt: $('stageArt'),
  artPlateLabel: $('artPlateLabel'),
  artLed: $('artLed'),
  metaKicker: $('metaKicker'),
  metaTitle: $('metaTitle'),
  metaArtist: $('metaArtist'),
  waveCanvas: $('waveCanvas'),
  timeNow: $('timeNow'),
  timeTotal: $('timeTotal'),
  playBtn: $('playBtn'),
  playIcon: $('playIcon'),
  pauseIcon: $('pauseIcon'),
  prevBtn: $('prevBtn'),
  nextBtn: $('nextBtn'),
  loopBtn: $('loopBtn'),
  loopBadge: $('loopBadge'),
  volSlider: $('volSlider'),
  specBpm: $('specBpm'),
  specKey: $('specKey'),
  specFmt: $('specFmt'),
  specLen: $('specLen'),
  fileInput: $('fileInput'),
  expandTopBtn: $('expandTopBtn'),
  dynamicBar: $('dynamicBar'),
  barScrim: $('barScrim'),
  barCollapsed: $('barCollapsed'),
  barThumbBtn: $('barThumbBtn'),
  barTextBtn: $('barTextBtn'),
  barArt: $('barArt'),
  barTitle: $('barTitle'),
  barArtist: $('barArtist'),
  barTime: $('barTime'),
  barPlayBtn: $('barPlayBtn'),
  barPlayIcon: $('barPlayIcon'),
  barPauseIcon: $('barPauseIcon'),
  barExpandBtn: $('barExpandBtn'),
  barExpanded: $('barExpanded'),
  barCollapseBtn: $('barCollapseBtn'),
  expArt: $('expArt'),
  expKicker: $('expKicker'),
  expTitle: $('expTitle'),
  expArtist: $('expArtist'),
  expSeek: $('expSeek'),
  expTimeNow: $('expTimeNow'),
  expTimeTotal: $('expTimeTotal'),
  expPrevBtn: $('expPrevBtn'),
  expPlayBtn: $('expPlayBtn'),
  expPlayIcon: $('expPlayIcon'),
  expPauseIcon: $('expPauseIcon'),
  expNextBtn: $('expNextBtn'),
  expLoopBtn: $('expLoopBtn'),
  expLoopBadge: $('expLoopBadge'),
}

/* ── helpers ────────────────────────────────────────────────────────────── */
function setStatus(msg) {
  els.statusLine.textContent = msg
}

function pad2(n) {
  return String(n).padStart(2, '0')
}

function tickClock() {
  const d = new Date()
  els.clockLabel.textContent = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}
tickClock()
setInterval(tickClock, 1000)

/** Deterministic pseudo-waveform bars for a track (seeded). */
function waveBars(seed, count = 96) {
  let s = seed * 9301 + 49297
  const rnd = () => {
    s = (s * 9301 + 49297) % 233280
    return s / 233280
  }
  const bars = []
  for (let i = 0; i < count; i++) {
    const env = 0.35 + 0.65 * Math.abs(Math.sin(i * 0.11 + seed))
    bars.push(Math.max(0.08, Math.min(1, (0.25 + rnd() * 0.75) * env)))
  }
  return bars
}

let currentBars = waveBars(tracks[0].seed)
let progressRatio = 0
let analyserData = null

function drawWave() {
  const canvas = els.waveCanvas
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const w = canvas.clientWidth
  const h = 72
  if (canvas.width !== w * dpr) {
    canvas.width = w * dpr
    canvas.height = h * dpr
  }
  const ctx = canvas.getContext('2d')
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, w, h)

  const n = currentBars.length
  const gap = 2
  const bw = (w - gap * (n - 1)) / n
  const played = Math.floor(progressRatio * n)

  for (let i = 0; i < n; i++) {
    let v = currentBars[i]
    // Live analyser modulation when available (web engine only).
    if (analyserData && player.playing) {
      const bin = Math.floor((i / n) * (analyserData.length - 1))
      v = Math.max(0.06, Math.min(1, analyserData[bin] / 255))
    }
    const bh = Math.max(3, v * (h - 8))
    const x = i * (bw + gap)
    const y = (h - bh) / 2
    ctx.fillStyle = i <= played ? '#FF4D00' : '#3A3A44'
    ctx.fillRect(x, y, bw, bh)
  }
}

/* ── player ─────────────────────────────────────────────────────────────── */
const player = new Player(tracks, {
  onEngine(name) {
    els.engineLabel.textContent = name === 'native' ? 'NATIVE' : 'WEB'
    els.engineLed.classList.toggle('on', name === 'native')
  },
  onStatus: setStatus,
  onTrack(i) {
    renderTrackMeta(i)
    renderQueue()
    currentBars = waveBars(tracks[i].seed ?? i + 1)
    progressRatio = 0
    drawWave()
  },
  onPlayState(playing) {
    els.stateLabel.textContent = playing ? 'PLAYING' : 'PAUSED'
    els.engineLed.classList.toggle('blink', playing)
    els.artLed.classList.toggle('led-orange', playing)
    els.artPlate.classList.toggle('playing', playing)
    els.dynamicBar.classList.toggle('playing', playing)
    for (const [play, pause] of [
      [els.playIcon, els.pauseIcon],
      [els.barPlayIcon, els.barPauseIcon],
      [els.expPlayIcon, els.expPauseIcon],
    ]) {
      play.style.display = playing ? 'none' : ''
      pause.style.display = playing ? '' : 'none'
    }
    renderQueue()
    drawWave()
  },
  onTime(cur, dur) {
    progressRatio = dur > 0 ? cur / dur : 0
    els.timeNow.textContent = formatTime(cur)
    els.barTime.textContent = formatTime(cur)
    els.expTimeNow.textContent = formatTime(cur)
    if (!seeking) els.expSeek.value = String(Math.round(progressRatio * 1000))
    drawWave()
  },
  onDuration(dur) {
    els.timeTotal.textContent = formatTime(dur)
    els.expTimeTotal.textContent = formatTime(dur)
    els.specLen.textContent = formatTime(dur)
  },
})

/* WebAudio analyser for live waveform (web engine only, best-effort). */
let audioCtx = null
let analyser = null
function ensureAnalyser() {
  if (analyser || !player.audio) return
  try {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)()
    analyser = audioCtx.createAnalyser()
    analyser.fftSize = 128
    const src = audioCtx.createMediaElementSource(player.audio)
    src.connect(analyser)
    analyser.connect(audioCtx.destination)
    analyserData = new Uint8Array(analyser.frequencyBinCount)
  } catch {
    analyser = null
    analyserData = null
  }
}
setInterval(() => {
  if (analyser && player.playing) {
    analyser.getByteFrequencyData(analyserData)
    drawWave()
  }
}, 90)

/* ── rendering ──────────────────────────────────────────────────────────── */
function renderTrackMeta(i) {
  const t = tracks[i]
  if (!t) return
  els.crumbTrack.textContent = `TRK ${pad2(i + 1)} — ${pad2(tracks.length)}`
  els.stageArt.src = t.art
  els.barArt.src = t.art
  els.expArt.src = t.art
  els.artPlateLabel.textContent = t.local ? 'LOCAL FILE' : 'SIDE A · 33⅓'
  els.metaKicker.textContent = `${t.artist} — ${t.album}`.toUpperCase()
  els.metaTitle.textContent = t.title
  els.metaArtist.textContent = t.artist
  els.expKicker.textContent = `${t.artist} — ${t.album}`.toUpperCase()
  els.expTitle.textContent = t.title
  els.expArtist.textContent = t.artist
  els.specBpm.textContent = t.bpm
  els.specKey.textContent = t.key
  els.specFmt.textContent = t.fmt
  els.barTitle.textContent = t.title
  els.barArtist.textContent = t.artist
  // Marquee only when the title overflows the pill.
  requestAnimationFrame(() => {
    const mq = els.barTitle.parentElement
    mq.classList.toggle('scroll', els.barTitle.scrollWidth > mq.clientWidth + 4)
  })
}

function renderQueue() {
  els.queueCount.textContent = `${pad2(tracks.length)} TRK`
  els.queueList.innerHTML = ''
  tracks.forEach((t, i) => {
    const li = document.createElement('li')
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'queue-item' + (i === player.index ? ' active' : '') + (i === player.index && player.playing ? ' playing' : '')
    btn.setAttribute('aria-label', `Play ${t.title} by ${t.artist}`)
    btn.innerHTML = `
      <span class="q-idx">${pad2(i + 1)}</span>
      <img class="q-thumb" src="${t.art}" alt="" />
      <span class="q-meta">
        <span class="q-title">${escapeHtml(t.title)}</span>
        <span class="q-artist">${escapeHtml(t.artist)}</span>
      </span>
      <span class="q-right">
        <span class="q-dur">${i === player.index && player.duration ? formatTime(player.duration) : t.fmt}</span>
        <span class="q-bars" aria-hidden="true"><i></i><i></i><i></i></span>
      </span>`
    btn.addEventListener('click', () => {
      ensureAnalyser()
      audioCtx?.resume?.().catch(() => {})
      player.playTrack(i)
      setStatus(`LOADED — "${t.title.toUpperCase()}" · ${t.artist.toUpperCase()}`)
    })
    li.appendChild(btn)
    els.queueList.appendChild(li)
  })
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

/* ── dynamic bar expand / collapse ──────────────────────────────────────── */
function setExpanded(v) {
  expanded = v
  els.dynamicBar.classList.toggle('expanded', v)
  els.barScrim.hidden = !v
  requestAnimationFrame(() => els.barScrim.classList.toggle('show', v))
  els.barExpanded.setAttribute('aria-hidden', String(!v))
  if (v) els.expSeek.focus({ preventScroll: true })
}

els.barThumbBtn.addEventListener('click', () => setExpanded(true))
els.barTextBtn.addEventListener('click', () => setExpanded(true))
els.barExpandBtn.addEventListener('click', () => setExpanded(true))
els.expandTopBtn.addEventListener('click', () => setExpanded(true))
els.barCollapseBtn.addEventListener('click', () => setExpanded(false))
els.barScrim.addEventListener('click', () => setExpanded(false))

/* ── transport wiring ───────────────────────────────────────────────────── */
function bindTransport(playBtn, prevBtn, nextBtn, loopBtn, loopBadge) {
  playBtn.addEventListener('click', () => {
    ensureAnalyser()
    audioCtx?.resume?.().catch(() => {})
    player.toggle()
  })
  prevBtn.addEventListener('click', () => player.prev())
  nextBtn.addEventListener('click', () => player.next())
  loopBtn.addEventListener('click', () => cycleLoop(loopBtn, loopBadge))
}

function cycleLoop(btn, badge) {
  const order = ['off', 'all', 'one']
  const next = order[(order.indexOf(player.getLoopMode()) + 1) % order.length]
  player.setLoopMode(next)
  for (const [b, bd] of [[els.loopBtn, els.loopBadge], [els.expLoopBtn, els.expLoopBadge]]) {
    b.classList.toggle('active', next !== 'off')
    b.title = `Loop: ${next}`
    bd.hidden = next !== 'one'
  }
  setStatus(`LOOP MODE — ${next.toUpperCase()}`)
}

bindTransport(els.playBtn, els.prevBtn, els.nextBtn, els.loopBtn, els.loopBadge)
bindTransport(els.expPlayBtn, els.expPrevBtn, els.expNextBtn, els.expLoopBtn, els.expLoopBadge)

els.barPlayBtn.addEventListener('click', (e) => {
  e.stopPropagation()
  ensureAnalyser()
  audioCtx?.resume?.().catch(() => {})
  player.toggle()
})

els.volSlider.addEventListener('input', (e) => {
  player.setVolume(Number(e.target.value) / 100)
})

/* expanded seek slider */
els.expSeek.addEventListener('pointerdown', () => { seeking = true })
els.expSeek.addEventListener('pointerup', () => { seeking = false })
els.expSeek.addEventListener('input', (e) => {
  const ratio = Number(e.target.value) / 1000
  player.seek(ratio * (player.duration || 0))
})

/* waveform click-to-seek */
els.waveCanvas.addEventListener('click', (e) => {
  const rect = els.waveCanvas.getBoundingClientRect()
  const ratio = (e.clientX - rect.left) / rect.width
  player.seek(ratio * (player.duration || 0))
})

window.addEventListener('resize', drawWave)

/* ── local file upload ──────────────────────────────────────────────────── */
function localArt(title) {
  const initials = title.replace(/[^A-Za-z0-9 ]/g, '').trim().slice(0, 2).toUpperCase() || 'AU'
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="#18181C"/><rect x="24" y="24" width="352" height="352" fill="none" stroke="#2A2A32"/><circle cx="200" cy="200" r="90" fill="none" stroke="#FF4D00" stroke-width="2"/><text x="200" y="215" text-anchor="middle" font-family="monospace" font-size="64" fill="#F4F4F6">${initials}</text><text x="200" y="362" text-anchor="middle" font-family="monospace" font-size="13" letter-spacing="4" fill="#8A8A96">LOCAL FILE</text></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

els.fileInput.addEventListener('change', async (e) => {
  const files = [...e.target.files].filter((f) => f.type.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(f.name))
  if (files.length === 0) return
  const firstNewIndex = tracks.length
  for (const f of files) {
    const title = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Untitled'
    tracks.push({
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title,
      artist: 'Local File',
      album: 'Uploaded',
      src: URL.createObjectURL(f),
      nativePath: '',
      art: localArt(title),
      bpm: '—',
      key: '—',
      fmt: (f.name.split('.').pop() || 'AUD').toUpperCase(),
      local: true,
      seed: Math.floor(Math.random() * 90) + 10,
    })
  }
  await player.refreshNativeQueue()
  renderQueue()
  setStatus(`LOADED ${files.length} FILE${files.length > 1 ? 'S' : ''} — PLAYING "${tracks[firstNewIndex].title.toUpperCase()}"`)
  ensureAnalyser()
  audioCtx?.resume?.().catch(() => {})
  player.playTrack(firstNewIndex)
  e.target.value = ''
})

/* ── keyboard ───────────────────────────────────────────────────────────── */
document.addEventListener('keydown', (e) => {
  if (e.target.matches('input, textarea')) return
  if (e.code === 'Space') {
    e.preventDefault()
    ensureAnalyser()
    audioCtx?.resume?.().catch(() => {})
    player.toggle()
  } else if (e.key === 'ArrowRight') {
    player.seek(player.currentTime + 10)
  } else if (e.key === 'ArrowLeft') {
    player.seek(player.currentTime - 10)
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    player.next()
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    player.prev()
  } else if (e.key === 'Escape' && expanded) {
    setExpanded(false)
  }
})

/* ── boot ───────────────────────────────────────────────────────────────── */
renderTrackMeta(0)
renderQueue()
drawWave()
setStatus('READY — PRESS PLAY OR TAP A TRACK IN THE QUEUE.')

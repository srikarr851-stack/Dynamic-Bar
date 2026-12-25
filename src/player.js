// ─────────────────────────────────────────────────────────────────────────────
// PulseAudio dual-engine player
//   • Native (Android APK): @capgo/capacitor-native-audio → Media3/ExoPlayer
//     foreground service. Background + lock-screen playback, native queue.
//   • Web preview / fallback: HTMLAudioElement + navigator.mediaSession.
// Both engines report through the same callbacks so the Dynamic Bar, stage
// waveform and queue stay in sync regardless of which engine is live.
// ─────────────────────────────────────────────────────────────────────────────

import { Capacitor } from '@capacitor/core'
import { NativeAudio } from '@capgo/capacitor-native-audio'

const LOOP_MODES = ['off', 'all', 'one']

export class Player {
  /**
   * @param {Array} tracks  playlist (mutated in place when files are added)
   * @param {object} cb     { onTrack, onPlayState, onTime, onDuration, onEngine, onStatus }
   */
  constructor(tracks, cb = {}) {
    this.tracks = tracks
    this.cb = cb
    this.index = 0
    this.playing = false
    this.loopMode = 'off'
    this.volume = 0.8
    this.currentTime = 0
    this.duration = 0
    this.engine = 'web' // 'web' | 'native'
    this.nativeReady = false
    this.useNativeForCurrent = false

    // Web engine
    this.audio = new Audio()
    this.audio.preload = 'metadata'
    this.audio.volume = this.volume
    this._bindWebAudio()

    this._initNative()
    this._setupMediaSession()
  }

  get track() {
    return this.tracks[this.index]
  }

  /* ── native setup ─────────────────────────────────────────────────────── */
  async _initNative() {
    const isNative = Capacitor.isNativePlatform()
    if (!isNative) {
      this.cb.onEngine?.('web')
      this.cb.onStatus?.('WEB ENGINE — HTMLAUDIO + MEDIASESSION. OPEN THE APK FOR NATIVE BACKGROUND PLAYBACK.')
      return
    }
    try {
      await NativeAudio.configure({
        focus: true,
        background: true,
        showNotification: true,
        backgroundPlayback: true,
        progressInterval: 0.25,
        seekBackwardSeconds: 15,
        seekForwardSeconds: 30,
      })
      await this._bindNativeEvents()
      await this._syncNativeQueue()
      this.nativeReady = true
      this.engine = 'native'
      this.cb.onEngine?.('native')
      this.cb.onStatus?.('NATIVE ENGINE — MEDIA3/EXOPLAYER FOREGROUND SERVICE ACTIVE.')
    } catch (err) {
      console.warn('[PulseAudio] NativeAudio init failed, falling back to web:', err)
      this.nativeReady = false
      this.engine = 'web'
      this.cb.onEngine?.('web')
      this.cb.onStatus?.('NATIVE INIT FAILED — WEB ENGINE FALLBACK ACTIVE.')
    }
  }

  async _bindNativeEvents() {
    await NativeAudio.addListener('currentTime', (e) => {
      if (e.assetId === this.track?.id) {
        this.currentTime = e.currentTime
        this.cb.onTime?.(this.currentTime, this.duration)
      }
    })
    await NativeAudio.addListener('progress', (e) => {
      if (e.assetId === this.track?.id) {
        this.currentTime = e.position
        if (e.duration > 0) this.duration = e.duration
        this.cb.onTime?.(this.currentTime, this.duration)
        this.cb.onDuration?.(this.duration)
      }
    })
    await NativeAudio.addListener('playbackState', (e) => {
      if (e.assetId && this.track && e.assetId !== this.track.id) return
      if (typeof e.currentTime === 'number') this.currentTime = e.currentTime
      if (typeof e.duration === 'number' && e.duration > 0) {
        this.duration = e.duration
        this.cb.onDuration?.(this.duration)
      }
      this._setPlaying(e.isPlaying)
    })
    await NativeAudio.addListener('queueChange', (e) => {
      const i = this.tracks.findIndex((t) => t.id === e.assetId)
      if (i >= 0 && i !== this.index) this._selectIndex(i, { autoplay: true })
    })
    await NativeAudio.addListener('complete', () => {
      // Repeat handling is done natively via setRepeatMode; web handles its own.
      if (this.loopMode === 'off') this._setPlaying(false)
    })
  }

  _nativeQueueItems() {
    // Only bundled tracks can live in the native queue (uploaded object-URLs
    // fall back to the web engine — see _loadTrack).
    return this.tracks
      .filter((t) => !t.local)
      .map((t) => ({
        assetId: t.id,
        assetPath: t.nativePath,
        isUrl: false,
        volume: this.volume,
        notificationMetadata: {
          title: t.title,
          artist: t.artist,
          album: t.album,
          artworkUrl: t.art,
        },
      }))
  }

  async _syncNativeQueue() {
    if (!this.nativeReady && !Capacitor.isNativePlatform()) return
    try {
      const items = this._nativeQueueItems()
      if (items.length === 0) return
      await NativeAudio.setQueue({ items, startIndex: 0, autoPlay: false })
      await NativeAudio.setRepeatMode({ mode: this.loopMode })
      const first = this.tracks.findIndex((t) => !t.local)
      if (first >= 0) {
        try {
          const d = await NativeAudio.getDuration({ assetId: this.tracks[first].id })
          if (d.duration > 0 && this.index === first) {
            this.duration = d.duration
            this.cb.onDuration?.(this.duration)
          }
        } catch { /* duration resolves on first play */ }
      }
    } catch (err) {
      console.warn('[PulseAudio] setQueue failed:', err)
    }
  }

  /** Re-sync native queue after user files are added. */
  async refreshNativeQueue() {
    if (this.nativeReady) await this._syncNativeQueue()
  }

  /* ── web engine ───────────────────────────────────────────────────────── */
  _bindWebAudio() {
    const a = this.audio
    a.addEventListener('loadedmetadata', () => {
      this.duration = a.duration || 0
      this.cb.onDuration?.(this.duration)
    })
    a.addEventListener('timeupdate', () => {
      this.currentTime = a.currentTime
      this.cb.onTime?.(this.currentTime, this.duration)
    })
    a.addEventListener('play', () => this._setPlaying(true))
    a.addEventListener('pause', () => this._setPlaying(false))
    a.addEventListener('ended', () => this._handleEnded())
    a.addEventListener('error', () => {
      this.cb.onStatus?.(`ERROR LOADING "${this.track?.title ?? 'TRACK'}" — CHECK FILE FORMAT.`)
    })
  }

  _setupMediaSession() {
    if (!('mediaSession' in navigator)) return
    const ms = navigator.mediaSession
    ms.setActionHandler('play', () => this.play())
    ms.setActionHandler('pause', () => this.pause())
    ms.setActionHandler('previoustrack', () => this.prev())
    ms.setActionHandler('nexttrack', () => this.next())
    ms.setActionHandler('seekbackward', () => this.seek(this.currentTime - 10))
    ms.setActionHandler('seekforward', () => this.seek(this.currentTime + 10))
    ms.setActionHandler('seekto', (d) => this.seek(d.seekTime))
  }

  _updateMediaSession() {
    if (!('mediaSession' in navigator)) return
    const t = this.track
    if (!t) return
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title,
        artist: t.artist,
        album: t.album || 'PulseAudio',
        artwork: [{ src: t.art, sizes: '400x400', type: 'image/svg+xml' }],
      })
    } catch { /* artwork type may be rejected on some browsers */ }
  }

  _updatePositionState() {
    if (!('mediaSession' in navigator)) return
    try {
      navigator.mediaSession.setPositionState({
        duration: this.duration || 0,
        playbackRate: 1,
        position: Math.min(this.currentTime, this.duration || this.currentTime),
      })
    } catch { /* noop */ }
  }

  /* ── transport ────────────────────────────────────────────────────────── */
  _setPlaying(v) {
    if (this.playing === v) return
    this.playing = v
    this.cb.onPlayState?.(v)
    this._updatePositionState()
  }

  _selectIndex(i, { autoplay = false } = {}) {
    this.index = ((i % this.tracks.length) + this.tracks.length) % this.tracks.length
    this.currentTime = 0
    this.duration = 0
    this.cb.onTrack?.(this.index)
    this.cb.onTime?.(0, 0)
    this.cb.onDuration?.(0)
    this._updateMediaSession()
    if (autoplay) this._loadTrack(true)
  }

  async _loadTrack(autoplay) {
    const t = this.track
    if (!t) return
    const wantNative = this.nativeReady && !t.local

    if (wantNative) {
      // Stop web engine if it was playing an uploaded file.
      if (!this.audio.paused) this.audio.pause()
      this.useNativeForCurrent = true
      try {
        await NativeAudio.queueSelect({ assetId: t.id })
        try {
          const d = await NativeAudio.getDuration({ assetId: t.id })
          if (d.duration > 0) {
            this.duration = d.duration
            this.cb.onDuration?.(this.duration)
          }
        } catch { /* ok */ }
        if (autoplay) await NativeAudio.play({ assetId: t.id, volume: this.volume })
        else this._setPlaying(false)
        return
      } catch (err) {
        console.warn('[PulseAudio] native load failed, web fallback:', err)
        this.cb.onStatus?.('NATIVE LOAD FAILED — WEB FALLBACK FOR THIS TRACK.')
      }
    }

    // Web path (browser preview, uploaded files, or native fallback)
    this.useNativeForCurrent = false
    this.audio.src = t.src
    this.audio.loop = this.loopMode === 'one'
    this.audio.volume = this.volume
    if (autoplay) {
      this.audio.play().catch(() => {
        this.cb.onStatus?.('TAP PLAY TO START — BROWSER BLOCKED AUTOPLAY.')
      })
    }
  }

  /** Load a track and start playing it. */
  playTrack(i) {
    this._selectIndex(i, { autoplay: false })
    this._loadTrack(true)
  }

  async play() {
    const t = this.track
    if (!t) return
    if (this.useNativeForCurrent || (this.nativeReady && !t.local)) {
      try {
        await NativeAudio.play({ assetId: t.id, volume: this.volume })
        this._setPlaying(true)
        return
      } catch { /* fall through to web */ }
    }
    if (!this.audio.src) {
      this._loadTrack(true)
      return
    }
    this.audio.play().catch(() => {})
  }

  async pause() {
    const t = this.track
    if (this.useNativeForCurrent && t) {
      try { await NativeAudio.pause({ assetId: t.id }) } catch { /* noop */ }
      this._setPlaying(false)
      return
    }
    this.audio.pause()
  }

  async toggle() {
    this.playing ? await this.pause() : await this.play()
  }

  next() {
    this._selectIndex(this.index + 1, { autoplay: true })
  }

  prev() {
    // Standard behaviour: restart if >3s in, else go back.
    if (this.currentTime > 3) {
      this.seek(0)
      return
    }
    this._selectIndex(this.index - 1, { autoplay: true })
  }

  async seek(sec) {
    const t = this.track
    if (!t) return
    const target = Math.max(0, Math.min(sec, this.duration || sec))
    if (this.useNativeForCurrent) {
      try { await NativeAudio.setCurrentTime({ assetId: t.id, time: target }) } catch { /* noop */ }
    } else {
      try { this.audio.currentTime = target } catch { /* noop */ }
    }
    this.currentTime = target
    this.cb.onTime?.(target, this.duration)
    this._updatePositionState()
  }

  async setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v))
    this.audio.volume = this.volume
    const t = this.track
    if (this.useNativeForCurrent && t) {
      try { await NativeAudio.setVolume({ assetId: t.id, volume: Math.max(0.1, this.volume) }) } catch { /* noop */ }
    }
  }

  setLoopMode(mode) {
    if (!LOOP_MODES.includes(mode)) return
    this.loopMode = mode
    this.audio.loop = mode === 'one'
    if (this.nativeReady) {
      NativeAudio.setRepeatMode({ mode }).catch(() => {})
    }
  }

  getLoopMode() {
    return this.loopMode
  }

  _handleEnded() {
    this._setPlaying(false)
    if (this.loopMode === 'one') {
      this.audio.currentTime = 0
      this.audio.play().catch(() => {})
    } else if (this.loopMode === 'all') {
      this.next()
    } else if (this.index < this.tracks.length - 1) {
      this.next()
    }
    // 'off' + last track → stay stopped (native queue mirrors this).
  }
}

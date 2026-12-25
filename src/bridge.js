// DynamicBar Capacitor bridge.
//
// On Android this talks to the local Java plugin `DynamicBarPlugin`
// (registered in MainActivity). In the browser preview it falls back to a
// web implementation that simulates permission grants + service state so
// the dashboard can be tested end-to-end without a phone.

import { Capacitor, registerPlugin } from '@capacitor/core'

const listeners = new Map() // eventName -> Set<callback>

const webState = {
  notificationListener: false,
  overlay: false,
  postNotifications: true,
  serviceRunning: false,
}

function emit(eventName, data) {
  const set = listeners.get(eventName)
  if (!set) return
  for (const cb of set) {
    try { cb(data) } catch { /* noop */ }
  }
}

const webImplementation = {
  async getStatus() {
    return {
      ...webState,
      keepAlive: webState.serviceRunning,
      hasMedia: false,
      isPlaying: false,
      title: '',
      artist: '',
      album: '',
      sourcePackage: '',
      sourceLabel: '',
      durationMs: 0,
      positionMs: 0,
      playbackState: 0,
    }
  },
  async getMediaState() {
    return {
      hasMedia: false,
      isPlaying: false,
      title: '',
      artist: '',
      album: '',
      sourcePackage: '',
      sourceLabel: '',
      durationMs: 0,
      positionMs: 0,
      playbackState: 0,
    }
  },
  async openNotificationListenerSettings() {
    webState.notificationListener = true
    return this.getStatus()
  },
  async openOverlaySettings() {
    webState.overlay = true
    return this.getStatus()
  },
  async openNotificationSettings() {
    webState.postNotifications = true
    return this.getStatus()
  },
  async requestNotificationPermission() {
    webState.postNotifications = true
    const s = await this.getStatus()
    return { ...s, granted: true }
  },
  async startKeepAlive() {
    webState.serviceRunning = true
    return this.getStatus()
  },
  async stopKeepAlive() {
    webState.serviceRunning = false
    return this.getStatus()
  },
  async controlMedia({ action } = {}) {
    // No real media session exists in the web preview; the dashboard's
    // simulation layer handles play/pause locally.
    emit('mediaStateChanged', { hasMedia: false, isPlaying: false, action: action ?? 'toggle' })
    return { success: false, action: action ?? 'toggle' }
  },
  // registerPlugin() expects a non-promise handle for addListener wrappers.
  addListener(eventName, callback) {
    if (!listeners.has(eventName)) listeners.set(eventName, new Set())
    listeners.get(eventName).add(callback)
    return {
      remove: async () => { listeners.get(eventName)?.delete(callback) },
    }
  },
  async removeAllListeners() {
    listeners.clear()
  },
}

export const DynamicBar = registerPlugin('DynamicBar', { web: webImplementation })
export const isNative = Capacitor.isNativePlatform()

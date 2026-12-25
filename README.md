# DynamicBar

A lightweight Android system-utility APK that hooks into **any** media playing on the phone — YouTube, Chrome, Spotify, JioSaavn, and everything else — and draws a floating Dynamic Island pill over other apps. Tap the pill to expand it and control the real playback session from anywhere.

Audio keeps playing uninterrupted when you switch apps or lock the phone: a media-playback foreground service holds a partial wake-lock and an active keep-alive media session while media is playing.

## How it works

```
Any app playing audio (YouTube · Chrome · Spotify · JioSaavn …)
        │
        ▼
MediaMonitorService  (NotificationListenerService)
  └─ MediaSessionManager.getActiveSessions()  →  MediaController callbacks
  └─ extracts title / artist / album / artwork / PlaybackState
        │
        ▼
MediaState  (singleton store + transport dispatch)
        ├──► DynamicBarOverlayService
        │      ├─ WindowManager TYPE_APPLICATION_OVERLAY pill (top of screen)
        │      ├─ tap → expanded card (art, metadata, seek, prev/play/next)
        │      ├─ PARTIAL_WAKE_LOCK while playing
        │      ├─ own MediaSession keep-alive (mirrors the real session)
        │      └─ foreground notification with transport actions
        │
        └──► DynamicBarPlugin  (Capacitor bridge)
               └─ web dashboard: permission status, system-settings intents,
                  start/stop service, live mediaStateChanged events
```

Transport commands (play/pause/next/previous) from the pill, the notification,
the keep-alive session, or the dashboard are dispatched back to the active
app's `MediaController.TransportControls`.

## Setup (on the phone)

1. **Notification / Media Listener Access** — grants the monitor access to all
   media sessions. Opens Android's Notification access settings; enable
   **DynamicBar Media Monitor**.
2. **Display Over Other Apps** — lets the pill float over other apps
   (`SYSTEM_ALERT_WINDOW`). Opens Android's overlay-permission screen.
3. **Background Keep-Alive Service** — starts the foreground service
   (`mediaPlayback` type) with its ongoing media notification and wake-lock.
   On Android 13+ also grant **Post Notifications** so the notification shows.

Then play music in any app: the pill appears at the top of the screen.
Tap it to expand; tap the artwork (or the chevron in the web preview) to collapse.

> Tip: if your OEM kills background services aggressively, exempt DynamicBar
> from battery optimization in Android Settings → Apps → DynamicBar → Battery.

## Web dashboard

The Vite app is a tactile-hardware **Control & Permissions Dashboard**
(charcoal `#0E0E10`, hairlines `#2A2A32`, Signal Orange `#FF4D00`,
Space Grotesk + IBM Plex Mono) with the three permission/service toggles,
a readiness meter, and a **live preview** of the Dynamic Bar. In the browser
the toggles simulate Android grants and the preview plays a demo session
(YouTube Music / Spotify / Chrome tab / JioSaavn simulation sources). On the
phone the preview mirrors the real active media session and its buttons
dispatch real transport commands.

## Project structure

```
src/
  bridge.js   Capacitor bridge (native plugin + web-preview simulation)
  main.js     Dashboard logic: status polling, media events, preview pill
  style.css   Industrial dark-mode dashboard styles
index.html    Dashboard markup
android/app/src/main/java/com/dynamicbar/app/
  MainActivity.java               registers DynamicBarPlugin locally
  DynamicBarPlugin.java           Capacitor bridge: permissions, intents,
                                  service control, mediaStateChanged events
  MediaMonitorService.java        NotificationListenerService → MediaSessionManager
  MediaState.java                 shared snapshot store + command dispatch
  DynamicBarOverlayService.java   FGS + floating overlay + wake-lock + session
android/app/src/main/res/
  layout/overlay_bar.xml          collapsed pill + expanded card views
  drawable/                       pill/card shapes, controls, wave bars, icons
capacitor.config.ts               appId com.dynamicbar.app · webDir dist
.github/workflows/build-apk.yml   cloud debug-APK build
```

## Permissions (AndroidManifest)

- `SYSTEM_ALERT_WINDOW` — draw the overlay over other apps
- `FOREGROUND_SERVICE` + `FOREGROUND_SERVICE_MEDIA_PLAYBACK` — keep-alive FGS
- `WAKE_LOCK` — partial wake-lock while audio plays
- `POST_NOTIFICATIONS` — media notification / foreground-service notification
- `MediaMonitorService` — `BIND_NOTIFICATION_LISTENER_SERVICE`
- `DynamicBarOverlayService` — `foregroundServiceType="mediaPlayback"`

## Build

Requires Node 24 (Capacitor 9 CLI) and Java 21 (Capacitor 9 / AGP 9).

```bash
npm install
npm run build
npx cap sync android
cd android && ./gradlew assembleDebug   # needs Android SDK
# → android/app/build/outputs/apk/debug/app-debug.apk
```

### Cloud build

Push to `main` (or run **Build Android APK** manually from the Actions tab).
The workflow sets up Node 24 + Java 21 (temurin), builds the web assets,
syncs Capacitor, runs `./gradlew assembleDebug`, and uploads **`app-debug`**
— download it from the workflow run and sideload it on your phone.

package com.dynamicbar.app;

import android.content.ComponentName;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.media.MediaMetadata;
import android.media.session.MediaController;
import android.media.session.MediaSessionManager;
import android.media.session.PlaybackState;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.util.Log;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;

/**
 * System-wide media monitor.
 *
 * <p>Declared as a {@link NotificationListenerService} (permission
 * {@code BIND_NOTIFICATION_LISTENER_SERVICE}). That binding is what grants
 * access to {@link MediaSessionManager#getActiveSessions(ComponentName)} —
 * the list of <em>every</em> media session on the device, including YouTube,
 * Chrome, Spotify, JioSaavn, etc.
 *
 * <p>Whenever the set of sessions, a session's metadata, or its playback
 * state changes, the best (preferably playing) session is extracted —
 * title, artist, album, artwork bitmap, position/duration — and published
 * into {@link MediaState} for the overlay service and the dashboard.
 * Transport commands flow back through {@link MediaState#dispatch(String)}.
 */
public class MediaMonitorService extends NotificationListenerService {

    private static final String TAG = "DynamicBarMonitor";
    private static final int MAX_ARTWORK_PX = 384;

    private MediaSessionManager sessionManager;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    /** Controller + callback pair, keyed by session token (stable across
     *  enumerations, unlike MediaController instances which may be recreated). */
    private static final class Registration {
        final MediaController controller;
        final MediaController.Callback callback;

        Registration(MediaController controller, MediaController.Callback callback) {
            this.controller = controller;
            this.callback = callback;
        }
    }

    private final Map<MediaSession.Token, Registration> registrations = new HashMap<>();

    private final MediaSessionManager.OnActiveSessionsChangedListener sessionsChangedListener =
            controllers -> refreshSessions();

    /** Debounced refresh triggered by media notifications appearing/disappearing. */
    private final Runnable refreshRunnable = this::refreshSessions;

    @Override
    public void onListenerConnected() {
        super.onListenerConnected();
        Log.i(TAG, "Notification listener connected — monitoring all media sessions");
        sessionManager = getSystemService(MediaSessionManager.class);
        if (sessionManager == null) {
            Log.w(TAG, "MediaSessionManager unavailable on this device");
            return;
        }
        try {
            sessionManager.addOnActiveSessionsChangedListener(sessionsChangedListener, mainHandler);
        } catch (Exception e) {
            Log.w(TAG, "Failed to register active-sessions listener", e);
        }
        refreshSessions();
    }

    @Override
    public void onListenerDisconnected() {
        Log.i(TAG, "Notification listener disconnected");
        mainHandler.removeCallbacks(refreshRunnable);
        if (sessionManager != null) {
            try {
                sessionManager.removeOnActiveSessionsChangedListener(sessionsChangedListener);
            } catch (Exception ignored) {
                // already removed
            }
        }
        unregisterAllCallbacks();
        MediaState.get().clear();
        super.onListenerDisconnected();
    }

    @Override
    public void onDestroy() {
        mainHandler.removeCallbacks(refreshRunnable);
        unregisterAllCallbacks();
        super.onDestroy();
    }

    /**
     * Media notifications are posted/removed by player apps as sessions start
     * and stop. Debounce a session refresh so notification churn (progress
     * updates etc.) does not thrash the monitor.
     */
    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        scheduleRefresh();
    }

    @Override
    public void onNotificationRemoved(StatusBarNotification sbn) {
        scheduleRefresh();
    }

    private void scheduleRefresh() {
        if (sessionManager == null) {
            return;
        }
        mainHandler.removeCallbacks(refreshRunnable);
        mainHandler.postDelayed(refreshRunnable, 600);
    }

    // ── session tracking ────────────────────────────────────────────────────

    /** Must run on the main thread (all callers post there). */
    private void refreshSessions() {
        if (sessionManager == null) {
            return;
        }
        List<MediaController> sessions;
        try {
            sessions = sessionManager.getActiveSessions(
                    new ComponentName(this, MediaMonitorService.class));
        } catch (SecurityException e) {
            // Listener access revoked (or not granted yet) — nothing to read.
            Log.w(TAG, "No access to media sessions (listener permission missing?)", e);
            unregisterAllCallbacks();
            MediaState.get().clear();
            return;
        } catch (RuntimeException e) {
            Log.w(TAG, "Failed to enumerate media sessions", e);
            return;
        }
        if (sessions == null) {
            sessions = new ArrayList<>();
        }

        String ownPackage = getPackageName();

        // Index foreign sessions by token, de-duplicated (never our own
        // keep-alive session — it mirrors the real one and would loop).
        Map<MediaSession.Token, MediaController> foreignByToken = new HashMap<>();
        for (MediaController controller : sessions) {
            if (controller == null || ownPackage.equals(controller.getPackageName())) {
                continue;
            }
            MediaSession.Token token = controller.getSessionToken();
            if (token != null && !foreignByToken.containsKey(token)) {
                foreignByToken.put(token, controller);
            }
        }

        // Unregister callbacks for sessions that disappeared.
        Iterator<Map.Entry<MediaSession.Token, Registration>> it =
                registrations.entrySet().iterator();
        while (it.hasNext()) {
            Map.Entry<MediaSession.Token, Registration> entry = it.next();
            if (!foreignByToken.containsKey(entry.getKey())) {
                try {
                    entry.getValue().controller.unregisterCallback(entry.getValue().callback);
                } catch (Exception ignored) {
                    // controller already gone
                }
                it.remove();
            }
        }

        // Register callbacks for new sessions.
        for (Map.Entry<MediaSession.Token, MediaController> entry : foreignByToken.entrySet()) {
            if (!registrations.containsKey(entry.getKey())) {
                MediaController controller = entry.getValue();
                MediaController.Callback callback = createCallback(controller);
                registrations.put(entry.getKey(), new Registration(controller, callback));
                try {
                    controller.registerCallback(callback, mainHandler);
                } catch (Exception e) {
                    Log.w(TAG, "Failed to register callback for " + controller.getPackageName(), e);
                }
            }
        }

        MediaController best = pickBest(new ArrayList<>(foreignByToken.values()));
        updateFromController(best);
    }

    private MediaController.Callback createCallback(final MediaController controller) {
        return new MediaController.Callback() {
            @Override
            public void onMetadataChanged(MediaMetadata metadata) {
                refreshSessions();
            }

            @Override
            public void onPlaybackStateChanged(PlaybackState state) {
                refreshSessions();
            }

            @Override
            public void onSessionDestroyed() {
                callbacks.remove(controller);
                refreshSessions();
            }
        };
    }

    private void unregisterAllCallbacks() {
        for (Registration registration : registrations.values()) {
            try {
                registration.controller.unregisterCallback(registration.callback);
            } catch (Exception ignored) {
                // controller already gone
            }
        }
        registrations.clear();
    }

    /** Prefer a playing session, then buffering/paused, then anything with a title. */
    private MediaController pickBest(List<MediaController> sessions) {
        MediaController best = null;
        int bestScore = -1;
        for (MediaController controller : sessions) {
            int score = scoreOf(controller);
            if (score > bestScore) {
                bestScore = score;
                best = controller;
            }
        }
        return best;
    }

    private int scoreOf(MediaController controller) {
        int score = 0;
        PlaybackState state = controller.getPlaybackState();
        if (state != null) {
            switch (state.getState()) {
                case PlaybackState.STATE_PLAYING:
                    score += 100;
                    break;
                case PlaybackState.STATE_BUFFERING:
                    score += 60;
                    break;
                case PlaybackState.STATE_PAUSED:
                    score += 50;
                    break;
                case PlaybackState.STATE_FAST_FORWARDING:
                case PlaybackState.STATE_REWINDING:
                    score += 40;
                    break;
                case PlaybackState.STATE_STOPPED:
                    score += 10;
                    break;
                default:
                    break;
            }
        }
        MediaMetadata metadata = controller.getMetadata();
        if (metadata != null && firstNonEmpty(
                metadata.getString(MediaMetadata.METADATA_KEY_TITLE),
                metadata.getString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE)) != null) {
            score += 20;
        }
        return score;
    }

    // ── metadata extraction ─────────────────────────────────────────────────

    private void updateFromController(MediaController controller) {
        if (controller == null) {
            MediaState.get().clear();
            return;
        }

        MediaMetadata metadata = controller.getMetadata();
        PlaybackState playbackState = controller.getPlaybackState();
        int stateCode = playbackState != null ? playbackState.getState() : PlaybackState.STATE_NONE;
        boolean isPlaying = stateCode == PlaybackState.STATE_PLAYING
                || stateCode == PlaybackState.STATE_FAST_FORWARDING
                || stateCode == PlaybackState.STATE_REWINDING;

        String title = metadata == null ? null : firstNonEmpty(
                metadata.getString(MediaMetadata.METADATA_KEY_TITLE),
                metadata.getString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE),
                metadata.getString(MediaMetadata.METADATA_KEY_ARTIST));
        String artist = metadata == null ? null : firstNonEmpty(
                metadata.getString(MediaMetadata.METADATA_KEY_ARTIST),
                metadata.getString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST),
                metadata.getString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE));
        String album = metadata == null ? null : metadata.getString(MediaMetadata.METADATA_KEY_ALBUM);
        long durationMs = metadata == null ? 0L : metadata.getLong(MediaMetadata.METADATA_KEY_DURATION);

        boolean hasMedia = title != null || artist != null
                || stateCode != PlaybackState.STATE_NONE;
        if (!hasMedia) {
            MediaState.get().clear();
            return;
        }

        Bitmap artwork = extractArtwork(metadata);
        String sourcePackage = controller.getPackageName();
        String sourceLabel = resolveLabel(sourcePackage);

        long positionMs = playbackState != null ? playbackState.getPosition() : 0L;
        float speed = playbackState != null ? playbackState.getPlaybackSpeed() : 0f;
        long lastPositionUpdate = playbackState != null
                ? playbackState.getLastPositionUpdateTime() : 0L;
        if (lastPositionUpdate <= 0) {
            lastPositionUpdate = SystemClock.elapsedRealtime();
        }

        MediaState.Snapshot snapshot = new MediaState.Snapshot(
                true,
                isPlaying,
                title != null ? title : "Unknown title",
                artist != null ? artist : "",
                album != null ? album : "",
                sourcePackage,
                sourceLabel,
                artwork,
                durationMs,
                positionMs,
                speed,
                stateCode,
                lastPositionUpdate);
        MediaState.get().update(snapshot, controller);
    }

    private Bitmap extractArtwork(MediaMetadata metadata) {
        if (metadata == null) {
            return null;
        }
        Bitmap art = metadata.getBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART);
        if (art == null) {
            art = metadata.getBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON);
        }
        if (art == null) {
            art = metadata.getBitmap(MediaMetadata.METADATA_KEY_ART);
        }
        if (art == null) {
            return null;
        }
        int max = Math.max(art.getWidth(), art.getHeight());
        if (max > MAX_ARTWORK_PX) {
            float scale = (float) MAX_ARTWORK_PX / (float) max;
            int w = Math.max(1, Math.round(art.getWidth() * scale));
            int h = Math.max(1, Math.round(art.getHeight() * scale));
            try {
                return Bitmap.createScaledBitmap(art, w, h, true);
            } catch (RuntimeException e) {
                return art;
            }
        }
        return art;
    }

    private String resolveLabel(String packageName) {
        if (packageName == null || packageName.isEmpty()) {
            return "";
        }
        try {
            PackageManager pm = getPackageManager();
            return String.valueOf(pm.getApplicationLabel(pm.getApplicationInfo(packageName, 0)));
        } catch (PackageManager.NameNotFoundException | RuntimeException e) {
            return packageName;
        }
    }

    private static String firstNonEmpty(String... values) {
        if (values == null) {
            return null;
        }
        for (String value : values) {
            if (value != null && !value.trim().isEmpty()) {
                return value.trim();
            }
        }
        return null;
    }
}

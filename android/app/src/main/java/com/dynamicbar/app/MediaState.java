package com.dynamicbar.app;

import android.graphics.Bitmap;
import android.media.session.MediaController;
import android.os.SystemClock;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Single source of truth for the currently active media session on the device.
 *
 * <p>{@link MediaMonitorService} writes into this store whenever any app's
 * {@link MediaController} changes (title, artist, artwork, playback state).
 * The overlay service, the keep-alive {@code MediaSession}, and the Capacitor
 * bridge plugin all read from / listen to this singleton, which keeps the
 * floating Dynamic Bar, the foreground notification, and the web dashboard
 * in sync with whatever is actually playing (YouTube, Spotify, Chrome, ...).
 */
public final class MediaState {

    public interface Listener {
        void onMediaChanged(Snapshot snapshot);
    }

    /** Immutable snapshot of the active media session. */
    public static final class Snapshot {
        public final boolean hasMedia;
        public final boolean isPlaying;
        public final String title;
        public final String artist;
        public final String album;
        public final String sourcePackage;
        public final String sourceLabel;
        public final Bitmap artwork;
        public final long durationMs;
        public final long positionMs;
        public final float playbackSpeed;
        public final int playbackStateCode;
        public final long positionTimestampElapsedMs;

        Snapshot(boolean hasMedia, boolean isPlaying, String title, String artist, String album,
                 String sourcePackage, String sourceLabel, Bitmap artwork, long durationMs,
                 long positionMs, float playbackSpeed, int playbackStateCode,
                 long positionTimestampElapsedMs) {
            this.hasMedia = hasMedia;
            this.isPlaying = isPlaying;
            this.title = title == null ? "" : title;
            this.artist = artist == null ? "" : artist;
            this.album = album == null ? "" : album;
            this.sourcePackage = sourcePackage == null ? "" : sourcePackage;
            this.sourceLabel = sourceLabel == null ? "" : sourceLabel;
            this.artwork = artwork;
            this.durationMs = Math.max(0L, durationMs);
            this.positionMs = Math.max(0L, positionMs);
            this.playbackSpeed = playbackSpeed;
            this.playbackStateCode = playbackStateCode;
            this.positionTimestampElapsedMs = positionTimestampElapsedMs;
        }

        static Snapshot empty() {
            return new Snapshot(false, false, "", "", "", "", "", null, 0L, 0L, 0f, 0, 0L);
        }

        /** Position extrapolated to "now" while playing (clamped to duration). */
        public long extrapolatedPositionMs() {
            long pos = positionMs;
            if (isPlaying && playbackSpeed > 0 && positionTimestampElapsedMs > 0) {
                long elapsed = SystemClock.elapsedRealtime() - positionTimestampElapsedMs;
                if (elapsed > 0) {
                    pos += (long) (elapsed * playbackSpeed);
                }
            }
            if (durationMs > 0 && pos > durationMs) {
                pos = durationMs;
            }
            return Math.max(0L, pos);
        }
    }

    private static final MediaState INSTANCE = new MediaState();

    public static MediaState get() {
        return INSTANCE;
    }

    private volatile Snapshot current = Snapshot.empty();
    private volatile MediaController activeController;
    private final List<Listener> listeners = new CopyOnWriteArrayList<>();

    private MediaState() {
    }

    public Snapshot getSnapshot() {
        return current;
    }

    public MediaController getActiveController() {
        return activeController;
    }

    public void addListener(Listener listener) {
        if (listener != null && !listeners.contains(listener)) {
            listeners.add(listener);
        }
    }

    public void removeListener(Listener listener) {
        listeners.remove(listener);
    }

    /**
     * Publish a new active session snapshot and notify all listeners
     * (overlay service + Capacitor plugin).
     */
    public synchronized void update(Snapshot snapshot, MediaController controller) {
        this.current = snapshot == null ? Snapshot.empty() : snapshot;
        this.activeController = controller;
        notifyListeners(this.current);
    }

    /** Clear the active session (no media playing anywhere). */
    public synchronized void clear() {
        this.current = Snapshot.empty();
        this.activeController = null;
        notifyListeners(this.current);
    }

    /**
     * Dispatch a transport command to the currently active media app.
     *
     * @param action one of {@code play}, {@code pause}, {@code toggle},
     *               {@code next}, {@code previous}, {@code stop}
     * @return true if a controller handled the command
     */
    public boolean dispatch(String action) {
        MediaController controller = activeController;
        if (controller == null || action == null) {
            return false;
        }
        try {
            MediaController.TransportControls controls = controller.getTransportControls();
            switch (action) {
                case "play":
                    controls.play();
                    return true;
                case "pause":
                    controls.pause();
                    return true;
                case "toggle":
                    if (current.isPlaying) {
                        controls.pause();
                    } else {
                        controls.play();
                    }
                    return true;
                case "next":
                    controls.skipToNext();
                    return true;
                case "previous":
                    controls.skipToPrevious();
                    return true;
                case "stop":
                    controls.stop();
                    return true;
                default:
                    return false;
            }
        } catch (Exception e) {
            return false;
        }
    }

    private void notifyListeners(Snapshot snapshot) {
        for (Listener listener : listeners) {
            try {
                listener.onMediaChanged(snapshot);
            } catch (RuntimeException ignored) {
                // A broken listener must never break media tracking.
            }
        }
    }
}

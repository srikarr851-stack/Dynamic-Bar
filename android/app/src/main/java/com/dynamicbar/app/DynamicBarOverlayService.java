package com.dynamicbar.app;

import android.animation.ObjectAnimator;
import android.animation.ValueAnimator;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.PixelFormat;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.TextView;

import androidx.core.app.NotificationCompat;

import java.util.ArrayList;
import java.util.List;

/**
 * Background keep-alive + floating Dynamic Bar overlay.
 *
 * <p>Runs as a media-playback foreground service ({@code mediaPlayback} type)
 * so Android keeps the process alive while music plays in other apps:
 * <ul>
 *   <li>holds a {@code PARTIAL_WAKE_LOCK} while audio is playing,</li>
 *   <li>holds an active {@link MediaSession} that mirrors the real session,</li>
 *   <li>posts an ongoing media notification with transport actions,</li>
 *   <li>draws the pill-shaped Dynamic Island overlay
 *       ({@code TYPE_APPLICATION_OVERLAY}) at the top of the screen over any app.</li>
 * </ul>
 *
 * <p>Tapping the collapsed pill expands it into a card with artwork, title,
 * artist, seek position, and previous / play-pause / next controls. All
 * commands are dispatched through {@link MediaState#dispatch(String)} to the
 * app that is actually playing the audio.
 */
public class DynamicBarOverlayService extends Service {

    private static final String TAG = "DynamicBarOverlay";
    private static final String CHANNEL_ID = "dynamicbar_playback";
    private static final int NOTIFICATION_ID = 1001;

    public static final String ACTION_TOGGLE = "com.dynamicbar.app.ACTION_TOGGLE";
    public static final String ACTION_PLAY = "com.dynamicbar.app.ACTION_PLAY";
    public static final String ACTION_PAUSE = "com.dynamicbar.app.ACTION_PAUSE";
    public static final String ACTION_NEXT = "com.dynamicbar.app.ACTION_NEXT";
    public static final String ACTION_PREVIOUS = "com.dynamicbar.app.ACTION_PREVIOUS";

    /** Flipped by the service lifecycle; read by the Capacitor plugin. */
    public static volatile boolean isRunning = false;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final List<ObjectAnimator> waveAnimators = new ArrayList<>();

    private WindowManager windowManager;
    private View overlayView;
    private WindowManager.LayoutParams overlayParams;
    private boolean overlayAdded = false;
    private boolean expanded = false;

    private View collapsedBar;
    private View expandedBar;
    private ImageView thumbCollapsed;
    private ImageView thumbExpanded;
    private TextView titleCollapsed;
    private TextView titleExpanded;
    private TextView artistExpanded;
    private TextView sourceExpanded;
    private ImageButton btnCollapsedPlay;
    private ImageButton btnExpandedPlay;
    private View seekTrack;
    private View seekFill;
    private View[] waveBars;

    private PowerManager.WakeLock wakeLock;
    private MediaSession keepAliveSession;

    private final MediaState.Listener mediaListener =
            snapshot -> handler.post(() -> applySnapshot(snapshot));

    private final Runnable seekUpdater = new Runnable() {
        @Override
        public void run() {
            MediaState.Snapshot snapshot = MediaState.get().getSnapshot();
            updateSeek(snapshot);
            if (snapshot.isPlaying) {
                handler.postDelayed(this, 500);
            }
        }
    };

    // ── lifecycle ───────────────────────────────────────────────────────────

    @Override
    public void onCreate() {
        super.onCreate();
        isRunning = true;
        createNotificationChannel();

        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        inflateOverlay();

        PowerManager powerManager = (PowerManager) getSystemService(POWER_SERVICE);
        if (powerManager != null) {
            wakeLock = powerManager.newWakeLock(
                    PowerManager.PARTIAL_WAKE_LOCK, "DynamicBar:KeepAlive");
            wakeLock.setReferenceCounted(false);
        }

        createKeepAliveSession();

        MediaState.get().addListener(mediaListener);
        buildOverlayParams();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // Must call startForeground() promptly after startForegroundService().
        MediaState.Snapshot snapshot = MediaState.get().getSnapshot();
        startForegroundCompat(buildNotification(snapshot));

        if (intent != null && intent.getAction() != null) {
            handleControlAction(intent.getAction());
            // State will refresh via MediaMonitorService callbacks; re-read now.
            snapshot = MediaState.get().getSnapshot();
        }

        applySnapshot(snapshot);
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        isRunning = false;
        MediaState.get().removeListener(mediaListener);
        handler.removeCallbacks(seekUpdater);
        stopWaveAnimation();
        updateWakeLock(false);
        if (keepAliveSession != null) {
            keepAliveSession.setActive(false);
            keepAliveSession.release();
            keepAliveSession = null;
        }
        removeOverlayView();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    // ── overlay view ────────────────────────────────────────────────────────

    private void inflateOverlay() {
        LayoutInflater inflater = LayoutInflater.from(this);
        overlayView = inflater.inflate(R.layout.overlay_bar, null);
        collapsedBar = overlayView.findViewById(R.id.collapsedBar);
        expandedBar = overlayView.findViewById(R.id.expandedBar);
        thumbCollapsed = overlayView.findViewById(R.id.thumbCollapsed);
        thumbExpanded = overlayView.findViewById(R.id.thumbExpanded);
        titleCollapsed = overlayView.findViewById(R.id.titleCollapsed);
        titleExpanded = overlayView.findViewById(R.id.titleExpanded);
        artistExpanded = overlayView.findViewById(R.id.artistExpanded);
        sourceExpanded = overlayView.findViewById(R.id.sourceExpanded);
        btnCollapsedPlay = overlayView.findViewById(R.id.btnCollapsedPlay);
        btnExpandedPlay = overlayView.findViewById(R.id.btnExpandedPlay);
        seekTrack = overlayView.findViewById(R.id.seekTrack);
        seekFill = overlayView.findViewById(R.id.seekFill);
        waveBars = new View[]{
                overlayView.findViewById(R.id.waveBar1),
                overlayView.findViewById(R.id.waveBar2),
                overlayView.findViewById(R.id.waveBar3)
        };

        collapsedBar.setOnClickListener(v -> setExpanded(true));
        expandedBar.setOnClickListener(v -> setExpanded(false));
        thumbExpanded.setOnClickListener(v -> setExpanded(false));

        btnCollapsedPlay.setOnClickListener(v -> MediaState.get().dispatch("toggle"));
        btnExpandedPlay.setOnClickListener(v -> MediaState.get().dispatch("toggle"));
        overlayView.findViewById(R.id.btnPrev)
                .setOnClickListener(v -> MediaState.get().dispatch("previous"));
        overlayView.findViewById(R.id.btnNext)
                .setOnClickListener(v -> MediaState.get().dispatch("next"));
    }

    private void buildOverlayParams() {
        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                : WindowManager.LayoutParams.TYPE_PHONE;
        overlayParams = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.WRAP_CONTENT,
                type,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
                PixelFormat.TRANSLUCENT);
        overlayParams.gravity = Gravity.TOP | Gravity.CENTER_HORIZONTAL;
        overlayParams.y = (int) TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, 28, getResources().getDisplayMetrics());
    }

    private void addOverlayView() {
        if (overlayAdded || overlayView == null || windowManager == null) {
            return;
        }
        try {
            windowManager.addView(overlayView, overlayParams);
            overlayAdded = true;
        } catch (RuntimeException e) {
            Log.w(TAG, "Failed to add overlay window", e);
            overlayAdded = false;
        }
    }

    private void removeOverlayView() {
        if (!overlayAdded || overlayView == null || windowManager == null) {
            return;
        }
        try {
            windowManager.removeView(overlayView);
        } catch (RuntimeException ignored) {
            // view already detached
        }
        overlayAdded = false;
    }

    private void refreshOverlayLayout() {
        if (!overlayAdded || overlayView == null || windowManager == null) {
            return;
        }
        try {
            windowManager.updateViewLayout(overlayView, overlayParams);
        } catch (RuntimeException ignored) {
            // window may have been removed by the system
        }
    }

    /** Expand/collapse with a spring-feel scale + fade animation. */
    private void setExpanded(boolean value) {
        if (expanded == value) {
            return;
        }
        expanded = value;
        final View outgoing = value ? collapsedBar : expandedBar;
        final View incoming = value ? expandedBar : collapsedBar;

        outgoing.setVisibility(View.GONE);
        outgoing.setAlpha(1f);
        incoming.setVisibility(View.VISIBLE);
        incoming.setAlpha(0f);
        incoming.setScaleX(0.92f);
        incoming.setScaleY(0.92f);
        incoming.animate()
                .alpha(1f)
                .scaleX(1f)
                .scaleY(1f)
                .setDuration(220)
                .start();
        refreshOverlayLayout();
    }

    // ── snapshot application ────────────────────────────────────────────────

    /** Runs on the main thread. Rebuilds the overlay + notification from state. */
    private void applySnapshot(MediaState.Snapshot s) {
        if (s == null) {
            return;
        }

        titleCollapsed.setText(s.title);
        titleExpanded.setText(s.title);
        artistExpanded.setText(s.artist);
        artistExpanded.setVisibility(s.artist.isEmpty() ? View.GONE : View.VISIBLE);
        sourceExpanded.setText(s.sourceLabel.isEmpty() ? "" : "VIA " + s.sourceLabel.toUpperCase());

        if (s.artwork != null) {
            thumbCollapsed.setImageBitmap(s.artwork);
            thumbExpanded.setImageBitmap(s.artwork);
        } else {
            thumbCollapsed.setImageResource(R.mipmap.ic_launcher);
            thumbExpanded.setImageResource(R.mipmap.ic_launcher);
        }

        int playIcon = s.isPlaying ? R.drawable.ic_pause : R.drawable.ic_play;
        btnCollapsedPlay.setImageResource(playIcon);
        btnExpandedPlay.setImageResource(playIcon);

        updateWakeLock(s.hasMedia && s.isPlaying);
        updateKeepAliveSession(s);

        if (s.isPlaying) {
            startWaveAnimation();
            startSeekUpdater();
        } else {
            stopWaveAnimation();
            stopSeekUpdater();
        }
        updateSeek(s);

        // Show the pill whenever there is an active media session and the
        // "display over other apps" permission is granted.
        boolean canOverlay = Settings.canDrawOverlays(this);
        if (s.hasMedia && canOverlay) {
            addOverlayView();
        } else {
            removeOverlayView();
        }

        startForegroundCompat(buildNotification(s));
    }

    private void handleControlAction(String action) {
        switch (action) {
            case ACTION_TOGGLE:
                MediaState.get().dispatch("toggle");
                break;
            case ACTION_PLAY:
                MediaState.get().dispatch("play");
                break;
            case ACTION_PAUSE:
                MediaState.get().dispatch("pause");
                break;
            case ACTION_NEXT:
                MediaState.get().dispatch("next");
                break;
            case ACTION_PREVIOUS:
                MediaState.get().dispatch("previous");
                break;
            default:
                break;
        }
    }

    // ── waveform + seek ─────────────────────────────────────────────────────

    private void startWaveAnimation() {
        if (!waveAnimators.isEmpty() || waveBars == null) {
            return;
        }
        for (int i = 0; i < waveBars.length; i++) {
            ObjectAnimator animator = ObjectAnimator.ofFloat(
                    waveBars[i], View.SCALE_Y, 0.35f, 1f);
            animator.setDuration(340L + i * 130L);
            animator.setRepeatCount(ValueAnimator.INFINITE);
            animator.setRepeatMode(ValueAnimator.REVERSE);
            animator.start();
            waveAnimators.add(animator);
        }
    }

    private void stopWaveAnimation() {
        for (ObjectAnimator animator : waveAnimators) {
            animator.cancel();
        }
        waveAnimators.clear();
        if (waveBars != null) {
            for (View bar : waveBars) {
                bar.setScaleY(1f);
            }
        }
    }

    private void startSeekUpdater() {
        handler.removeCallbacks(seekUpdater);
        handler.post(seekUpdater);
    }

    private void stopSeekUpdater() {
        handler.removeCallbacks(seekUpdater);
    }

    private void updateSeek(MediaState.Snapshot s) {
        if (seekTrack == null || seekFill == null) {
            return;
        }
        int trackWidth = seekTrack.getWidth();
        if (trackWidth <= 0) {
            return;
        }
        float ratio = 0f;
        if (s.durationMs > 0) {
            ratio = (float) s.extrapolatedPositionMs() / (float) s.durationMs;
        }
        if (ratio < 0f) {
            ratio = 0f;
        } else if (ratio > 1f) {
            ratio = 1f;
        }
        int fillWidth = Math.round(trackWidth * ratio);
        ViewGroup.LayoutParams lp = seekFill.getLayoutParams();
        if (lp != null && lp.width != fillWidth) {
            lp.width = fillWidth;
            seekFill.setLayoutParams(lp);
        }
    }

    // ── wake lock + keep-alive session ──────────────────────────────────────

    private void updateWakeLock(boolean wantHeld) {
        if (wakeLock == null) {
            return;
        }
        try {
            if (wantHeld && !wakeLock.isHeld()) {
                wakeLock.acquire();
            } else if (!wantHeld && wakeLock.isHeld()) {
                wakeLock.release();
            }
        } catch (RuntimeException e) {
            Log.w(TAG, "WakeLock operation failed", e);
        }
    }

    /**
     * Our own always-active MediaSession. It mirrors the real playback state
     * so the system treats the audio session as kept-alive (and shows our
     * controls in system media surfaces) while the foreground service runs.
     * MediaMonitorService deliberately ignores sessions from our own package.
     */
    private void createKeepAliveSession() {
        keepAliveSession = new MediaSession(this, "DynamicBarKeepAlive");
        keepAliveSession.setCallback(new MediaSession.Callback() {
            @Override
            public void onPlay() {
                MediaState.get().dispatch("play");
            }

            @Override
            public void onPause() {
                MediaState.get().dispatch("pause");
            }

            @Override
            public void onSkipToNext() {
                MediaState.get().dispatch("next");
            }

            @Override
            public void onSkipToPrevious() {
                MediaState.get().dispatch("previous");
            }

            @Override
            public void onStop() {
                MediaState.get().dispatch("pause");
            }
        });
        keepAliveSession.setActive(true);
        keepAliveSession.setPlaybackState(new PlaybackState.Builder()
                .setState(PlaybackState.STATE_NONE, 0L, 0f)
                .build());
    }

    private void updateKeepAliveSession(MediaState.Snapshot s) {
        if (keepAliveSession == null) {
            return;
        }
        try {
            if (!s.hasMedia) {
                keepAliveSession.setPlaybackState(new PlaybackState.Builder()
                        .setState(PlaybackState.STATE_NONE, 0L, 0f)
                        .build());
                return;
            }
            MediaMetadata.Builder metadata = new MediaMetadata.Builder()
                    .putString(MediaMetadata.METADATA_KEY_TITLE, s.title)
                    .putString(MediaMetadata.METADATA_KEY_ARTIST, s.artist)
                    .putString(MediaMetadata.METADATA_KEY_ALBUM, s.album)
                    .putLong(MediaMetadata.METADATA_KEY_DURATION, s.durationMs);
            if (s.artwork != null) {
                metadata.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, s.artwork);
            }
            keepAliveSession.setMetadata(metadata.build());
            keepAliveSession.setPlaybackState(new PlaybackState.Builder()
                    .setState(s.isPlaying ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                            s.extrapolatedPositionMs(),
                            s.isPlaying ? 1f : 0f)
                    .build());
        } catch (RuntimeException e) {
            Log.w(TAG, "Failed to update keep-alive session", e);
        }
    }

    // ── foreground notification ─────────────────────────────────────────────

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                NotificationChannel channel = new NotificationChannel(
                        CHANNEL_ID,
                        getString(R.string.overlay_channel_name),
                        NotificationManager.IMPORTANCE_LOW);
                channel.setDescription("DynamicBar floating overlay keep-alive");
                channel.setShowBadge(false);
                manager.createNotificationChannel(channel);
            }
        }
    }

    private Notification buildNotification(MediaState.Snapshot s) {
        String title = (s != null && s.hasMedia) ? s.title : "DynamicBar";
        String text;
        if (s != null && s.hasMedia) {
            StringBuilder sb = new StringBuilder();
            if (!s.artist.isEmpty()) {
                sb.append(s.artist);
            }
            if (!s.sourceLabel.isEmpty()) {
                if (sb.length() > 0) {
                    sb.append(" · ");
                }
                sb.append(s.sourceLabel);
            }
            text = sb.length() > 0 ? sb.toString() : "Now playing";
        } else {
            text = "Listening for media on this device…";
        }

        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
                this, 0, launchIntent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        boolean playing = s != null && s.isPlaying;
        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText(text)
                .setSubText("DYNAMICBAR")
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setContentIntent(contentIntent)
                .addAction(new NotificationCompat.Action(
                        android.R.drawable.ic_media_previous, "Previous",
                        servicePendingIntent(ACTION_PREVIOUS, 1)))
                .addAction(new NotificationCompat.Action(
                        playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play,
                        playing ? "Pause" : "Play",
                        servicePendingIntent(ACTION_TOGGLE, 2)))
                .addAction(new NotificationCompat.Action(
                        android.R.drawable.ic_media_next, "Next",
                        servicePendingIntent(ACTION_NEXT, 3)));
        if (s != null && s.artwork != null) {
            builder.setLargeIcon(s.artwork);
        }
        return builder.build();
    }

    private PendingIntent servicePendingIntent(String action, int requestCode) {
        Intent intent = new Intent(this, DynamicBarOverlayService.class);
        intent.setAction(action);
        return PendingIntent.getService(
                this, requestCode, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private void startForegroundCompat(Notification notification) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (RuntimeException e) {
            Log.w(TAG, "startForeground failed", e);
        }
    }

    /** Used by the plugin to ask the running service to re-read permissions/state. */
    public static Intent refreshIntent(Context context) {
        return new Intent(context, DynamicBarOverlayService.class)
                .setAction("com.dynamicbar.app.ACTION_REFRESH");
    }
}

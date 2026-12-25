package com.dynamicbar.app;

import android.Manifest;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Looper;
import android.provider.Settings;

import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Capacitor bridge for the DynamicBar web dashboard.
 *
 * <p>Exposes permission checks, the exact Android settings intents
 * ({@code ACTION_NOTIFICATION_LISTENER_SETTINGS},
 * {@code ACTION_MANAGE_OVERLAY_PERMISSION}), start/stop for
 * {@link DynamicBarOverlayService}, a live media-state snapshot, transport
 * control dispatch, and a {@code mediaStateChanged} event that mirrors
 * whatever is playing on the phone into the web UI.
 *
 * <p>Registered manually in {@link MainActivity} via
 * {@code registerPlugin(DynamicBarPlugin.class)} because this is a local
 * plugin living in {@code android/app} (not an npm package), so
 * {@code cap sync} must not overwrite its registration.
 */
@CapacitorPlugin(
        name = "DynamicBar",
        permissions = {
                @Permission(alias = "notifications", strings = {Manifest.permission.POST_NOTIFICATIONS})
        })
public class DynamicBarPlugin extends Plugin {

    private MediaState.Listener mediaListener;

    @Override
    public void load() {
        super.load();
        mediaListener = snapshot -> {
            JSObject data = toJs(snapshot);
            AppCompatActivity activity = getActivity();
            if (activity != null && Looper.myLooper() != Looper.getMainLooper()) {
                activity.runOnUiThread(() -> notifyListeners("mediaStateChanged", data));
            } else {
                notifyListeners("mediaStateChanged", data);
            }
        };
        MediaState.get().addListener(mediaListener);
    }

    @Override
    protected void handleOnDestroy() {
        if (mediaListener != null) {
            MediaState.get().removeListener(mediaListener);
            mediaListener = null;
        }
        super.handleOnDestroy();
    }

    // ── status ──────────────────────────────────────────────────────────────

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(statusJs());
    }

    @PluginMethod
    public void getMediaState(PluginCall call) {
        call.resolve(toJs(MediaState.get().getSnapshot()));
    }

    private JSObject statusJs() {
        Context context = getContext();
        MediaState.Snapshot s = MediaState.get().getSnapshot();
        JSObject result = new JSObject();
        result.put("notificationListener", isNotificationListenerEnabled(context));
        result.put("overlay", Settings.canDrawOverlays(context));
        result.put("postNotifications", hasPostNotifications(context));
        result.put("serviceRunning", DynamicBarOverlayService.isRunning);
        // Back/forward-compatible aliases for the dashboard.
        result.put("keepAlive", DynamicBarOverlayService.isRunning);
        result.put("hasMedia", s.hasMedia);
        result.put("isPlaying", s.isPlaying);
        result.put("title", s.title);
        result.put("artist", s.artist);
        result.put("album", s.album);
        result.put("sourcePackage", s.sourcePackage);
        result.put("sourceLabel", s.sourceLabel);
        result.put("durationMs", s.durationMs);
        result.put("positionMs", s.extrapolatedPositionMs());
        result.put("playbackState", s.playbackStateCode);
        return result;
    }

    private JSObject toJs(MediaState.Snapshot s) {
        JSObject result = new JSObject();
        result.put("hasMedia", s.hasMedia);
        result.put("isPlaying", s.isPlaying);
        result.put("title", s.title);
        result.put("artist", s.artist);
        result.put("album", s.album);
        result.put("sourcePackage", s.sourcePackage);
        result.put("sourceLabel", s.sourceLabel);
        result.put("durationMs", s.durationMs);
        result.put("positionMs", s.extrapolatedPositionMs());
        result.put("playbackState", s.playbackStateCode);
        return result;
    }

    // ── system settings intents ─────────────────────────────────────────────

    @PluginMethod
    public void openNotificationListenerSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        openIntent(call, intent);
    }

    @PluginMethod
    public void openOverlaySettings(PluginCall call) {
        Intent intent = new Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:" + getContext().getPackageName()));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        openIntent(call, intent);
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
        intent.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
            call.resolve(statusJs());
        } catch (RuntimeException e) {
            // Older devices: fall back to the app details screen.
            Intent fallback = new Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getContext().getPackageName()));
            fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            openIntent(call, fallback);
        }
    }

    private void openIntent(PluginCall call, Intent intent) {
        try {
            getContext().startActivity(intent);
            call.resolve(statusJs());
        } catch (RuntimeException e) {
            call.reject("Could not open system settings: " + e.getMessage());
        }
    }

    // ── notification permission (Android 13+) ───────────────────────────────

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU
                || hasPostNotifications(getContext())) {
            JSObject result = statusJs();
            result.put("granted", true);
            call.resolve(result);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationPermissionCallback");
    }

    @PermissionCallback
    public void notificationPermissionCallback(PluginCall call) {
        JSObject result = statusJs();
        result.put("granted", getPermissionState("notifications") == PermissionState.GRANTED);
        call.resolve(result);
    }

    // ── keep-alive / overlay service control ────────────────────────────────

    @PluginMethod
    public void startKeepAlive(PluginCall call) {
        try {
            Intent intent = new Intent(getContext(), DynamicBarOverlayService.class);
            ContextCompat.startForegroundService(getContext(), intent);
            call.resolve(statusJs());
        } catch (RuntimeException e) {
            call.reject("Could not start keep-alive service: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopKeepAlive(PluginCall call) {
        Intent intent = new Intent(getContext(), DynamicBarOverlayService.class);
        getContext().stopService(intent);
        call.resolve(statusJs());
    }

    // ── transport control ───────────────────────────────────────────────────

    @PluginMethod
    public void controlMedia(PluginCall call) {
        String action = call.getString("action");
        if (action == null || action.isEmpty()) {
            action = "toggle";
        }
        boolean success = MediaState.get().dispatch(action);
        JSObject result = toJs(MediaState.get().getSnapshot());
        result.put("success", success);
        result.put("action", action);
        call.resolve(result);
    }

    // ── permission helpers ──────────────────────────────────────────────────

    static boolean isNotificationListenerEnabled(Context context) {
        String enabled = Settings.Secure.getString(
                context.getContentResolver(), "enabled_notification_listeners");
        if (enabled == null || enabled.isEmpty()) {
            return false;
        }
        String ours = new ComponentName(context, MediaMonitorService.class).flattenToString();
        for (String entry : enabled.split(":")) {
            ComponentName component = ComponentName.unflattenFromString(entry);
            if (component != null
                    && ours.equals(component.flattenToString())) {
                return true;
            }
            if (entry.contains(ours)) {
                return true;
            }
        }
        return false;
    }

    static boolean hasPostNotifications(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return true;
        }
        return ContextCompat.checkSelfPermission(
                context, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
    }
}

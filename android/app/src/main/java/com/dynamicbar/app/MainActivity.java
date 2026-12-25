package com.dynamicbar.app;

import android.os.Bundle;

import androidx.activity.EdgeToEdge;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Local (non-npm) Capacitor plugin living in android/app.
        // Must be registered before super.onCreate() builds the bridge.
        registerPlugin(DynamicBarPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}

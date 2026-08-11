/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbManager;
import android.os.Bundle;
import android.os.IBinder;
import android.util.Log;
import android.view.Menu;
import android.view.MenuInflater;
import android.view.MenuItem;
import android.view.View;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.navigation.NavController;
import androidx.navigation.fragment.NavHostFragment;
import androidx.navigation.ui.AppBarConfiguration;
import androidx.navigation.ui.NavigationUI;
import androidx.core.view.MenuProvider;
import androidx.lifecycle.Lifecycle;

import com.emwaver.emwaverandroidapp.databinding.ActivityMainBinding;
import com.emwaver.emwaverandroidapp.ui.GraticuleDrawable;
import com.google.android.material.bottomnavigation.BottomNavigationView;


public class MainActivity extends AppCompatActivity {

    private static final String TAG = "MainActivity";

    private AppBarConfiguration appBarConfiguration;
    private ActivityMainBinding binding;
    private DeviceConnectionManager connectionManager;
    private NavController navController;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        binding = ActivityMainBinding.inflate(getLayoutInflater());
        setContentView(binding.getRoot());

        // The gradient, the corner glows and the measurement graticule — the same
        // background emwaver.ai draws. Installed on the window rather than as a
        // view background so it sits behind the system bars under edge-to-edge,
        // and set here rather than in the theme because the theme's window
        // background is also the starting window, which wants to stay a flat
        // colour. See GraticuleDrawable.
        getWindow().setBackgroundDrawable(new GraticuleDrawable(this));

        // Edge-to-edge is mandatory from targetSdk 35, so nothing keeps content out
        // from under the system bars by itself. Applied once here rather than per
        // fragment: all five destinations share this host, and five copies of the
        // same padding is five things to drift.
        //
        // The Toolbar replaced the decor ActionBar and is now the topmost content,
        // so it takes the status bar. The NavHost sits below it and takes the sides
        // ONLY: with nothing consuming the insets any more it is handed the same
        // full set, and taking the top again would offset the content twice.
        setSupportActionBar(binding.toolbar);
        SystemBars.padTopAndSides(binding.toolbar);
        SystemBars.padSides(binding.navHostFragmentActivityMain);
        SystemBars.padBottom(binding.navViewBottom);

        // DIAGNOSTIC — delete with SystemBars.logInsetDiagnosis once Luís confirms
        // this on the phone. Posted so it runs after the first inset dispatch.
        // Expect dispatchedTop=96 (was 0) and actionBarContainerPresent=false.
        //   adb logcat -s SystemBarsInsets
        binding.toolbar.post(() -> SystemBars.logInsetDiagnosis(this, binding.toolbar));


        NavHostFragment navHostFragment = (NavHostFragment) getSupportFragmentManager()
                .findFragmentById(R.id.nav_host_fragment_activity_main);
        if (navHostFragment == null) {
            throw new IllegalStateException("NavHostFragment not found");
        }
        navController = navHostFragment.getNavController();

        // All five destinations are top level, so none of them shows an up
        // arrow. There is no openable layout any more: the navigation drawer was
        // removed because it listed the same five destinations as the bottom bar.
        appBarConfiguration = new AppBarConfiguration.Builder(
                R.id.navigation_emwaver,
                R.id.navigation_remotes,
                R.id.navigation_sampler,
                R.id.navigation_cc1101,
                R.id.navigation_packet)
                .build();

        NavigationUI.setupActionBarWithNavController(this, navController, appBarConfiguration);

        BottomNavigationView bottomNavView = binding.navViewBottom;
        NavigationUI.setupWithNavController(bottomNavView, navController);

        // Home shows the wordmark; the other four show their section title. Both
        // cannot be visible at once — NavigationUI has already set the title from
        // the destination label by the time this runs, so the title is blanked
        // rather than hidden, which would leave the toolbar's own layout gap.
        navController.addOnDestinationChangedListener((controller, destination, arguments) -> {
            boolean home = destination.getId() == R.id.navigation_emwaver;
            binding.toolbarWordmark.setVisibility(home ? View.VISIBLE : View.GONE);
            if (home) {
                binding.toolbar.setTitle("");
            }
        });

        addMenuProvider(new MenuProvider() {
            @Override
            public void onCreateMenu(@NonNull Menu menu, @NonNull MenuInflater menuInflater) {
                menuInflater.inflate(R.menu.main_overflow_menu, menu);
            }

            @Override
            public boolean onMenuItemSelected(@NonNull MenuItem menuItem) {
                if (menuItem.getItemId() == R.id.action_open_settings) {
                    startActivity(new Intent(MainActivity.this, SettingsActivity.class));
                    return true;
                }
                return false;
            }
        }, this, Lifecycle.State.RESUMED);

        // Initialize DeviceConnectionManager.
        //
        // Unconditionally, and that is the point. Reaching the board needs no
        // runtime permission at all: android.media.midi requires none, and USB
        // device access is granted per device through the system's own dialog,
        // which is a separate mechanism from this one. Startup used to sit
        // behind a permission gate that could never open — WRITE_EXTERNAL_STORAGE
        // cannot be granted to an app targeting API 30+, so on Android 11 and
        // later the service was never started or bound and the app could not
        // connect at all. Do not reintroduce a permission check here: any
        // permission a user can decline becomes a way to lose USB.
        connectionManager = DeviceConnectionManager.getInstance(this);
        initializeConnectionManager();
    }

    private void initializeConnectionManager() {
        Log.d(TAG, "Initializing DeviceConnectionManager");
        connectionManager.initialize();
    }

    @Override
    public boolean onSupportNavigateUp() {
        if (navController == null) {
            return super.onSupportNavigateUp();
        }
        
        return NavigationUI.navigateUp(navController, appBarConfiguration)
                || super.onSupportNavigateUp();
    }

    @Override
    protected void onStart() {
        super.onStart();

        // Same rule as onCreate: no permission gate in front of the device.
        if (connectionManager != null) {
            connectionManager.initialize();
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        // Note: We don't cleanup connectionManager here as it should persist
        // across activity lifecycle. Cleanup happens in onDestroy if needed.
    }
    
    @Override
    protected void onDestroy() {
        super.onDestroy();
        // Cleanup connection manager when activity is destroyed
        if (connectionManager != null) {
            connectionManager.cleanup();
        }
    }

    // USB device attachment receiver
    private final BroadcastReceiver usbDeviceReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String action = intent.getAction();
            if (UsbManager.ACTION_USB_DEVICE_ATTACHED.equals(action)) {
                UsbDevice device = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
                if (device != null) {
                    Log.d(TAG, "USB device attached: " + device.getDeviceName());
                    // Check for USB devices when one is attached
                    if (connectionManager != null) {
                        connectionManager.checkForUsbDevices();
                    }
                }
            }
        }
    };
    
    @Override
    protected void onResume() {
        super.onResume();

        // Register USB device attachment receiver.
        //
        // Exempt from the Android 13 flag requirement as it stands, because the
        // filter is exclusively ACTION_USB_DEVICE_ATTACHED — a protected system
        // broadcast. This is not what crashed USBService. Stated explicitly all
        // the same, because the exemption lasts only as long as the filter stays
        // exclusively system actions: adding one custom action here would turn
        // this into the same fatal at the next onResume.
        //
        // EXPORTED, not NOT_EXPORTED, and deliberately different from the
        // USBService receiver. The argument is the asymmetry, not the delivery
        // internals: the failure that matters here is a *missed* broadcast,
        // which is silent, looks exactly like the hardware not working, and
        // cannot be caught by any test we have. EXPORTED is the more permissive
        // setting, so whatever the exact semantics, it cannot cause a missed
        // delivery; NOT_EXPORTED might. The permissiveness is free, because
        // ACTION_USB_DEVICE_ATTACHED is a protected broadcast that no
        // third-party app is allowed to send.
        //
        // (Whether NOT_EXPORTED would in fact drop this broadcast is unsettled —
        // the documentation says receivers flagged NOT_EXPORTED miss senders
        // that are in the framework but not under the system UID, while reading
        // the framework suggests system-sent broadcasts do reach non-exported
        // receivers. Nobody here has tested it. The choice above does not
        // depend on which is true.)
        IntentFilter usbFilter = new IntentFilter();
        usbFilter.addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED);
        ContextCompat.registerReceiver(this, usbDeviceReceiver, usbFilter,
                ContextCompat.RECEIVER_EXPORTED);
    }
    
    @Override
    protected void onPause() {
        super.onPause();
        // Unregister USB receiver
        try {
            unregisterReceiver(usbDeviceReceiver);
        } catch (IllegalArgumentException e) {
            // Receiver was not registered, ignore
        }
    }
    
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
    }
    
}

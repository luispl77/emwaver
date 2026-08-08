/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.os.IBinder;
import android.util.Log;

/**
 * USB-only connection manager (USB MIDI).
 */
public class DeviceConnectionManager {
    private static final String TAG = "DeviceConnectionManager";
    private static DeviceConnectionManager instance;

    private final Context context;

    private USBService usbService;
    private boolean isUsbServiceBound = false;
    /** A bindService call is outstanding or live; see {@link #initialize()}. */
    private boolean bindRequested = false;

    private DeviceConnectionService activeService = null;
    private DeviceConnectionService.ConnectionType activeConnectionType = DeviceConnectionService.ConnectionType.NONE;

    private final ServiceConnection usbServiceConnection = new ServiceConnection() {
        @Override
        public void onServiceConnected(ComponentName className, IBinder service) {
            USBService.LocalBinder binder = (USBService.LocalBinder) service;
            usbService = binder.getService();
            isUsbServiceBound = true;
            Log.d(TAG, "USB Service Connected");
            checkAndUpdateActiveService();
        }

        @Override
        public void onServiceDisconnected(ComponentName arg0) {
            isUsbServiceBound = false;
            usbService = null;
            Log.d(TAG, "USB Service Disconnected");
            checkAndUpdateActiveService();
        }
    };

    private DeviceConnectionManager(Context context) {
        this.context = context.getApplicationContext();
    }

    public static synchronized DeviceConnectionManager getInstance(Context context) {
        if (instance == null) {
            instance = new DeviceConnectionManager(context);
        }
        return instance;
    }

    /**
     * Initialize and bind to USB service. Safe to call repeatedly.
     *
     * The guard matters because the callers changed: this used to sit behind a
     * permission gate that never opened, and now runs from both onCreate and
     * every onStart. Without it each foreground return would add another
     * bindService against the same ServiceConnection, while cleanup() unbinds
     * exactly once — so the bind count would only ever climb and the service
     * would outlive the activity that owns it.
     *
     * bindRequested rather than isUsbServiceBound: binding is asynchronous, so
     * the bound flag is not set until onServiceConnected arrives, and two calls
     * close together would both get past a check on it.
     */
    public void initialize() {
        if (bindRequested) {
            checkForUsbDevices();
            return;
        }

        Log.d(TAG, "Initializing DeviceConnectionManager (USB MIDI only)");

        Intent usbIntent = new Intent(context, USBService.class);
        context.startService(usbIntent);
        bindRequested = context.bindService(usbIntent, usbServiceConnection, Context.BIND_AUTO_CREATE);

        checkForUsbDevices();
    }

    public void checkForUsbDevices() {
        if (usbService != null) {
            usbService.checkForConnectedDevices();
            checkAndUpdateActiveService();
        }
    }

    private void checkAndUpdateActiveService() {
        DeviceConnectionService newActiveService = null;
        DeviceConnectionService.ConnectionType newConnectionType = DeviceConnectionService.ConnectionType.NONE;

        if (usbService != null && usbService.checkConnection()) {
            newActiveService = usbService;
            newConnectionType = DeviceConnectionService.ConnectionType.USB;
        }

        if (newActiveService != activeService) {
            activeService = newActiveService;
            activeConnectionType = newConnectionType;
            Log.d(TAG, "Active service changed to: " + activeConnectionType);
        }
    }

    public DeviceConnectionService getActiveService() {
        checkAndUpdateActiveService();
        return activeService;
    }

    public DeviceConnectionService.ConnectionType getActiveConnectionType() {
        checkAndUpdateActiveService();
        return activeConnectionType;
    }

    public USBService getUsbService() {
        return usbService;
    }

    public boolean isConnected() {
        DeviceConnectionService service = getActiveService();
        return service != null && service.checkConnection();
    }

    public void disconnect() {
        if (activeService != null) {
            activeService.disconnect();
            activeService = null;
            activeConnectionType = DeviceConnectionService.ConnectionType.NONE;
        }
    }

    public void cleanup() {
        // Keyed on bindRequested, not isUsbServiceBound: a bind that was
        // requested but has not yet called back still owes an unbind, and
        // skipping it would leak the binding.
        if (bindRequested && context != null) {
            context.unbindService(usbServiceConnection);
            bindRequested = false;
            isUsbServiceBound = false;
        }
        usbService = null;
        activeService = null;
        activeConnectionType = DeviceConnectionService.ConnectionType.NONE;
    }

    public String getConnectionStatus() {
        DeviceConnectionService service = getActiveService();
        if (service != null) {
            return service.getConnectionStatus();
        }
        return "Not connected";
    }
}

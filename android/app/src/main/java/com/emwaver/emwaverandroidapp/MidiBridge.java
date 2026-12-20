/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * SPDX-License-Identifier: MIT
 */

package com.emwaver.emwaverandroidapp;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.media.midi.MidiDevice;
import android.media.midi.MidiDeviceInfo;
import android.media.midi.MidiInputPort;
import android.media.midi.MidiManager;
import android.media.midi.MidiOutputPort;
import android.media.midi.MidiReceiver;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.Looper;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Web MIDI bridge backed by android.media.midi with UsbManager permission requests
 * (matching the original native USBService.java) for EMWaver / ISM Waver / STM32 USB-MIDI boards.
 *
 * Direction note (Android MIDI API vs Web MIDI):
 *   - Android MidiDeviceInfo.PortInfo.TYPE_OUTPUT (device -> phone) maps to JS MIDIInput.
 *   - Android MidiDeviceInfo.PortInfo.TYPE_INPUT  (phone -> device) maps to JS MIDIOutput.
 */
public final class MidiBridge {
    private static final String ACTION_USB_MIDI_PERMISSION = "com.emwaver.emwaverandroidapp.USB_MIDI_PERMISSION";
    private static final int STM32_VID = 0x0483;
    private static final int EMW_MIDI_PID = 0x5740;

    private static final class PortMeta {
        final String id;
        final String name;
        final String manufacturer;
        final String version;
        final int deviceId;
        final int portNumber;
        final boolean isDeviceOutput; // true = JS input

        PortMeta(String id, String name, String manufacturer, String version,
                 int deviceId, int portNumber, boolean isDeviceOutput) {
            this.id = id;
            this.name = name;
            this.manufacturer = manufacturer;
            this.version = version;
            this.deviceId = deviceId;
            this.portNumber = portNumber;
            this.isDeviceOutput = isDeviceOutput;
        }

        JSONObject toJson() throws JSONException {
            return new JSONObject()
                .put("id", id)
                .put("name", name)
                .put("manufacturer", manufacturer)
                .put("version", version);
        }
    }

    private final Context context;
    private final MidiManager midiManager;
    private final UsbManager usbManager;
    private final WebView webView;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private HandlerThread midiThread;
    private Handler midiHandler;
    private final Object lock = new Object();

    private final Map<Integer, MidiDevice> openDevices = new HashMap<>();
    private final Set<Integer> openingDevices = new HashSet<>();
    private final Set<String> askedUsbPermission = new HashSet<>();
    private final Map<String, PortMeta> inputPorts = new HashMap<>();
    private final Map<String, PortMeta> outputPorts = new HashMap<>();
    private final Map<String, MidiOutputPort> openDeviceOutputs = new HashMap<>();
    private final Map<String, MidiInputPort> openDeviceInputs = new HashMap<>();
    private final Map<String, MidiStreamParser> parsers = new HashMap<>();

    private boolean started = false;
    private boolean receiverRegistered = false;
    private String activeToken = null;

    private final BroadcastReceiver usbReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context ctx, Intent intent) {
            if (intent == null || !ACTION_USB_MIDI_PERMISSION.equals(intent.getAction())) return;
            boolean granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false);
            if (!granted) {
                UsbDevice dev = usbDeviceFromIntent(intent);
                if (dev != null) {
                    synchronized (lock) {
                        askedUsbPermission.remove(dev.getDeviceName());
                    }
                }
                return;
            }
            rescan();
        }
    };

    private final MidiManager.DeviceCallback deviceCallback = new MidiManager.DeviceCallback() {
        @Override
        public void onDeviceAdded(MidiDeviceInfo device) {
            ensureUsbPermissionAndOpen(device);
        }

        @Override
        public void onDeviceRemoved(MidiDeviceInfo device) {
            removeDevice(device.getId());
            pushPorts();
        }

        @Override
        public void onDeviceStatusChanged(android.media.midi.MidiDeviceStatus status) {
            pushPorts();
        }
    };

    public MidiBridge(Context context, WebView webView) {
        this.context = context.getApplicationContext();
        this.webView = webView;
        Object svc = this.context.getSystemService(Context.MIDI_SERVICE);
        this.midiManager = svc instanceof MidiManager ? (MidiManager) svc : null;
        Object usbSvc = this.context.getSystemService(Context.USB_SERVICE);
        this.usbManager = usbSvc instanceof UsbManager ? (UsbManager) usbSvc : null;
        IntentFilter filter = new IntentFilter(ACTION_USB_MIDI_PERMISSION);
        ContextCompat.registerReceiver(this.context, usbReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
        receiverRegistered = true;
    }

    @JavascriptInterface
    public boolean isAvailable() {
        return midiManager != null;
    }

    @JavascriptInterface
    public String open(String token, boolean sysex) {
        try {
            if (midiManager == null) {
                return new JSONObject().put("error", "MIDI is not supported on this device").toString();
            }
            if (!isAllowedOrigin()) {
                return new JSONObject().put("error", "MIDI is only available to emwaver.ai pages").toString();
            }
            synchronized (lock) {
                activeToken = token;
                if (midiThread == null) {
                    midiThread = new HandlerThread("emw-midi");
                    midiThread.start();
                    midiHandler = new Handler(midiThread.getLooper());
                }
                if (!started) {
                    started = true;
                    midiManager.registerDeviceCallback(deviceCallback, midiHandler);
                }
            }
            requestMissingUsbMidiPermissions();
            rescan();
            return new JSONObject().put("ports", buildPortsJson()).toString();
        } catch (JSONException e) {
            return "{\"error\":\"Internal MIDI error\"}";
        }
    }

    public void onUsbAttached() {
        synchronized (lock) {
            askedUsbPermission.clear();
        }
        requestMissingUsbMidiPermissions();
        rescan();
    }

    @JavascriptInterface
    public String send(String token, String portId, String base64Data) {
        if (!isAllowedOrigin()) return "MIDI is only available to emwaver.ai pages";
        if (midiManager == null) return "MIDI is not supported on this device";
        byte[] raw;
        try {
            raw = Base64.decode(base64Data, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            return "Malformed MIDI payload";
        }

        MidiInputPort port;
        synchronized (lock) {
            port = openDeviceInputs.get(portId);
        }
        if (port == null) {
            return "MIDI output " + portId + " is not connected";
        }

        MidiStreamParser parser = new MidiStreamParser();
        List<byte[]> messages = parser.feed(raw);
        if (messages.isEmpty()) return "No complete MIDI message to send";

        try {
            for (byte[] msg : messages) {
                port.send(msg, 0, msg.length, 0);
            }
            return "";
        } catch (IOException e) {
            return "MIDI send failed: " + e.getMessage();
        }
    }

    @JavascriptInterface
    public void close(String token) {
        synchronized (lock) {
            if (token != null && token.equals(activeToken)) {
                activeToken = null;
            }
        }
    }

    public void destroy() {
        if (receiverRegistered) {
            try { context.unregisterReceiver(usbReceiver); } catch (Exception ignored) {}
            receiverRegistered = false;
        }
        synchronized (lock) {
            if (midiManager != null && started) {
                try { midiManager.unregisterDeviceCallback(deviceCallback); } catch (Exception ignored) {}
                started = false;
            }
            for (MidiOutputPort p : openDeviceOutputs.values()) {
                try { p.close(); } catch (IOException ignored) {}
            }
            for (MidiInputPort p : openDeviceInputs.values()) {
                try { p.close(); } catch (IOException ignored) {}
            }
            for (MidiDevice d : openDevices.values()) {
                try { d.close(); } catch (IOException ignored) {}
            }
            openDeviceOutputs.clear();
            openDeviceInputs.clear();
            openDevices.clear();
            openingDevices.clear();
            askedUsbPermission.clear();
            inputPorts.clear();
            outputPorts.clear();
            parsers.clear();
            activeToken = null;
            if (midiThread != null) {
                midiThread.quitSafely();
                midiThread = null;
                midiHandler = null;
            }
        }
    }

    private void rescan() {
        if (midiManager == null) return;
        for (MidiDeviceInfo info : listMidiDevices()) {
            ensureUsbPermissionAndOpen(info);
        }
        pushPorts();
    }

    @SuppressWarnings("deprecation")
    private List<MidiDeviceInfo> listMidiDevices() {
        Map<Integer, MidiDeviceInfo> seen = new HashMap<>();
        MidiDeviceInfo[] legacy = midiManager.getDevices();
        if (legacy != null) {
            for (MidiDeviceInfo i : legacy) seen.put(i.getId(), i);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            Set<MidiDeviceInfo> stream = midiManager.getDevicesForTransport(MidiManager.TRANSPORT_MIDI_BYTE_STREAM);
            if (stream != null) {
                for (MidiDeviceInfo i : stream) seen.put(i.getId(), i);
            }
        }
        return new ArrayList<>(seen.values());
    }

    private void requestMissingUsbMidiPermissions() {
        if (usbManager == null) return;
        Map<String, UsbDevice> list = usbManager.getDeviceList();
        if (list == null) return;
        for (UsbDevice dev : list.values()) {
            if (!isMidiUsbDevice(dev)) continue;
            if (usbManager.hasPermission(dev)) continue;
            String key = dev.getDeviceName();
            synchronized (lock) {
                if (askedUsbPermission.contains(key)) continue;
                askedUsbPermission.add(key);
            }
            Intent permIntent = new Intent(ACTION_USB_MIDI_PERMISSION).setPackage(context.getPackageName());
            int flags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
            PendingIntent pi = PendingIntent.getBroadcast(context, key.hashCode(), permIntent, flags);
            usbManager.requestPermission(dev, pi);
        }
    }

    private void ensureUsbPermissionAndOpen(MidiDeviceInfo info) {
        if (info == null) return;
        UsbDevice usb = usbDeviceOf(info);
        if (usb != null && usbManager != null && !usbManager.hasPermission(usb)) {
            String key = usb.getDeviceName();
            boolean shouldAsk;
            synchronized (lock) {
                shouldAsk = askedUsbPermission.add(key);
            }
            if (shouldAsk) {
                Intent permIntent = new Intent(ACTION_USB_MIDI_PERMISSION).setPackage(context.getPackageName());
                int flags = PendingIntent.FLAG_UPDATE_CURRENT
                    | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
                PendingIntent pi = PendingIntent.getBroadcast(context, key.hashCode(), permIntent, flags);
                usbManager.requestPermission(usb, pi);
            }
            return;
        }
        openDevice(info);
    }

    private void openDevice(MidiDeviceInfo info) {
        if (midiManager == null || info == null) return;
        final int devId = info.getId();
        Handler h;
        synchronized (lock) {
            if (openDevices.containsKey(devId) || openingDevices.contains(devId)) return;
            openingDevices.add(devId);
            h = midiHandler != null ? midiHandler : mainHandler;
        }
        midiManager.openDevice(info, device -> {
            synchronized (lock) {
                openingDevices.remove(devId);
            }
            if (device == null) return;
            registerDevicePorts(info, device);
            pushPorts();
        }, h);
    }

    private void registerDevicePorts(MidiDeviceInfo info, MidiDevice device) {
        Bundle props = info.getProperties();
        UsbDevice usb = usbDeviceOf(info);
        String name = safeProp(props, MidiDeviceInfo.PROPERTY_NAME, "");
        String product = safeProp(props, MidiDeviceInfo.PROPERTY_PRODUCT, "");
        String devName = !name.isEmpty() ? name : !product.isEmpty() ? product
            : (usb != null && usb.getVendorId() == STM32_VID ? "EMWaver" : "MIDI Device");
        if (!product.isEmpty() && !devName.toLowerCase().contains("waver") && product.toLowerCase().contains("waver")) {
            devName = product;
        }
        if (usb != null && usb.getVendorId() == STM32_VID && !devName.toLowerCase().contains("waver")) {
            devName = "EMWaver (" + devName + ")";
        }
        String manufacturer = safeProp(props, MidiDeviceInfo.PROPERTY_MANUFACTURER, "");
        String version = safeProp(props, MidiDeviceInfo.PROPERTY_VERSION, "");
        int devId = info.getId();

        synchronized (lock) {
            openDevices.put(devId, device);
            for (MidiDeviceInfo.PortInfo pi : info.getPorts()) {
                String pName = pi.getName() != null && !pi.getName().isEmpty()
                    ? devName + " · " + pi.getName()
                    : devName;
                if (pi.getType() == MidiDeviceInfo.PortInfo.TYPE_OUTPUT) {
                    final String id = "in-" + devId + "-" + pi.getPortNumber();
                    PortMeta meta = new PortMeta(id, pName, manufacturer, version, devId, pi.getPortNumber(), true);
                    inputPorts.put(id, meta);
                    parsers.put(id, new MidiStreamParser());
                    MidiOutputPort outPort = device.openOutputPort(pi.getPortNumber());
                    if (outPort != null) {
                        outPort.connect(new MidiReceiver() {
                            @Override
                            public void onSend(byte[] msg, int offset, int count, long timestamp) {
                                handleIncoming(id, msg, offset, count);
                            }
                        });
                        openDeviceOutputs.put(id, outPort);
                    }
                } else if (pi.getType() == MidiDeviceInfo.PortInfo.TYPE_INPUT) {
                    final String id = "out-" + devId + "-" + pi.getPortNumber();
                    PortMeta meta = new PortMeta(id, pName, manufacturer, version, devId, pi.getPortNumber(), false);
                    outputPorts.put(id, meta);
                    MidiInputPort inPort = device.openInputPort(pi.getPortNumber());
                    if (inPort != null) {
                        openDeviceInputs.put(id, inPort);
                    }
                }
            }
        }
    }

    private void removeDevice(int devId) {
        synchronized (lock) {
            inputPorts.entrySet().removeIf(e -> {
                if (e.getValue().deviceId != devId) return false;
                MidiOutputPort p = openDeviceOutputs.remove(e.getKey());
                if (p != null) try { p.close(); } catch (IOException ignored) {}
                parsers.remove(e.getKey());
                return true;
            });
            outputPorts.entrySet().removeIf(e -> {
                if (e.getValue().deviceId != devId) return false;
                MidiInputPort p = openDeviceInputs.remove(e.getKey());
                if (p != null) try { p.close(); } catch (IOException ignored) {}
                return true;
            });
            MidiDevice dev = openDevices.remove(devId);
            if (dev != null) try { dev.close(); } catch (IOException ignored) {}
            openingDevices.remove(devId);
        }
    }

    private void handleIncoming(String portId, byte[] msg, int offset, int count) {
        List<byte[]> parsed;
        String token;
        synchronized (lock) {
            MidiStreamParser parser = parsers.get(portId);
            if (parser == null || activeToken == null) return;
            parsed = parser.feed(msg, offset, count);
            token = activeToken;
        }
        if (parsed.isEmpty()) return;

        try {
            JSONArray events = new JSONArray();
            for (byte[] m : parsed) {
                events.put(new JSONObject()
                    .put("p", portId)
                    .put("d", Base64.encodeToString(m, Base64.NO_WRAP)));
            }
            JSONObject payload = new JSONObject().put("events", events);
            pushToJs(token, payload);
        } catch (JSONException ignored) {}
    }

    private void pushPorts() {
        String token;
        JSONObject payload;
        synchronized (lock) {
            token = activeToken;
            if (token == null) return;
            try {
                payload = new JSONObject().put("ports", buildPortsJson());
            } catch (JSONException e) {
                return;
            }
        }
        pushToJs(token, payload);
    }

    private JSONObject buildPortsJson() throws JSONException {
        JSONArray inputs = new JSONArray();
        JSONArray outputs = new JSONArray();
        synchronized (lock) {
            for (PortMeta m : inputPorts.values()) inputs.put(m.toJson());
            for (PortMeta m : outputPorts.values()) outputs.put(m.toJson());
        }
        return new JSONObject().put("inputs", inputs).put("outputs", outputs);
    }

    private void pushToJs(String token, JSONObject payload) {
        final String js = "window.__emwmidi&&window.__emwmidi.push("
            + JSONObject.quote(token) + "," + payload.toString() + ");";
        mainHandler.post(() -> {
            if (webView != null) webView.evaluateJavascript(js, null);
        });
    }

    private boolean isAllowedOrigin() {
        final String[] urlHolder = new String[1];
        if (Looper.myLooper() == Looper.getMainLooper()) {
            urlHolder[0] = webView.getUrl();
        } else {
            final Object waiter = new Object();
            mainHandler.post(() -> {
                urlHolder[0] = webView.getUrl();
                synchronized (waiter) { waiter.notifyAll(); }
            });
            synchronized (waiter) {
                try { waiter.wait(500); } catch (InterruptedException ignored) {}
            }
        }
        if (urlHolder[0] == null) return false;
        Uri uri = Uri.parse(urlHolder[0]);
        return "https".equalsIgnoreCase(uri.getScheme()) && ShellConfig.isAppHost(uri.getHost());
    }

    private static boolean isMidiUsbDevice(UsbDevice dev) {
        if (dev.getVendorId() == STM32_VID && dev.getProductId() == EMW_MIDI_PID) return true;
        for (int i = 0; i < dev.getInterfaceCount(); i++) {
            UsbInterface iface = dev.getInterface(i);
            if (iface.getInterfaceClass() == 1 && iface.getInterfaceSubclass() == 3) return true;
        }
        return false;
    }

    @SuppressWarnings("deprecation")
    private static UsbDevice usbDeviceOf(MidiDeviceInfo info) {
        Bundle props = info.getProperties();
        if (props == null) return null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return props.getParcelable(MidiDeviceInfo.PROPERTY_USB_DEVICE, UsbDevice.class);
        }
        Object prop = props.get(MidiDeviceInfo.PROPERTY_USB_DEVICE);
        return prop instanceof UsbDevice ? (UsbDevice) prop : null;
    }

    @SuppressWarnings("deprecation")
    private static UsbDevice usbDeviceFromIntent(Intent intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice.class);
        }
        return intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
    }

    private static String safeProp(Bundle props, String key, String fallback) {
        if (props == null) return fallback;
        String v = props.getString(key);
        return v != null && !v.isEmpty() ? v : fallback;
    }
}

/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * SPDX-License-Identifier: MIT
 */

package com.emwaver.emwaverandroidapp;

import android.content.Context;
import android.media.midi.MidiDevice;
import android.media.midi.MidiDeviceInfo;
import android.media.midi.MidiInputPort;
import android.media.midi.MidiManager;
import android.media.midi.MidiOutputPort;
import android.media.midi.MidiReceiver;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Web MIDI bridge backed by android.media.midi (USB-MIDI and BLE-MIDI, no runtime permission).
 * Mirrors ios/EMWaver/Bridge/MidiBridge.swift.
 *
 * Direction note (Android MIDI API vs Web MIDI):
 *   - Android MidiDeviceInfo.PortInfo.TYPE_OUTPUT (device -> phone) maps to JS MIDIInput.
 *   - Android MidiDeviceInfo.PortInfo.TYPE_INPUT  (phone -> device) maps to JS MIDIOutput.
 */
public final class MidiBridge {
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

    private final MidiManager midiManager;
    private final WebView webView;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Object lock = new Object();

    private final Map<Integer, MidiDevice> openDevices = new HashMap<>();
    private final Map<String, PortMeta> inputPorts = new HashMap<>();   // JS inputs (device outputs)
    private final Map<String, PortMeta> outputPorts = new HashMap<>();  // JS outputs (device inputs)
    private final Map<String, MidiOutputPort> openDeviceOutputs = new HashMap<>();
    private final Map<String, MidiInputPort> openDeviceInputs = new HashMap<>();
    private final Map<String, MidiStreamParser> parsers = new HashMap<>();

    private boolean started = false;
    private String activeToken = null;

    private final MidiManager.DeviceCallback deviceCallback = new MidiManager.DeviceCallback() {
        @Override
        public void onDeviceAdded(MidiDeviceInfo device) {
            openDevice(device);
            pushPorts();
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
        this.webView = webView;
        Object svc = context.getSystemService(Context.MIDI_SERVICE);
        this.midiManager = svc instanceof MidiManager ? (MidiManager) svc : null;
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
                if (!started) {
                    started = true;
                    midiManager.registerDeviceCallback(deviceCallback, mainHandler);
                    for (MidiDeviceInfo info : midiManager.getDevices()) {
                        openDevice(info);
                    }
                }
            }
            return new JSONObject().put("ports", buildPortsJson()).toString();
        } catch (JSONException e) {
            return "{\"error\":\"Internal MIDI error\"}";
        }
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
                port.send(msg, 0, msg.length);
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
        if (midiManager == null) return;
        synchronized (lock) {
            if (started) {
                try {
                    midiManager.unregisterDeviceCallback(deviceCallback);
                } catch (Exception ignored) {}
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
            inputPorts.clear();
            outputPorts.clear();
            parsers.clear();
            activeToken = null;
        }
    }

    private void openDevice(MidiDeviceInfo info) {
        if (midiManager == null || info == null) return;
        final int devId = info.getId();
        synchronized (lock) {
            if (openDevices.containsKey(devId)) return;
        }
        midiManager.openDevice(info, device -> {
            if (device == null) return;
            registerDevicePorts(info, device);
            pushPorts();
        }, mainHandler);
    }

    private void registerDevicePorts(MidiDeviceInfo info, MidiDevice device) {
        Bundle props = info.getProperties();
        String devName = safeProp(props, MidiDeviceInfo.PROPERTY_NAME, "MIDI Device");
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
                    MidiOutputPort outPort = device.openOutputPort(pi.getPortNumber());
                    if (outPort != null) {
                        parsers.put(id, new MidiStreamParser());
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
        android.net.Uri uri = android.net.Uri.parse(urlHolder[0]);
        return "https".equalsIgnoreCase(uri.getScheme()) && ShellConfig.isAppHost(uri.getHost());
    }

    private static String safeProp(Bundle props, String key, String fallback) {
        if (props == null) return fallback;
        String v = props.getString(key);
        return v != null && !v.isEmpty() ? v : fallback;
    }
}

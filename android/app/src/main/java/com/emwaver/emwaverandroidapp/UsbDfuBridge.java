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
import android.hardware.usb.UsbConfiguration;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbInterface;
import android.hardware.usb.UsbManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.Map;

/**
 * WebUSB control-transfer bridge backed by android.hardware.usb for STM32 ROM DFU flashing
 * (0x0483:0xDF11) inside the EMWaver Android thin shell.
 * Origin-restricted to https://emwaver.ai and https://*.emwaver.ai.
 */
public final class UsbDfuBridge {
    private static final String ACTION_USB_PERMISSION = "com.emwaver.emwaverandroidapp.USB_DFU_PERMISSION";
    private static final int DEFAULT_TIMEOUT_MS = 5000;
    private static final int REQ_SET_INTERFACE = 0x0B;

    private final Context context;
    private final WebView webView;
    private final UsbManager usbManager;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Object lock = new Object();

    private final Map<String, UsbDeviceConnection> openConns = new HashMap<>();
    private final Map<String, Map<Integer, UsbInterface>> claimedIfaces = new HashMap<>();
    private final Map<String, PendingRequest> pendingPermissions = new HashMap<>();
    private boolean receiverRegistered = false;
    private String activeToken = null;

    private static final class PendingRequest {
        final String reqId;
        final String token;
        final String deviceKey;

        PendingRequest(String reqId, String token, String deviceKey) {
            this.reqId = reqId;
            this.token = token;
            this.deviceKey = deviceKey;
        }
    }

    private final BroadcastReceiver usbReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context ctx, Intent intent) {
            if (intent == null || !ACTION_USB_PERMISSION.equals(intent.getAction())) return;
            UsbDevice dev = usbDeviceFromIntent(intent);
            boolean granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false);
            if (dev == null) return;
            String key = deviceKey(dev);
            PendingRequest pending;
            synchronized (lock) {
                pending = pendingPermissions.remove(key);
            }
            if (pending == null) return;
            if (!granted) {
                resolveRequest(pending.token, pending.reqId, null, "USB permission denied");
                return;
            }
            try {
                resolveRequest(pending.token, pending.reqId, describeDevice(dev), null);
            } catch (JSONException e) {
                resolveRequest(pending.token, pending.reqId, null, "Failed to read USB device info");
            }
        }
    };

    public UsbDfuBridge(Context context, WebView webView) {
        this.context = context.getApplicationContext();
        this.webView = webView;
        Object svc = this.context.getSystemService(Context.USB_SERVICE);
        this.usbManager = svc instanceof UsbManager ? (UsbManager) svc : null;
        if (this.usbManager != null) {
            IntentFilter filter = new IntentFilter(ACTION_USB_PERMISSION);
            ContextCompat.registerReceiver(this.context, usbReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
            receiverRegistered = true;
        }
    }

    public void destroy() {
        if (receiverRegistered) {
            try { context.unregisterReceiver(usbReceiver); } catch (Exception ignored) {}
            receiverRegistered = false;
        }
        synchronized (lock) {
            for (String key : openConns.keySet()) {
                releaseAllLocked(key);
                try { openConns.get(key).close(); } catch (Exception ignored) {}
            }
            openConns.clear();
            claimedIfaces.clear();
            pendingPermissions.clear();
            activeToken = null;
        }
    }

    @JavascriptInterface
    public boolean isAvailable() {
        return usbManager != null;
    }

    @JavascriptInterface
    public String getDevices(String token) {
        if (usbManager == null || !isAllowedOrigin()) return "[]";
        synchronized (lock) {
            activeToken = token;
        }
        JSONArray arr = new JSONArray();
        Map<String, UsbDevice> list = usbManager.getDeviceList();
        if (list == null) return "[]";
        for (UsbDevice dev : list.values()) {
            if (!usbManager.hasPermission(dev)) continue;
            if (!isDfuDevice(dev)) continue;
            try {
                arr.put(describeDevice(dev));
            } catch (JSONException ignored) {}
        }
        return arr.toString();
    }

    @JavascriptInterface
    public void requestDevice(String token, String reqId, String filtersJson) {
        if (usbManager == null || !isAllowedOrigin()) {
            resolveRequest(token, reqId, null, "USB is only available to emwaver.ai pages");
            return;
        }
        synchronized (lock) {
            activeToken = token;
        }
        UsbDevice match = findMatchingDevice(filtersJson);
        if (match == null) {
            resolveRequest(token, reqId, null, "NotFoundError: No matching USB DFU device found");
            return;
        }
        if (usbManager.hasPermission(match)) {
            try {
                resolveRequest(token, reqId, describeDevice(match), null);
            } catch (JSONException e) {
                resolveRequest(token, reqId, null, "Failed to read USB device info");
            }
            return;
        }
        String key = deviceKey(match);
        synchronized (lock) {
            pendingPermissions.put(key, new PendingRequest(reqId, token, key));
        }
        Intent permIntent = new Intent(ACTION_USB_PERMISSION).setPackage(context.getPackageName());
        int flags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ? PendingIntent.FLAG_MUTABLE : 0);
        PendingIntent pi = PendingIntent.getBroadcast(context, key.hashCode(), permIntent, flags);
        usbManager.requestPermission(match, pi);
    }

    @JavascriptInterface
    public String open(String id) {
        if (usbManager == null || !isAllowedOrigin()) return errJson("Origin not allowed");
        UsbDevice dev = findByKey(id);
        if (dev == null) return errJson("Device disconnected");
        if (!usbManager.hasPermission(dev)) return errJson("USB permission required");
        synchronized (lock) {
            if (openConns.containsKey(id)) return "{}";
            UsbDeviceConnection conn = usbManager.openDevice(dev);
            if (conn == null) return errJson("Could not open USB device");
            openConns.put(id, conn);
            claimedIfaces.put(id, new HashMap<>());
        }
        return "{}";
    }

    @JavascriptInterface
    public String close(String id) {
        synchronized (lock) {
            releaseAllLocked(id);
            UsbDeviceConnection conn = openConns.remove(id);
            if (conn != null) {
                try { conn.close(); } catch (Exception ignored) {}
            }
            claimedIfaces.remove(id);
        }
        return "{}";
    }

    @JavascriptInterface
    public String claimInterface(String id, int interfaceNumber) {
        if (!isAllowedOrigin()) return errJson("Origin not allowed");
        UsbDevice dev = findByKey(id);
        if (dev == null) return errJson("Device disconnected");
        UsbInterface iface = findInterface(dev, interfaceNumber, 0);
        if (iface == null) return errJson("Interface not found");
        synchronized (lock) {
            UsbDeviceConnection conn = openConns.get(id);
            if (conn == null) return errJson("Device not open");
            if (!conn.claimInterface(iface, true)) return errJson("Could not claim USB interface");
            Map<Integer, UsbInterface> claimed = claimedIfaces.get(id);
            if (claimed == null) {
                claimed = new HashMap<>();
                claimedIfaces.put(id, claimed);
            }
            claimed.put(interfaceNumber, iface);
        }
        return "{}";
    }

    @JavascriptInterface
    public String releaseInterface(String id, int interfaceNumber) {
        synchronized (lock) {
            UsbDeviceConnection conn = openConns.get(id);
            Map<Integer, UsbInterface> claimed = claimedIfaces.get(id);
            if (conn != null && claimed != null) {
                UsbInterface iface = claimed.remove(interfaceNumber);
                if (iface != null) {
                    try { conn.releaseInterface(iface); } catch (Exception ignored) {}
                }
            }
        }
        return "{}";
    }

    @JavascriptInterface
    public String selectAlternateInterface(String id, int interfaceNumber, int altSetting) {
        if (!isAllowedOrigin()) return errJson("Origin not allowed");
        UsbDevice dev = findByKey(id);
        if (dev == null) return errJson("Device disconnected");
        UsbInterface target = findInterface(dev, interfaceNumber, altSetting);
        synchronized (lock) {
            UsbDeviceConnection conn = openConns.get(id);
            if (conn == null) return errJson("Device not open");
            if (target != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                conn.setInterface(target);
            } else {
                int rc = conn.controlTransfer(0x01, REQ_SET_INTERFACE, altSetting, interfaceNumber, null, 0, DEFAULT_TIMEOUT_MS);
                if (rc < 0) return errJson("SET_INTERFACE failed");
            }
        }
        return "{}";
    }

    @JavascriptInterface
    public String controlTransferIn(String id, String requestType, String recipient,
                                    int request, int value, int index, int length) {
        if (!isAllowedOrigin()) return errJson("Origin not allowed");
        int bmReq = bmRequestType(true, requestType, recipient);
        int len = Math.max(0, Math.min(length, 4096));
        byte[] buf = new byte[len];
        int n;
        synchronized (lock) {
            UsbDeviceConnection conn = openConns.get(id);
            if (conn == null) return errJson("Device not open");
            n = conn.controlTransfer(bmReq, request, value, index, buf, len, DEFAULT_TIMEOUT_MS);
        }
        try {
            if (n < 0) return new JSONObject().put("status", "stall").toString();
            byte[] slice = new byte[n];
            System.arraycopy(buf, 0, slice, 0, n);
            return new JSONObject()
                .put("status", "ok")
                .put("data", Base64.encodeToString(slice, Base64.NO_WRAP))
                .toString();
        } catch (JSONException e) {
            return errJson("JSON error");
        }
    }

    @JavascriptInterface
    public String controlTransferOut(String id, String requestType, String recipient,
                                     int request, int value, int index, String base64Data) {
        if (!isAllowedOrigin()) return errJson("Origin not allowed");
        int bmReq = bmRequestType(false, requestType, recipient);
        byte[] buf = null;
        int len = 0;
        if (base64Data != null && !base64Data.isEmpty()) {
            try {
                buf = Base64.decode(base64Data, Base64.DEFAULT);
                len = buf.length;
            } catch (IllegalArgumentException e) {
                return errJson("Malformed data");
            }
        }
        int n;
        synchronized (lock) {
            UsbDeviceConnection conn = openConns.get(id);
            if (conn == null) return errJson("Device not open");
            n = conn.controlTransfer(bmReq, request, value, index, buf, len, DEFAULT_TIMEOUT_MS);
        }
        try {
            if (n < 0) return new JSONObject().put("status", "stall").toString();
            return new JSONObject().put("status", "ok").put("bytesWritten", n).toString();
        } catch (JSONException e) {
            return errJson("JSON error");
        }
    }

    /** USB 2.0 Table 9-2 bmRequestType builder (tested by JVM unit tests). */
    public static int bmRequestType(boolean dirIn, String requestType, String recipient) {
        int val = dirIn ? 0x80 : 0x00;
        if ("class".equalsIgnoreCase(requestType)) val |= 0x20;
        else if ("vendor".equalsIgnoreCase(requestType)) val |= 0x40;
        if ("interface".equalsIgnoreCase(recipient)) val |= 0x01;
        else if ("endpoint".equalsIgnoreCase(recipient)) val |= 0x02;
        else if ("other".equalsIgnoreCase(recipient)) val |= 0x03;
        return val;
    }

    private void releaseAllLocked(String id) {
        UsbDeviceConnection conn = openConns.get(id);
        Map<Integer, UsbInterface> claimed = claimedIfaces.get(id);
        if (conn == null || claimed == null) return;
        for (UsbInterface iface : claimed.values()) {
            try { conn.releaseInterface(iface); } catch (Exception ignored) {}
        }
        claimed.clear();
    }

    private UsbDevice findMatchingDevice(String filtersJson) {
        Map<String, UsbDevice> list = usbManager.getDeviceList();
        if (list == null || list.isEmpty()) return null;
        JSONArray filters = null;
        try {
            if (filtersJson != null && !filtersJson.isEmpty()) filters = new JSONArray(filtersJson);
        } catch (JSONException ignored) {}
        for (UsbDevice dev : list.values()) {
            if (filters == null || filters.length() == 0) {
                if (isDfuDevice(dev)) return dev;
                continue;
            }
            for (int i = 0; i < filters.length(); i++) {
                JSONObject f = filters.optJSONObject(i);
                if (f == null) continue;
                boolean vidOk = !f.has("vendorId") || dev.getVendorId() == f.optInt("vendorId", -1);
                boolean pidOk = !f.has("productId") || dev.getProductId() == f.optInt("productId", -1);
                if (vidOk && pidOk) return dev;
            }
        }
        return null;
    }

    private UsbDevice findByKey(String id) {
        Map<String, UsbDevice> list = usbManager.getDeviceList();
        if (list == null) return null;
        for (UsbDevice dev : list.values()) {
            if (deviceKey(dev).equals(id)) return dev;
        }
        return null;
    }

    private static UsbInterface findInterface(UsbDevice dev, int ifaceNum, int altSetting) {
        int count = dev.getInterfaceCount();
        for (int i = 0; i < count; i++) {
            UsbInterface iface = dev.getInterface(i);
            if (iface.getId() == ifaceNum && iface.getAlternateSetting() == altSetting) return iface;
        }
        for (int i = 0; i < count; i++) {
            UsbInterface iface = dev.getInterface(i);
            if (iface.getId() == ifaceNum) return iface;
        }
        return null;
    }

    private static boolean isDfuDevice(UsbDevice dev) {
        if (dev.getVendorId() == 0x0483 && dev.getProductId() == 0xDF11) return true;
        for (int i = 0; i < dev.getInterfaceCount(); i++) {
            UsbInterface iface = dev.getInterface(i);
            if (iface.getInterfaceClass() == 0xFE && iface.getInterfaceSubclass() == 0x01) return true;
        }
        return false;
    }

    private JSONObject describeDevice(UsbDevice dev) throws JSONException {
        JSONArray cfgs = new JSONArray();
        int cfgCount = dev.getConfigurationCount();
        for (int c = 0; c < cfgCount; c++) {
            UsbConfiguration cfg = dev.getConfiguration(c);
            Map<Integer, JSONArray> altsByNum = new HashMap<>();
            for (int i = 0; i < cfg.getInterfaceCount(); i++) {
                UsbInterface iface = cfg.getInterface(i);
                JSONArray alts = altsByNum.get(iface.getId());
                if (alts == null) {
                    alts = new JSONArray();
                    altsByNum.put(iface.getId(), alts);
                }
                alts.put(new JSONObject()
                    .put("alternateSetting", iface.getAlternateSetting())
                    .put("interfaceClass", iface.getInterfaceClass())
                    .put("interfaceSubclass", iface.getInterfaceSubclass())
                    .put("interfaceProtocol", iface.getInterfaceProtocol())
                    .put("interfaceName", iface.getName() != null ? iface.getName() : ""));
            }
            JSONArray ifaces = new JSONArray();
            for (Map.Entry<Integer, JSONArray> e : altsByNum.entrySet()) {
                ifaces.put(new JSONObject()
                    .put("interfaceNumber", e.getKey())
                    .put("alternates", e.getValue()));
            }
            cfgs.put(new JSONObject()
                .put("configurationValue", cfg.getId())
                .put("interfaces", ifaces));
        }
        return new JSONObject()
            .put("id", deviceKey(dev))
            .put("vendorId", dev.getVendorId())
            .put("productId", dev.getProductId())
            .put("productName", dev.getProductName() != null ? dev.getProductName() : "")
            .put("manufacturerName", dev.getManufacturerName() != null ? dev.getManufacturerName() : "")
            .put("configurations", cfgs);
    }

    private void resolveRequest(String token, String reqId, JSONObject device, String error) {
        try {
            JSONObject payload = new JSONObject().put("reqId", reqId);
            if (device != null) payload.put("device", device);
            if (error != null) payload.put("error", error);
            final String js = "window.__emwusb&&window.__emwusb.resolve("
                + JSONObject.quote(token) + "," + payload.toString() + ");";
            mainHandler.post(() -> {
                if (webView != null) webView.evaluateJavascript(js, null);
            });
        } catch (JSONException ignored) {}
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

    private static String deviceKey(UsbDevice dev) {
        return dev.getVendorId() + ":" + dev.getProductId() + ":" + dev.getDeviceName();
    }

    @SuppressWarnings("deprecation")
    private static UsbDevice usbDeviceFromIntent(Intent intent) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            return intent.getParcelableExtra(UsbManager.EXTRA_DEVICE, UsbDevice.class);
        }
        return intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
    }

    private static String errJson(String msg) {
        try {
            return new JSONObject().put("error", msg).toString();
        } catch (JSONException e) {
            return "{\"error\":\"USB error\"}";
        }
    }
}

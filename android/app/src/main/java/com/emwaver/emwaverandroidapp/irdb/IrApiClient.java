/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.irdb;

import androidx.annotation.NonNull;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;

/**
 * Client for the IR API on emwaver.ai.
 *
 * This is the app's only network dependency. Everything else — remotes, saved
 * signals, device control — is local. The API fronts two things the phone
 * cannot reasonably carry: IRDB (the crowd-sourced remote database) and
 * IrpTransmogrifier, which turns a protocol code into the microsecond pulse
 * train the device transmits.
 */
public final class IrApiClient {

    public static final String DEFAULT_BASE_URL = "https://emwaver.ai";

    private static final MediaType JSON = MediaType.parse("application/json; charset=utf-8");

    private final String baseUrl;
    private final OkHttpClient http;

    public IrApiClient() {
        this(DEFAULT_BASE_URL);
    }

    public IrApiClient(String baseUrl) {
        this.baseUrl = baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
        this.http = new OkHttpClient.Builder()
                .connectTimeout(10, TimeUnit.SECONDS)
                .readTimeout(20, TimeUnit.SECONDS)
                .build();
    }

    /** One remote key as IRDB stores it: a protocol plus a device/subdevice/function triple. */
    public static final class IrCode {
        public String functionName;
        public String protocol;
        public int device;
        public int subdevice;
        public int function;

        @NonNull
        @Override
        public String toString() {
            return functionName;
        }
    }

    /** A rendered pulse train, ready to transmit. */
    public static final class RenderedSignal {
        public int frequencyHz;
        public int[] introUs;
        public int[] repeatUs;
        public int[] endingUs;
        public int repeatCount;

        /** intro + repeat, which is what a single key press sends. */
        public int[] flatten() {
            int[] a = introUs != null ? introUs : new int[0];
            int[] b = repeatUs != null ? repeatUs : new int[0];
            int[] out = new int[a.length + b.length];
            System.arraycopy(a, 0, out, 0, a.length);
            System.arraycopy(b, 0, out, a.length, b.length);
            return out;
        }
    }

    // ---------------------------------------------------------------
    // Browse
    // ---------------------------------------------------------------

    public List<String> brands() throws IOException {
        return stringList(getJson("/api/ir/brands"), "brands");
    }

    public List<String> deviceTypes(String brand) throws IOException {
        return stringList(getJson("/api/ir/brands/" + encode(brand) + "/devices"), "deviceTypes");
    }

    /**
     * Without device/subdevice this lists the code files for a brand + type;
     * with them it returns the actual keys.
     */
    public List<String> codeFiles(String brand, String deviceType) throws IOException {
        JSONObject body = getJson("/api/ir/codes?brand=" + encode(brand) + "&type=" + encode(deviceType));
        JSONArray files = body.optJSONArray("files");
        List<String> out = new ArrayList<>();
        if (files != null) {
            for (int i = 0; i < files.length(); i++) {
                JSONObject file = files.optJSONObject(i);
                if (file != null) {
                    String name = file.optString("name", null);
                    if (name != null) {
                        out.add(name);
                    }
                } else {
                    out.add(files.optString(i));
                }
            }
        }
        return out;
    }

    public List<IrCode> codes(String brand, String deviceType, String device, String subdevice)
            throws IOException {
        StringBuilder path = new StringBuilder("/api/ir/codes?brand=")
                .append(encode(brand)).append("&type=").append(encode(deviceType));
        if (device != null && !device.isEmpty()) {
            path.append("&device=").append(encode(device));
        }
        if (subdevice != null && !subdevice.isEmpty()) {
            path.append("&sub=").append(encode(subdevice));
        }

        JSONArray rows = getJson(path.toString()).optJSONArray("codes");
        List<IrCode> out = new ArrayList<>();
        if (rows == null) {
            return out;
        }
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.optJSONObject(i);
            if (row == null) {
                continue;
            }
            IrCode code = new IrCode();
            code.functionName = row.optString("functionname", row.optString("name", "key " + i));
            code.protocol = row.optString("protocol", "");
            code.device = row.optInt("device", -1);
            code.subdevice = row.optInt("subdevice", -1);
            code.function = row.optInt("function", -1);
            out.add(code);
        }
        return out;
    }

    // ---------------------------------------------------------------
    // Render / decode
    // ---------------------------------------------------------------

    /** Turn a protocol code into microsecond pulses plus its carrier frequency. */
    public RenderedSignal render(String protocol, int device, int subdevice, int function)
            throws IOException {
        try {
            JSONObject params = new JSONObject();
            params.put("D", device);
            if (subdevice >= 0) {
                params.put("S", subdevice);
            }
            params.put("F", function);

            JSONObject request = new JSONObject();
            request.put("protocol", protocol);
            request.put("params", params);

            JSONObject body = postJson("/api/ir/render", request);
            RenderedSignal signal = new RenderedSignal();
            signal.frequencyHz = body.optInt("frequencyHz", 38000);
            signal.introUs = intArray(body.optJSONArray("introUs"));
            signal.repeatUs = intArray(body.optJSONArray("repeatUs"));
            signal.endingUs = intArray(body.optJSONArray("endingUs"));
            signal.repeatCount = body.optInt("repeatCount", 1);
            return signal;
        } catch (JSONException e) {
            throw new IOException("could not build the render request", e);
        }
    }

    /** Best-effort: name the protocol behind a captured pulse train. */
    public IrCode decode(int frequencyHz, int[] timingsUs) throws IOException {
        try {
            JSONArray timings = new JSONArray();
            for (int t : timingsUs) {
                timings.put(t);
            }
            JSONObject request = new JSONObject();
            request.put("frequencyHz", frequencyHz);
            request.put("timingsUs", timings);

            JSONObject body = postJson("/api/ir/decode", request);
            String protocol = body.optString("protocol", "");
            if (protocol.isEmpty()) {
                return null;
            }
            JSONObject params = body.optJSONObject("params");
            IrCode code = new IrCode();
            code.protocol = protocol;
            code.functionName = protocol;
            code.device = params != null ? params.optInt("D", -1) : -1;
            code.subdevice = params != null ? params.optInt("S", -1) : -1;
            code.function = params != null ? params.optInt("F", -1) : -1;
            return code;
        } catch (JSONException e) {
            throw new IOException("could not build the decode request", e);
        }
    }

    /** True when the render/decode sidecar is up. Browsing works regardless. */
    public boolean healthy() {
        try {
            return getJson("/api/ir/health").optBoolean("available", false);
        } catch (IOException e) {
            return false;
        }
    }

    // ---------------------------------------------------------------
    // Transport
    // ---------------------------------------------------------------

    private JSONObject getJson(String path) throws IOException {
        Request request = new Request.Builder().url(baseUrl + path).get().build();
        return execute(request);
    }

    private JSONObject postJson(String path, JSONObject body) throws IOException {
        Request request = new Request.Builder()
                .url(baseUrl + path)
                .post(RequestBody.create(body.toString(), JSON))
                .build();
        return execute(request);
    }

    private JSONObject execute(Request request) throws IOException {
        try (Response response = http.newCall(request).execute()) {
            ResponseBody body = response.body();
            String text = body != null ? body.string() : "";
            if (!response.isSuccessful()) {
                if (response.code() == 503) {
                    throw new IOException("the IR service is not available right now");
                }
                throw new IOException("IR API returned " + response.code());
            }
            try {
                return new JSONObject(text);
            } catch (JSONException e) {
                throw new IOException("IR API returned something that is not JSON", e);
            }
        }
    }

    private static List<String> stringList(JSONObject body, String key) {
        JSONArray array = body.optJSONArray(key);
        List<String> out = new ArrayList<>();
        if (array != null) {
            for (int i = 0; i < array.length(); i++) {
                String value = array.optString(i, null);
                if (value != null && !value.isEmpty()) {
                    out.add(value);
                }
            }
        }
        return out;
    }

    private static int[] intArray(JSONArray array) {
        if (array == null) {
            return new int[0];
        }
        int[] out = new int[array.length()];
        for (int i = 0; i < array.length(); i++) {
            out[i] = array.optInt(i, 0);
        }
        return out;
    }

    private static String encode(String value) {
        try {
            return java.net.URLEncoder.encode(value, "UTF-8");
        } catch (java.io.UnsupportedEncodingException e) {
            return value;
        }
    }
}

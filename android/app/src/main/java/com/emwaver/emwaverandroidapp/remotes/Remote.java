/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.remotes;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * A remote is a named set of keys.
 *
 * A key is one of exactly two kinds, and never a script:
 *
 *   CODE — a {protocol, code} pair: the real captured frame, rendered to pulses
 *          on-device by {@link com.emwaver.emwaverandroidapp.signal.IrProtocol}.
 *   RAW  — a captured bitstream, transmitted straight back out.
 *
 * The {protocol, device, subdevice, function} tuple this used to carry was an
 * IRDB abstraction and is gone — deleted, not migrated. A pre-IRDB-removal file
 * still loads, but its code keys have no code and will say so when pressed
 * rather than transmitting something invented from the old tuple.
 */
public final class Remote {

    public static final String KIND_CODE = "code";
    public static final String KIND_RAW = "raw";

    /** What {@link #KIND_CODE} keys were called while the codes came from IRDB. */
    private static final String KIND_CODE_LEGACY = "irdb";

    public String name;
    public final List<Key> keys = new ArrayList<>();

    public Remote(String name) {
        this.name = name;
    }

    public static final class Key {
        public String name;
        public String kind = KIND_CODE;
        public String color = "";

        // Code keys: the protocol name and the frame itself, as stored hex.
        public String protocol = "";
        public String code = "";

        // Raw keys: signed microsecond timings (positive = mark, negative = space)
        public int[] timingsUs = new int[0];
        public int carrierHz = 38000;

        public boolean isRaw() {
            return KIND_RAW.equals(kind);
        }

        JSONObject toJson() throws JSONException {
            JSONObject o = new JSONObject();
            o.put("name", name);
            o.put("kind", kind);
            if (color != null && !color.isEmpty()) {
                o.put("color", color);
            }
            if (isRaw()) {
                JSONArray timings = new JSONArray();
                for (int t : timingsUs) {
                    timings.put(t);
                }
                o.put("timingsUs", timings);
                o.put("carrierHz", carrierHz);
            } else {
                o.put("protocol", protocol);
                o.put("code", code);
            }
            return o;
        }

        static Key fromJson(JSONObject o) {
            Key key = new Key();
            key.name = o.optString("name", "key");
            key.color = o.optString("color", "");
            key.protocol = o.optString("protocol", "");
            key.code = o.optString("code", "");
            key.carrierHz = o.optInt("carrierHz", 38000);

            JSONArray timings = o.optJSONArray("timingsUs");
            if (timings != null) {
                key.timingsUs = new int[timings.length()];
                for (int i = 0; i < timings.length(); i++) {
                    key.timingsUs[i] = timings.optInt(i, 0);
                }
            }

            // Files written before the pivot have no "kind": infer it. A key with
            // a protocol is a code key; anything else with timings is raw.
            String kind = o.optString("kind", "");
            if (kind.isEmpty()) {
                kind = key.protocol.isEmpty() && key.timingsUs.length > 0 ? KIND_RAW : KIND_CODE;
            } else if (KIND_CODE_LEGACY.equals(kind)) {
                kind = KIND_CODE;
            }
            key.kind = kind;
            return key;
        }
    }

    public JSONObject toJson() throws JSONException {
        JSONObject o = new JSONObject();
        o.put("name", name);
        JSONArray array = new JSONArray();
        for (Key key : keys) {
            array.put(key.toJson());
        }
        o.put("buttons", array);
        return o;
    }

    public static Remote fromJson(JSONObject o) {
        Remote remote = new Remote(o.optString("name", "Remote"));
        // "buttons" is what the pre-pivot files used; keep reading it.
        JSONArray array = o.optJSONArray("buttons");
        if (array == null) {
            array = o.optJSONArray("keys");
        }
        if (array != null) {
            for (int i = 0; i < array.length(); i++) {
                JSONObject entry = array.optJSONObject(i);
                if (entry != null) {
                    remote.keys.add(Key.fromJson(entry));
                }
            }
        }
        return remote;
    }
}

/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.rfid;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/**
 * A MIFARE Classic 1K dump: the card's identity, the key it was read with, and
 * the 64 blocks as 32 uppercase hex digits each (null where unread). The JSON
 * is the file format in docs/rfid-gpio-waver.md, identical on iOS.
 */
public final class MifareDump {

    public static final String FORMAT = "emwaver-mifare-1k";

    /** The file's base name; null until the dump has been stored. Not in the JSON. */
    public String id;
    public String name;
    public String uid;
    public String atqa;
    public String sak;
    public String created;
    /** "A" or "B". */
    public String keyType;
    public String key;
    public final String[] blocks = new String[RfidLogic.BLOCKS];

    private static SimpleDateFormat format() {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f;
    }

    /** ISO-8601 UTC, to the second. */
    public static String now() {
        return format().format(new Date());
    }

    /** {@link #created} as Unix seconds; it names the dump's file. */
    public long createdEpochSeconds() throws ParseException {
        return format().parse(created).getTime() / 1000;
    }

    public JSONObject toJson() throws JSONException {
        JSONArray array = new JSONArray();
        for (String block : blocks) {
            array.put(block == null ? JSONObject.NULL : block);
        }
        return new JSONObject()
                .put("format", FORMAT)
                .put("version", 1)
                .put("name", name)
                .put("uid", uid)
                .put("atqa", atqa)
                .put("sak", sak)
                .put("created", created)
                .put("keyType", keyType)
                .put("key", key)
                .put("blocks", array);
    }

    public static MifareDump fromJson(JSONObject json) throws JSONException {
        if (!FORMAT.equals(json.optString("format"))) {
            throw new JSONException("not an EMWaver MIFARE 1K dump");
        }
        JSONArray array = json.getJSONArray("blocks");
        if (array.length() != RfidLogic.BLOCKS) {
            throw new JSONException("expected " + RfidLogic.BLOCKS + " blocks");
        }
        MifareDump dump = new MifareDump();
        dump.name = json.getString("name");
        dump.uid = json.getString("uid");
        dump.atqa = json.getString("atqa");
        dump.sak = json.getString("sak");
        dump.created = json.getString("created");
        dump.keyType = json.getString("keyType");
        dump.key = json.getString("key");
        for (int i = 0; i < RfidLogic.BLOCKS; i++) {
            if (!array.isNull(i)) {
                String block = array.getString(i);
                if (RfidLogic.parseHex(block, RfidLogic.BLOCK_BYTES) == null) {
                    throw new JSONException("block " + i + " is not 32 hex digits");
                }
                dump.blocks[i] = block;
            }
        }
        return dump;
    }
}

/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.ir;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * The bundled remote database, read from {@code assets/ir/}.
 *
 * 14,847 remotes and 358,572 codes ship inside the app, so browsing and pressing
 * a key are both entirely offline — this is what replaced the IRDB service, and
 * with it the app's last network call.
 *
 * The bundle is split so that opening the browser does not mean parsing 8 MB:
 *
 *   index.json     the search surface — brands, remote labels, and the interned
 *                  name/protocol tables. 1.5 MB, parsed once and held.
 *   keys-<s>.json  32 shards of the key data. One is read when a remote is
 *                  opened, and not before.
 *
 * Button names and protocol names are interned in the index because they repeat
 * across the corpus: a key is stored as {@code [nameIdx, codeHex, protoIdx]} and
 * resolved against those tables here. That is what took the bundle from 15 MB to
 * 8.1 MB, and it is why {@link Key} exists — callers see resolved strings and
 * never the indices.
 */
public final class IrLibrary {

    private static final String DIR = "ir";
    private static final String INDEX = DIR + "/index.json";
    private static final int SUPPORTED_VERSION = 1;

    /** One remote in the index. The shard coordinates stay package-private. */
    public static final class Entry {
        /** Empty for the 8,041 remotes the source database left unbranded. */
        public final String brand;
        public final String label;
        public final int keyCount;
        private final int shard;
        private final int indexInShard;

        Entry(String brand, String label, int keyCount, int shard, int indexInShard) {
            this.brand = brand;
            this.label = label;
            this.keyCount = keyCount;
            this.shard = shard;
            this.indexInShard = indexInShard;
        }

        /** "SAMSUNG · TV" where there is a brand, just the label where there is not. */
        public String title() {
            return brand.isEmpty() ? label : brand + " · " + label;
        }
    }

    /** One key of one remote, with both interned fields already resolved. */
    public static final class Key {
        public final String name;
        public final String code;
        public final String protocol;

        Key(String name, String code, String protocol) {
            this.name = name;
            this.code = code;
            this.protocol = protocol;
        }
    }

    // The index is ~1.5 MB of JSON and the browser is entered repeatedly, so it
    // is parsed once per process rather than once per visit.
    private static volatile IrLibrary instance;

    private final Context context;
    private final String[] brands;
    private final String[] names;
    private final String[] protocols;
    private final List<Entry> remotes;

    /**
     * Remotes grouped by brand, built once at load.
     *
     * Scanning all 14,847 remotes per brand would be 18 million comparisons to
     * draw one screen of 1,228 brand rows, and the brand list is the first thing
     * the browser shows.
     */
    private final Map<String, List<Entry>> byBrand;

    private IrLibrary(Context context, String[] brands, String[] names, String[] protocols,
                      List<Entry> remotes, Map<String, List<Entry>> byBrand) {
        this.context = context;
        this.brands = brands;
        this.names = names;
        this.protocols = protocols;
        this.remotes = remotes;
        this.byBrand = byBrand;
    }

    /** Blocking, and the first call parses the index: never call this on the main thread. */
    public static IrLibrary open(Context context) throws IOException {
        IrLibrary local = instance;
        if (local != null) {
            return local;
        }
        synchronized (IrLibrary.class) {
            if (instance == null) {
                instance = load(context.getApplicationContext());
            }
            return instance;
        }
    }

    private static IrLibrary load(Context context) throws IOException {
        JSONObject root;
        try {
            root = new JSONObject(readAsset(context, INDEX));
        } catch (JSONException e) {
            throw new IOException("the bundled remote index is not valid JSON", e);
        }

        try {
            int version = root.optInt("version", 0);
            if (version != SUPPORTED_VERSION) {
                // The reader and the generator are versioned together on purpose:
                // guessing at an unknown layout is how you ship a remote that
                // transmits the wrong key.
                throw new IOException("remote index is version " + version
                        + ", this build reads version " + SUPPORTED_VERSION);
            }

            String[] brands = strings(root.getJSONArray("brands"));
            String[] names = strings(root.getJSONArray("names"));
            String[] protocols = strings(root.getJSONArray("protocols"));

            JSONArray rows = root.getJSONArray("remotes");
            List<Entry> remotes = new ArrayList<>(rows.length());
            Map<String, List<Entry>> byBrand = new HashMap<>();
            for (int i = 0; i < rows.length(); i++) {
                JSONObject row = rows.getJSONObject(i);
                int brandIdx = row.optInt("b", -1);
                // -1 is the unbranded marker, and it is 8,041 of the 14,847.
                String brand = brandIdx >= 0 && brandIdx < brands.length ? brands[brandIdx] : "";
                Entry entry = new Entry(brand, row.optString("l", ""), row.optInt("n", 0),
                        row.optInt("s", -1), row.optInt("i", -1));
                remotes.add(entry);
                if (!brand.isEmpty()) {
                    List<Entry> group = byBrand.get(brand);
                    if (group == null) {
                        group = new ArrayList<>();
                        byBrand.put(brand, group);
                    }
                    group.add(entry);
                }
            }
            for (List<Entry> group : byBrand.values()) {
                Collections.sort(group, (a, b) -> a.label.compareToIgnoreCase(b.label));
            }
            return new IrLibrary(context, brands, names, protocols, remotes, byBrand);
        } catch (JSONException e) {
            throw new IOException("the bundled remote index is missing a field", e);
        }
    }

    // ---------------------------------------------------------------
    // Browsing
    // ---------------------------------------------------------------

    /** Every brand, alphabetically — the first thing the browser shows. */
    public List<String> brands() {
        List<String> out = new ArrayList<>(brands.length);
        Collections.addAll(out, brands);
        Collections.sort(out, String.CASE_INSENSITIVE_ORDER);
        return out;
    }

    /** How many remotes a brand has, for the brand row's subtitle. */
    public int remoteCount(String brand) {
        List<Entry> group = byBrand.get(brand);
        return group == null ? 0 : group.size();
    }

    /** Already sorted by label; the caller must not mutate it. */
    public List<Entry> remotesForBrand(String brand) {
        List<Entry> group = byBrand.get(brand);
        return group == null ? Collections.<Entry>emptyList() : Collections.unmodifiableList(group);
    }

    /** Brands whose name contains the query. */
    public List<String> searchBrands(String query) {
        String needle = query.trim().toLowerCase(Locale.US);
        List<String> out = new ArrayList<>();
        if (needle.isEmpty()) {
            return out;
        }
        for (String brand : brands) {
            if (brand.toLowerCase(Locale.US).contains(needle)) {
                out.add(brand);
            }
        }
        Collections.sort(out, String.CASE_INSENSITIVE_ORDER);
        return out;
    }

    /**
     * Remotes whose label contains the query.
     *
     * This is the only way to reach the 8,041 remotes the source database left
     * unbranded — they are in no brand's list, so without a label search they
     * would ship in the bundle and be invisible in the UI.
     */
    public List<Entry> searchRemotes(String query, int limit) {
        String needle = query.trim().toLowerCase(Locale.US);
        List<Entry> out = new ArrayList<>();
        if (needle.isEmpty()) {
            return out;
        }
        for (Entry entry : remotes) {
            if (entry.label.toLowerCase(Locale.US).contains(needle)) {
                out.add(entry);
                if (out.size() >= limit) {
                    break;
                }
            }
        }
        return out;
    }

    /** Blocking: reads and parses one ~276 KB shard. */
    public List<Key> keys(Entry entry) throws IOException {
        if (entry.shard < 0 || entry.indexInShard < 0) {
            throw new IOException("remote \"" + entry.label + "\" has no shard coordinates");
        }
        String asset = DIR + "/keys-" + entry.shard + ".json";
        JSONArray shard;
        try {
            shard = new JSONArray(readAsset(context, asset));
        } catch (JSONException e) {
            throw new IOException("shard " + entry.shard + " is not valid JSON", e);
        }
        if (entry.indexInShard >= shard.length()) {
            throw new IOException("remote \"" + entry.label + "\" points past the end of shard "
                    + entry.shard);
        }

        JSONArray rows = shard.optJSONArray(entry.indexInShard);
        if (rows == null) {
            throw new IOException("remote \"" + entry.label + "\" has no keys in shard " + entry.shard);
        }

        List<Key> out = new ArrayList<>(rows.length());
        for (int i = 0; i < rows.length(); i++) {
            JSONArray row = rows.optJSONArray(i);
            // A key is [nameIdx, codeHex, protoIdx] — three elements, not an object.
            if (row == null || row.length() < 3) {
                continue;
            }
            String name = lookup(names, row.optInt(0, -1), "key");
            String protocol = lookup(protocols, row.optInt(2, -1), "");
            out.add(new Key(name, row.optString(1, ""), protocol));
        }
        return out;
    }

    // ---------------------------------------------------------------

    private static String lookup(String[] table, int index, String fallback) {
        return index >= 0 && index < table.length ? table[index] : fallback;
    }

    private static String[] strings(JSONArray array) {
        String[] out = new String[array.length()];
        for (int i = 0; i < out.length; i++) {
            out[i] = array.optString(i, "");
        }
        return out;
    }

    private static String readAsset(Context context, String path) throws IOException {
        try (InputStream in = context.getAssets().open(path)) {
            ByteArrayOutputStream buffer = new ByteArrayOutputStream(Math.max(in.available(), 8192));
            byte[] chunk = new byte[16 * 1024];
            int read;
            while ((read = in.read(chunk)) != -1) {
                buffer.write(chunk, 0, read);
            }
            return new String(buffer.toByteArray(), StandardCharsets.UTF_8);
        }
    }
}

/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.remotes;

import android.content.Context;

import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Remotes on disk: one JSON file per remote in app-private storage, which is
 * where the buttons screen always kept them. Nothing leaves the device.
 */
public final class RemoteStore {

    private static final String DIR = "remotes";
    private static final String SUFFIX = ".json";

    private final File dir;

    public RemoteStore(Context context) {
        this.dir = new File(context.getFilesDir(), DIR);
        if (!dir.exists() && !dir.mkdirs()) {
            // Non-fatal: list() returns empty and save() reports the failure.
        }
    }

    public List<String> names() {
        File[] files = dir.listFiles((d, name) -> name.endsWith(SUFFIX));
        List<String> out = new ArrayList<>();
        if (files != null) {
            for (File file : files) {
                String name = file.getName();
                out.add(name.substring(0, name.length() - SUFFIX.length()));
            }
        }
        Collections.sort(out, String.CASE_INSENSITIVE_ORDER);
        return out;
    }

    public Remote load(String name) throws IOException {
        File file = new File(dir, safe(name) + SUFFIX);
        if (!file.exists()) {
            throw new IOException("no such remote: " + name);
        }
        byte[] bytes = new byte[(int) file.length()];
        try (java.io.FileInputStream in = new java.io.FileInputStream(file)) {
            int read = in.read(bytes);
            if (read < 0) {
                throw new IOException("empty remote file: " + name);
            }
        }
        try {
            return Remote.fromJson(new JSONObject(new String(bytes, StandardCharsets.UTF_8)));
        } catch (org.json.JSONException e) {
            throw new IOException("remote file is not valid JSON: " + name, e);
        }
    }

    public void save(Remote remote) throws IOException {
        File file = new File(dir, safe(remote.name) + SUFFIX);
        try (java.io.FileOutputStream out = new java.io.FileOutputStream(file)) {
            out.write(remote.toJson().toString(2).getBytes(StandardCharsets.UTF_8));
        } catch (org.json.JSONException e) {
            throw new IOException("could not serialise the remote", e);
        }
    }

    public boolean delete(String name) {
        return new File(dir, safe(name) + SUFFIX).delete();
    }

    public boolean exists(String name) {
        return new File(dir, safe(name) + SUFFIX).exists();
    }

    /** Names come from the bundled library and from users: keep them filesystem-safe. */
    private static String safe(String name) {
        return name.replaceAll("[^a-zA-Z0-9 ._-]", "_").trim();
    }
}

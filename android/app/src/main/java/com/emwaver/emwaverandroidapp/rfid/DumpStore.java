/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.rfid;

import android.content.Context;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.text.ParseException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** Dumps on disk: one JSON file per dump in app-private storage, files/rfid/. */
public final class DumpStore {

    private static final String SUFFIX = ".json";

    private final File dir;

    public DumpStore(Context context) {
        this.dir = new File(context.getFilesDir(), "rfid");
    }

    /** Every readable dump, newest first. Files that do not parse are skipped. */
    public List<MifareDump> list() {
        List<MifareDump> out = new ArrayList<>();
        File[] files = dir.listFiles((d, name) -> name.endsWith(SUFFIX));
        if (files != null) {
            for (File file : files) {
                String name = file.getName();
                try {
                    out.add(read(file, name.substring(0, name.length() - SUFFIX.length())));
                } catch (IOException | JSONException ignored) {
                    // A hand-edited or truncated file should not hide the others.
                }
            }
        }
        Collections.sort(out, (a, b) -> b.created.compareTo(a.created));
        return out;
    }

    /** Stores the dump under a new id, which is set on it. */
    public void save(MifareDump dump) throws IOException {
        if (!dir.isDirectory() && !dir.mkdirs()) {
            throw new IOException("could not create " + dir);
        }
        try {
            dump.id = dump.uid + "-" + dump.createdEpochSeconds();
        } catch (ParseException e) {
            throw new IOException("bad created date: " + dump.created, e);
        }
        try (FileOutputStream out = new FileOutputStream(file(dump.id))) {
            out.write(dump.toJson().toString(2).getBytes(StandardCharsets.UTF_8));
        } catch (JSONException e) {
            throw new IOException("could not serialise the dump", e);
        }
    }

    public boolean delete(String id) {
        return file(id).delete();
    }

    public File file(String id) {
        return new File(dir, id + SUFFIX);
    }

    private static MifareDump read(File file, String id) throws IOException, JSONException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (FileInputStream in = new FileInputStream(file)) {
            byte[] chunk = new byte[4096];
            for (int n; (n = in.read(chunk)) > 0; ) {
                bytes.write(chunk, 0, n);
            }
        }
        MifareDump dump = MifareDump.fromJson(new JSONObject(bytes.toString("UTF-8")));
        dump.id = id;
        return dump;
    }
}

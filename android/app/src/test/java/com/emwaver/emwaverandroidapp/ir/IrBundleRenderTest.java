/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.ir;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import com.emwaver.emwaverandroidapp.remotes.KeyColor;
import com.emwaver.emwaverandroidapp.signal.IrProtocol;
import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import org.junit.Test;

import java.io.File;
import java.io.IOException;
import java.io.Reader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;

/**
 * The bundle ships; this asserts the app can actually render what is in it.
 *
 * The two halves were built separately — the asset packer decides what to strip,
 * {@link IrProtocol} decides what it will render — and nothing else checks that
 * those two judgements agree. A disagreement is invisible in a build and shows
 * up as a remote whose keys silently do nothing.
 *
 * These are the real shipped assets, not a fixture: the test reads
 * {@code app/src/main/assets/ir/} directly, and it sweeps all 358,572 codes
 * rather than sampling, because a sample passes happily while one whole protocol
 * is broken.
 */
public class IrBundleRenderTest {

    private static final String ASSETS = "android/app/src/main/assets/ir";
    private static final int SHARDS = 32;
    private static final int EXPECTED_REMOTES = 14847;
    private static final int EXPECTED_CODES = 358572;

    /**
     * Codes in the bundle that {@link IrProtocol} refuses, by protocol.
     *
     * **This should be empty and is not.** 196 of the 289,705 NEC rows are not
     * 8 hex digits: 187 are shorter (4–7 digits, consistent with leading zeros
     * stripped somewhere upstream) and 9 are longer (9 and 12 digits, which
     * cannot be a 32-bit NEC frame at all). The packer's own renderable() check
     * passed them; IrProtocol's width check does not.
     *
     * It is pinned rather than tolerated. Fixing the packer should take this to
     * zero and fail this test, which is the point — the number only moves
     * deliberately. The fix is not in this file set: the renderer is held
     * byte-identical to the iOS IrProtocol.swift against a shared fixture, so
     * relaxing NEC's width here would silently break that contract.
     */
    private static final Map<String, Integer> KNOWN_UNRENDERABLE = knownUnrenderable();

    private static Map<String, Integer> knownUnrenderable() {
        Map<String, Integer> out = new LinkedHashMap<>();
        out.put("NEC", 196);
        return out;
    }

    private static File assetDir() {
        File dir = new File(System.getProperty("user.dir", ".")).getAbsoluteFile();
        for (int depth = 0; dir != null && depth < 8; depth++, dir = dir.getParentFile()) {
            File candidate = new File(dir, ASSETS);
            if (candidate.isDirectory()) {
                return candidate;
            }
        }
        throw new IllegalStateException(
                "could not find " + ASSETS + " from " + System.getProperty("user.dir"));
    }

    private static JsonElement read(File file) {
        try (Reader reader = Files.newBufferedReader(file.toPath(), StandardCharsets.UTF_8)) {
            return JsonParser.parseReader(reader);
        } catch (IOException e) {
            throw new IllegalStateException("could not read " + file, e);
        }
    }

    private static String[] table(JsonObject root, String field) {
        JsonArray array = root.getAsJsonArray(field);
        String[] out = new String[array.size()];
        for (int i = 0; i < out.length; i++) {
            out[i] = array.get(i).getAsString();
        }
        return out;
    }

    /**
     * Every protocol named in the bundle is one the renderer knows.
     *
     * The probe code for each protocol is taken from the bundle itself. An
     * earlier version of this test hand-wrote them and reported Samsung36 as
     * unsupported — the renderer was right and the invented 11-digit code was
     * wrong, which is a good argument against a test carrying its own constants
     * when the real data is right there.
     */
    @Test
    public void everyBundledProtocolIsRenderable() {
        File dir = assetDir();
        JsonObject index = read(new File(dir, "index.json")).getAsJsonObject();
        assertEquals("index version", 1, index.get("version").getAsInt());
        String[] protocols = table(index, "protocols");
        assertFalse("the index names no protocols", protocols.length == 0);

        // First code seen for each protocol, and only from a remote that has one.
        Map<String, String> probe = new TreeMap<>();
        for (int shard = 0; shard < SHARDS && probe.size() < protocols.length; shard++) {
            for (JsonElement remote : read(new File(dir, "keys-" + shard + ".json")).getAsJsonArray()) {
                for (JsonElement keyElement : remote.getAsJsonArray()) {
                    JsonArray key = keyElement.getAsJsonArray();
                    String protocol = protocols[key.get(2).getAsInt()];
                    String code = key.get(1).getAsString();
                    // Skip the malformed NEC widths so this test reports on the
                    // protocol name, which is what it is for; the sweep below is
                    // what reports on individual codes.
                    if (!probe.containsKey(protocol) && IrProtocol.isSupported(protocol, code)) {
                        probe.put(protocol, code);
                    }
                }
            }
        }

        TreeSet<String> unknown = new TreeSet<>();
        for (String protocol : protocols) {
            if (!probe.containsKey(protocol)) {
                unknown.add(protocol);
            }
        }
        assertTrue("the bundle names protocols with no renderable code at all: " + unknown,
                unknown.isEmpty());
        System.out.println("protocols in bundle: " + protocols.length + ", all renderable");
    }

    /**
     * How much of the real corpus actually gets colour.
     *
     * {@code docs/ir-key-colors.md} predicts "roughly 35%" from its own measure
     * of the database. That number was measured outside this codebase, so this
     * re-measures it with the shipping classifier over the shipping names — if
     * the implementation reads the table differently from how the spec was
     * counted, the share moves and this says so.
     *
     * Deliberately a wide band. It is here to catch a table that has stopped
     * matching, not to pin a percentage nobody promised.
     */
    @Test
    public void colouringCoversTheShareTheSpecPredicts() {
        File dir = assetDir();
        JsonObject index = read(new File(dir, "index.json")).getAsJsonObject();
        String[] names = table(index, "names");

        int total = 0;
        int coloured = 0;
        int cyrillicColoured = 0;
        Map<String, Integer> byToken = new TreeMap<>();

        for (int shard = 0; shard < SHARDS; shard++) {
            for (JsonElement remote : read(new File(dir, "keys-" + shard + ".json")).getAsJsonArray()) {
                for (JsonElement keyElement : remote.getAsJsonArray()) {
                    String name = names[keyElement.getAsJsonArray().get(0).getAsInt()];
                    KeyColor.Token token = KeyColor.of(name);
                    total++;
                    Integer count = byToken.get(token.name());
                    byToken.put(token.name(), count == null ? 1 : count + 1);
                    if (token != KeyColor.Token.NEUTRAL) {
                        coloured++;
                        if (isCyrillic(name)) {
                            cyrillicColoured++;
                        }
                    }
                }
            }
        }

        double share = (double) coloured / total;
        System.out.println("classified " + total + " codes: " + byToken);
        System.out.printf("non-neutral share: %.1f%% (spec predicts ~35%%)%n", share * 100);
        System.out.println("Cyrillic names matched: " + cyrillicColoured);

        assertTrue("non-neutral share is " + share + ", far from the ~35% the spec measured — "
                        + "the table has probably stopped matching", share > 0.20 && share < 0.55);
        assertTrue("no Cyrillic name matched any row, yet 7,039 of the distinct names are "
                        + "Cyrillic — the Russian half of the table is not working",
                cyrillicColoured > 0);
    }

    private static boolean isCyrillic(String name) {
        for (int i = 0; i < name.length(); i++) {
            if (Character.UnicodeBlock.of(name.charAt(i)) == Character.UnicodeBlock.CYRILLIC) {
                return true;
            }
        }
        return false;
    }

    /** Every shipped code renders, except the pinned set above. */
    @Test
    public void everyBundledCodeRenders() {
        File dir = assetDir();
        JsonObject index = read(new File(dir, "index.json")).getAsJsonObject();
        String[] protocols = table(index, "protocols");

        int codes = 0;
        int remotes = 0;
        Map<String, Integer> failures = new TreeMap<>();
        Map<String, String> firstFailure = new TreeMap<>();

        for (int shard = 0; shard < SHARDS; shard++) {
            File file = new File(dir, "keys-" + shard + ".json");
            assertTrue("missing shard: " + file, file.isFile());

            for (JsonElement remoteElement : read(file).getAsJsonArray()) {
                remotes++;
                for (JsonElement keyElement : remoteElement.getAsJsonArray()) {
                    JsonArray key = keyElement.getAsJsonArray();
                    assertEquals("a key is [nameIdx, codeHex, protoIdx]", 3, key.size());

                    String code = key.get(1).getAsString();
                    int protoIdx = key.get(2).getAsInt();
                    assertTrue("protocol index " + protoIdx + " is outside the table",
                            protoIdx >= 0 && protoIdx < protocols.length);
                    String protocol = protocols[protoIdx];

                    codes++;
                    String problem = null;
                    try {
                        if (IrProtocol.render(protocol, code).pulsesUs.length == 0) {
                            problem = "rendered to no pulses";
                        }
                    } catch (IrProtocol.UnsupportedCodeException e) {
                        problem = e.getMessage();
                    }
                    if (problem != null) {
                        Integer count = failures.get(protocol);
                        failures.put(protocol, count == null ? 1 : count + 1);
                        if (!firstFailure.containsKey(protocol)) {
                            firstFailure.put(protocol, code + ": " + problem);
                        }
                    }
                }
            }
        }

        // Pin the shape of the bundle too: a packer that silently emitted half
        // the corpus would otherwise pass every assertion below.
        assertEquals("remotes in the bundle", EXPECTED_REMOTES, remotes);
        assertEquals("codes in the bundle", EXPECTED_CODES, codes);
        System.out.println("bundle: " + remotes + " remotes, " + codes + " codes");
        System.out.println("unrenderable: " + failures + " (expected " + KNOWN_UNRENDERABLE + ")");
        for (Map.Entry<String, String> entry : firstFailure.entrySet()) {
            System.out.println("  first " + entry.getKey() + " failure — " + entry.getValue());
        }

        assertEquals("codes the renderer refuses, by protocol — this is pinned, so a change here "
                        + "is either the packer fixed (take it to zero) or a regression",
                KNOWN_UNRENDERABLE, failures);
    }
}

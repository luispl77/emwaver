/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.signal;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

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

/**
 * Pins {@link IrProtocol} to {@code docs/ir-protocol-vectors.json}.
 *
 * The renderer exists twice — this Java and the iOS {@code IrProtocol.swift} —
 * and the two must agree exactly, so both are held to one shared fixture the
 * same way {@link Timings} is held to {@code docs/timings-vectors.json}.
 *
 * **The Java is the reference**: every vector in that file was produced by this
 * class. Which is precisely why it needed its own test. Until now only iOS was
 * checked against the vectors, so a regression *here* failed *there* — pointing
 * at the wrong platform and at a file that had not changed. A reference
 * implementation with no test of its own is not a reference, it is an assumption.
 */
public class IrProtocolConformanceTest {

    private static final String FIXTURE_PATH = "docs/ir-protocol-vectors.json";

    /**
     * Pinned counts. The fixture is a conformance set, so a change to its size
     * is a deliberate edit that has to reach both platforms — not something a
     * "no vectors, nothing failed" run should ever pass silently.
     */
    private static final int EXPECTED_RENDER = 45;
    private static final int EXPECTED_REJECT = 7;

    private static volatile String resolvedFixture = "(not yet resolved)";

    private static File findFixture() {
        File dir = new File(System.getProperty("user.dir", ".")).getAbsoluteFile();
        for (int depth = 0; dir != null && depth < 8; depth++, dir = dir.getParentFile()) {
            File candidate = new File(dir, FIXTURE_PATH);
            if (candidate.isFile()) {
                return candidate;
            }
        }
        return null;
    }

    private static JsonObject loadFixture() {
        File fixture = findFixture();
        if (fixture == null) {
            throw new IllegalStateException("could not find " + FIXTURE_PATH
                    + " walking up from " + System.getProperty("user.dir"));
        }
        resolvedFixture = fixture.getPath();
        try (Reader reader = Files.newBufferedReader(fixture.toPath(), StandardCharsets.UTF_8)) {
            return JsonParser.parseReader(reader).getAsJsonObject();
        } catch (IOException e) {
            throw new IllegalStateException("could not read " + fixture, e);
        }
    }

    private static JsonArray section(String name, int expected) {
        JsonObject root = loadFixture();
        assertTrue("fixture has no `" + name + "` section", root.has(name));
        JsonArray vectors = root.getAsJsonArray(name);
        assertFalse("`" + name + "` section is empty", vectors.isEmpty());
        assertEquals("`" + name + "` should hold " + expected + " vectors — the conformance set "
                        + "is pinned, so a change here is a deliberate fixture edit that must be "
                        + "reflected on both platforms, not a silent shrink",
                expected, vectors.size());
        System.out.println(name + ": " + vectors.size() + " vector(s) from " + resolvedFixture);
        return vectors;
    }

    /** Every render vector reproduces exactly: same carrier, same pulses. */
    @Test
    public void renderMatchesVectors() {
        for (JsonElement element : section("render", EXPECTED_RENDER)) {
            JsonObject vector = element.getAsJsonObject();
            String protocol = vector.get("protocol").getAsString();
            String code = vector.get("code").getAsString();
            String label = protocol + "/" + code;

            IrProtocol.Rendered rendered = IrProtocol.render(protocol, code);

            assertEquals(label + ": carrier", vector.get("carrierHz").getAsInt(), rendered.carrierHz);

            JsonArray expected = vector.getAsJsonArray("pulsesUs");
            assertEquals(label + ": pulse count", expected.size(), rendered.pulsesUs.length);
            for (int i = 0; i < expected.size(); i++) {
                assertEquals(label + ": pulse " + i,
                        expected.get(i).getAsInt(), rendered.pulsesUs[i]);
            }
            System.out.println("  ok  render/" + label + " (" + rendered.pulsesUs.length + " pulses)");
        }
    }

    /**
     * Every reject vector throws, with the stated reason.
     *
     * Checking the message matters as much as checking that it throws: these are
     * the codes the product deliberately refuses rather than guessing at — the
     * RCC2026 family and the truncated 32-bit REC80 captures — and "threw for
     * some other reason" would hide a renderer that had started failing on
     * something it should handle.
     */
    @Test
    public void rejectVectorsThrowWithTheStatedReason() {
        for (JsonElement element : section("reject", EXPECTED_REJECT)) {
            JsonObject vector = element.getAsJsonObject();
            String protocol = vector.get("protocol").getAsString();
            String code = vector.get("code").getAsString();
            String reason = vector.get("reason").getAsString();
            String label = protocol + "/" + code;

            try {
                IrProtocol.render(protocol, code);
                fail(label + " should have been rejected (" + reason + ") but rendered");
            } catch (IrProtocol.UnsupportedCodeException e) {
                assertEquals(label + ": reason", reason, e.getMessage());
                System.out.println("  ok  reject/" + label + " — " + e.getMessage());
            }
        }
    }

    /**
     * The fixture says which oracle it was checked against and when. If that
     * block goes missing, the vectors stop being evidence and become a snapshot
     * of whatever the code did on the day.
     */
    @Test
    public void fixtureRecordsItsOracle() {
        JsonObject root = loadFixture();
        assertTrue("fixture has no `verified` block", root.has("verified"));
        JsonObject verified = root.getAsJsonObject("verified");

        assertTrue("`verified` names no oracle", verified.has("oracle"));
        assertEquals("`verified.failed` should be zero", 0, verified.get("failed").getAsInt());
        assertTrue("`verified.decoded` should cover a real sample, got "
                        + verified.get("decoded").getAsInt(),
                verified.get("decoded").getAsInt() >= 30);
        System.out.println("verified against " + verified.get("oracle").getAsString()
                + " on " + verified.get("date").getAsString()
                + ": " + verified.get("decoded").getAsInt() + " decoded, "
                + verified.get("failed").getAsInt() + " failed");
    }
}

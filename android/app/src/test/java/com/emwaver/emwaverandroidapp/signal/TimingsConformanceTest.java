/*
 * EMWaver
 * Copyright (c) 2026 Luís Marnoto
 * All rights reserved.
 */

package com.emwaver.emwaverandroidapp.signal;

import static org.junit.Assert.assertArrayEquals;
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
 * Pins {@link Timings} to the vectors the iOS {@code Timings.swift} is tested
 * against, so the two copies cannot drift apart in silence.
 *
 * The vectors live at {@code docs/timings-vectors.json} at the repo root —
 * shared with the iOS suite on purpose, because a fixture each would defeat the
 * point. This class is the reference side of that fixture: every expected value
 * in the file was derived from this Java, so a failure here means either the
 * Java changed or the fixture was regenerated without it.
 *
 * A missing or unreadable fixture is a <b>failure</b>, not a skip. Skipping
 * would mean deleting the file turns the conformance suite green, which is the
 * exact state this test exists to end.
 */
public class TimingsConformanceTest {

    private static final String FIXTURE_PATH = "docs/timings-vectors.json";

    /**
     * The fixture actually read, remembered so the runner output can name it.
     * A conformance run that does not say which file it conformed to is a run
     * you have to take on trust.
     */
    private static volatile String resolvedFixture = "(not yet resolved)";

    // --- Fixture loading ---

    /**
     * Walks up from the Gradle working directory (the {@code app} module) to the
     * repo root. Resolving by search rather than by a fixed number of parents
     * keeps this working whether the tests are run from the module, from
     * {@code android/}, or from the repo root.
     */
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
            fail("Timings vector fixture " + FIXTURE_PATH + " not found above "
                    + System.getProperty("user.dir")
                    + ". It is shared with the iOS suite and this Java is its reference; "
                    + "do not weaken this test to a skip.");
        }
        resolvedFixture = fixture.getPath();
        try (Reader reader = Files.newBufferedReader(fixture.toPath(), StandardCharsets.UTF_8)) {
            return JsonParser.parseReader(reader).getAsJsonObject();
        } catch (IOException e) {
            fail("could not read " + fixture + ": " + e);
            throw new AssertionError("unreachable");
        }
    }

    /**
     * The section's vectors, with its size pinned.
     *
     * The count is asserted rather than merely read because the sentence this
     * suite exists to justify — {@code verified.android: "all 27 vectors green"}
     * in the fixture — is a claim about a number. Without this, deleting vectors
     * leaves the suite green and quietly makes that sentence false: an emptied
     * section is the one shape a non-empty check catches, and a shortened one is
     * not. Adding a vector is therefore a two-line change, on purpose; the count
     * here and the section it describes are meant to move together.
     */
    private static JsonArray section(String name, int expected) {
        JsonObject root = loadFixture();
        assertTrue("fixture has no `" + name + "` section", root.has(name));
        JsonArray vectors = root.getAsJsonArray(name);
        assertFalse("`" + name + "` section is empty", vectors.isEmpty());
        assertEquals("`" + name + "` should hold " + expected + " vectors — the conformance set "
                + "is pinned, so a change here is a deliberate fixture edit that must be "
                + "reflected on both platforms and in `verified`, not a silent shrink",
                expected, vectors.size());
        System.out.println(name + ": " + vectors.size() + " vector(s) from " + resolvedFixture);
        return vectors;
    }

    /**
     * Names a vector on stdout once it has passed. The conformance methods each
     * iterate a whole section, so the runner's per-method result says nothing
     * about how many vectors were behind it — an emptied section would still
     * read as one green test. Naming them is what makes the count checkable by
     * whoever reads the output instead of taking it on faith.
     */
    private static void passed(String section, JsonObject vector) {
        System.out.println("  ok  " + section + "/" + name(vector));
    }

    private static int[] ints(JsonObject vector, String key) {
        JsonArray array = vector.getAsJsonArray(key);
        int[] out = new int[array.size()];
        for (int i = 0; i < out.length; i++) {
            out[i] = array.get(i).getAsInt();
        }
        return out;
    }

    /**
     * Buffers are lowercase hex in the fixture, two characters per byte, no
     * prefix and no separators — the same shape the iOS runner decodes.
     */
    private static byte[] bytes(JsonObject vector, String key) {
        String hex = vector.get(key).getAsString();
        assertEquals(key + " is not whole bytes: \"" + hex + "\"", 0, hex.length() % 2);

        byte[] out = new byte[hex.length() / 2];
        for (int i = 0; i < out.length; i++) {
            int value = Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
            out[i] = (byte) value;
        }
        return out;
    }

    private static String name(JsonObject vector) {
        return vector.get("name").getAsString();
    }

    private static String describe(byte[] value) {
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < value.length; i++) {
            if (i > 0) {
                sb.append(", ");
            }
            sb.append(value[i] & 0xFF);
        }
        return sb.append(']').toString();
    }

    // --- Conformance ---

    @Test
    public void toBytesMatchesVectors() {
        for (JsonElement element : section("toBytes", 8)) {
            JsonObject vector = element.getAsJsonObject();
            byte[] expected = bytes(vector, "expectedHex");
            byte[] actual = Timings.toBytes(
                    ints(vector, "pulsesUs"),
                    vector.get("periodUs").getAsInt(),
                    vector.get("maxBytes").getAsInt());

            assertEquals("[" + name(vector) + "] toBytes returned the wrong length — got "
                    + describe(actual) + ", expected " + describe(expected),
                    expected.length, actual.length);
            assertArrayEquals("[" + name(vector) + "] toBytes disagreed with the fixture — got "
                    + describe(actual) + ", expected " + describe(expected),
                    expected, actual);
            passed("toBytes", vector);
        }
    }

    @Test
    public void fromBytesMatchesVectors() {
        for (JsonElement element : section("fromBytes", 6)) {
            JsonObject vector = element.getAsJsonObject();
            assertArrayEquals("[" + name(vector) + "] fromBytes disagreed with the fixture",
                    ints(vector, "expectedPulsesUs"),
                    Timings.fromBytes(bytes(vector, "bufferHex"), vector.get("periodUs").getAsInt()));
            passed("fromBytes", vector);
        }
    }

    @Test
    public void parseMatchesVectors() {
        for (JsonElement element : section("parse", 9)) {
            JsonObject vector = element.getAsJsonObject();
            String text = vector.get("text").getAsString();
            assertArrayEquals("[" + name(vector) + "] parse disagreed with the fixture on \""
                    + text + "\"",
                    ints(vector, "expectedPulsesUs"), Timings.parse(text));
            passed("parse", vector);
        }
    }

    @Test
    public void formatMatchesVectors() {
        for (JsonElement element : section("format", 4)) {
            JsonObject vector = element.getAsJsonObject();
            assertEquals("[" + name(vector) + "] format disagreed with the fixture",
                    vector.get("expectedText").getAsString(),
                    Timings.format(ints(vector, "pulsesUs")));
            passed("format", vector);
        }
    }

    /**
     * The fixture's {@code knownDivergences} sit outside the conformance set
     * because the two platforms genuinely disagree there. Their Java halves are
     * still current behaviour, and the fixture states them as predictions to be
     * checked — so this pins the Java side of {@code tobytes-float-vs-double}.
     *
     * The prediction: 40019999µs at a 40000µs tick quantises to 1001 samples in
     * Java and 1000 in Swift, because {@code Math.abs(us) / (float) period}
     * widens the int operand to the nearest float — 40020000.0f, since floats
     * near 4e7 step by 4 — making the quotient exactly 1000.5, which rounds up.
     * Swift holds 40019999.0 exactly in a Double, gets 1000.499975, and rounds
     * down. 1001 samples is a 126-byte buffer whose last byte holds one bit.
     *
     * If this ever fails, the divergence has moved and the fixture's note needs
     * rewriting — do not adjust the numbers here to match a new result without
     * working out which side changed.
     */
    @Test
    public void floatDivisionDivergenceStillBehavesAsDocumented() {
        byte[] actual = Timings.toBytes(new int[] { 40_019_999 }, 40_000, 256);

        assertEquals("Java should quantise to 1001 samples, a 126-byte buffer", 126, actual.length);
        for (int i = 0; i < 125; i++) {
            assertEquals("byte " + i + " should be a full run of marks", 0xFF, actual[i] & 0xFF);
        }
        assertEquals("the 1001st sample is the only bit in the last byte", 0x01, actual[125] & 0xFF);

        // The same pulse one microsecond lower stays inside the float mantissa
        // and lands on 1000 samples, which is where the two platforms agree.
        assertEquals(125, Timings.toBytes(new int[] { 40_000_000 }, 40_000, 256).length);
    }

    /**
     * Below 2^23 microseconds in a single pulse the float and Double divisions
     * provably agree, which is the fixture's stated reason for leaving the
     * divergence out of the conformance set. Spot-checked here against the
     * Double arithmetic Swift performs, so the claim is not just a comment.
     */
    @Test
    public void quantisationAgreesWithDoubleBelowTheMantissaLimit() {
        int[] periods = { 1, 3, 7, 100, 250, 500, 1000, 40_000 };
        for (int period : periods) {
            for (int us = 1; us < 8_388_608; us += 5039) {
                int viaFloat = Math.round(Math.abs(us) / (float) period);
                int viaDouble = (int) Math.round(Math.abs((double) us) / (double) period);
                assertEquals("float and Double disagree at us=" + us + " period=" + period,
                        viaDouble, viaFloat);
            }
        }
    }

    // --- Edge paths ---
    //
    // Mirrors the iOS suite's own direct cases. Stated here as well as in the
    // fixture because these are the branches a vector set is most likely to
    // leave uncovered, and because they must survive a fixture edit.

    @Test
    public void emptyBufferYieldsNoPulses() {
        assertArrayEquals(new int[0], Timings.fromBytes(new byte[0], 10));
        assertArrayEquals(new int[0], Timings.fromBytes(null, 10));
    }

    @Test
    public void emptyPulsesYieldNoBytes() {
        assertArrayEquals(new byte[0], Timings.toBytes(new int[0], 10, 8));
    }

    @Test
    public void maxBytesTruncatesRatherThanOverruns() {
        // 100000us at 10us/sample is 10000 samples; maxBytes 2 caps it at 16.
        assertArrayEquals(new byte[] { (byte) 0xFF, (byte) 0xFF },
                Timings.toBytes(new int[] { 100_000 }, 10, 2));
    }

    @Test
    public void zeroMaxBytesYieldsNoBytes() {
        assertArrayEquals(new byte[0], Timings.toBytes(new int[] { 9000 }, 10, 0));
    }

    @Test
    public void nonPositivePeriodClampsToOne() {
        // period 0 clamps to 1, so 3us is three set bits in one byte.
        assertArrayEquals(new byte[] { 0b0000_0111 }, Timings.toBytes(new int[] { 3 }, 0, 8));
    }

    @Test
    public void parseDropsZeros() {
        assertArrayEquals(new int[] { 9000, -4500 }, Timings.parse("9000 0 -4500"));
        assertArrayEquals(new int[0], Timings.parse(null));
    }

    @Test
    public void formatOfEmptyIsEmptyString() {
        assertEquals("", Timings.format(new int[0]));
    }

    /**
     * The Java quantiser divides in 32-bit float where the Swift divides in
     * Double, so a quotient sitting exactly on a half tick is the one place the
     * two could round apart. It does not happen for these values — pinned so
     * that a change to either side of the division shows up here rather than as
     * a one-sample difference on the wire.
     */
    @Test
    public void halfTickQuotientsRoundAwayFromZero() {
        assertArrayEquals(new byte[] { 0b0000_0011 }, Timings.toBytes(new int[] { 750 }, 500, 8));
        assertArrayEquals(new byte[] { 0b0000_0001 }, Timings.toBytes(new int[] { 250 }, 500, 8));
        assertArrayEquals(new byte[] { 0b0000_0111 }, Timings.toBytes(new int[] { 1250 }, 500, 8));
        // 0.498 of a tick rounds to nothing and consumes no sample.
        assertArrayEquals(new byte[0], Timings.toBytes(new int[] { 249 }, 500, 8));
    }
}

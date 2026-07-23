package com.continualmi.emwaver.ir;

import org.harctoolbox.irp.IrpDatabase;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertInstanceOf;

/**
 * Exercises the render and decode paths end-to-end against the bundled
 * IrpProtocols.xml. This is also the first real compile of the service (the
 * sandbox that authored it had no JDK), so it doubles as an API smoke test.
 */
class IrServiceTest {

    private static IrService newService() throws Exception {
        return new IrService(IrpDatabase.newDefaultIrpDatabase());
    }

    private static Map<String, Long> necParams() {
        Map<String, Long> params = new HashMap<>();
        params.put("D", 1L);
        params.put("S", 2L);
        params.put("F", 3L);
        return params;
    }

    @Test
    void databaseLoadsManyProtocols() throws Exception {
        // The bundled IrpProtocols.xml ships well over a hundred protocols.
        assertTrue(newService().protocolCount() > 100);
    }

    @Test
    void rendersNecWithPlausiblePulseStructure() throws Exception {
        IrService service = newService();
        JSONObject r = service.render("NEC", necParams(), 1);

        assertEquals("NEC", r.getString("protocol"));

        // NEC renders at 38.4 kHz in the bundled IrpProtocols.xml ({38.4k,564,...}).
        // The prompt's example shows 38000; some protocol DBs use 38.0 kHz, so we
        // accept the common IR carrier band rather than pinning an exact value.
        int freq = r.getInt("frequencyHz");
        assertTrue(freq >= 37000 && freq <= 40000, "unexpected NEC carrier: " + freq);

        // Bundled NEC ({38.4k,564}...(16,-8,D:8,S:8,F:8,~F:8,1,^108m)) is the
        // "no-repeat" variant: the whole 68-slot frame lands in the INTRO pass
        // (lead 16,-8 = 2 slots + 4 bytes = 64 slots + stop bit + ^108m leadout),
        // and repeat/ending are empty. (NEC1 is the one with a repeat frame.)
        JSONArray intro = r.getJSONArray("introUs");
        assertTrue(intro.length() >= 66, "intro too short: " + intro.length());
        assertEquals(0, intro.length() % 2, "intro must be whole flash/gap pairs");

        // Alternation starts with a MARK: NEC lead mark ~9024us (16*564), lead
        // space ~4512us (8*564).
        assertTrue(intro.getInt(0) >= 8000 && intro.getInt(0) <= 10000, "lead mark: " + intro.getInt(0));
        assertTrue(intro.getInt(1) >= 4000 && intro.getInt(1) <= 5000, "lead space: " + intro.getInt(1));

        // All durations are unsigned microseconds.
        for (int i = 0; i < intro.length(); i++) {
            assertTrue(intro.getInt(i) > 0, "non-positive duration at index " + i);
        }

        // The no-repeat NEC has no repeat/ending frame.
        assertTrue(r.getJSONArray("repeatUs").isEmpty(), "no-repeat NEC should have empty repeatUs");
        assertTrue(r.getJSONArray("endingUs").isEmpty(), "no-repeat NEC should have empty endingUs");

        assertEquals(1, r.getInt("repeatCount"));
    }

    @Test
    void repeatCountIsEchoedBack() throws Exception {
        JSONObject r = newService().render("NEC", necParams(), 3);
        assertEquals(3, r.getInt("repeatCount"));
    }

    @Test
    void unknownProtocolRenderThrows() throws Exception {
        IrService service = newService();
        boolean threw = false;
        try {
            service.render("definitely-not-a-real-protocol", necParams(), 1);
        } catch (Exception e) {
            threw = true; // mapped to HTTP 400 by RenderHandler
        }
        assertTrue(threw, "rendering an unknown protocol should throw");
    }

    @Test
    void decodeIsAlwaysWellFormedAndRoundTripsNecWhenRecognised() throws Exception {
        IrService service = newService();
        JSONObject rendered = service.render("NEC", necParams(), 1);

        JSONArray intro = rendered.getJSONArray("introUs");
        double[] timings = new double[intro.length()];
        for (int i = 0; i < timings.length; i++) {
            timings[i] = intro.getInt(i);
        }

        JSONObject decoded = service.decode(rendered.getInt("frequencyHz"), timings);

        // Contract: response is always well-formed. protocol is a String or JSON
        // null; params is always an object.
        assertTrue(decoded.has("protocol"));
        assertTrue(decoded.has("params"));
        assertInstanceOf(JSONObject.class, decoded.get("params"));

        // If it recognised anything, it must be a NEC-family protocol carrying the
        // D/F we sent. (prefer-over normally collapses this to plain "NEC", but we
        // accept NEC1/NEC2/etc. to stay robust across database revisions.)
        if (!decoded.isNull("protocol")) {
            String name = decoded.getString("protocol");
            assertTrue(name.startsWith("NEC"), "round-trip decoded to a non-NEC protocol: " + name);
            JSONObject params = decoded.getJSONObject("params");
            if (params.has("D")) {
                assertEquals(1L, params.getLong("D"));
            }
            if (params.has("F")) {
                assertEquals(3L, params.getLong("F"));
            }
        }
    }

    @Test
    void decodeOfGarbageIsWellFormedNotAnError() throws Exception {
        // Best-effort contract: a non-decodable capture must NOT throw; it returns
        // a well-formed body (protocol present, params an object) with HTTP 200.
        IrService service = newService();
        double[] noise = {123, 456, 789, 1011, 100, 100};
        JSONObject decoded = service.decode(38000.0, noise);
        assertTrue(decoded.has("protocol"));
        assertInstanceOf(JSONObject.class, decoded.get("params"));
    }
}

package com.continualmi.emwaver.ir;

import org.harctoolbox.ircore.IrSignal;
import org.harctoolbox.ircore.ModulatedIrSequence;
import org.harctoolbox.irp.Decoder;
import org.harctoolbox.irp.IrpDatabase;
import org.harctoolbox.irp.Protocol;
import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Map;

/**
 * Core IR logic shared by the HTTP handlers. Holds the loaded {@link IrpDatabase}
 * and a {@link Decoder} built from it, and translates to/from the JSON wire shape.
 *
 * <p>All API used here is from IrpTransmogrifier 1.2.14, verified against the
 * published sources:
 * <ul>
 *   <li>{@code IrpDatabase.getProtocol(String)} -&gt; {@link Protocol}</li>
 *   <li>{@code Protocol.toIrSignal(Map<String,Long>)} -&gt; {@link IrSignal}</li>
 *   <li>{@code IrSignal.getIntroInts()/getRepeatInts()/getEndingInts()} -&gt; {@code int[]}
 *       (unsigned microseconds; even index = flash/mark, odd index = gap/space)</li>
 *   <li>{@code IrSignal.getFrequencyWithDefault()} -&gt; carrier in Hz</li>
 *   <li>{@code Decoder.decodeIrSignal(IrSignal)} -&gt; {@code SimpleDecodesSet}
 *       (Iterable&lt;Decode&gt;); {@code Decode.getName()} / {@code Decode.getMap()}</li>
 * </ul>
 */
final class IrService {

    /** Fallback carrier used when a decode request omits frequencyHz. */
    static final double DEFAULT_FREQUENCY_HZ = 38000.0;

    private final IrpDatabase database;
    private final Decoder decoder;

    IrService(IrpDatabase database) throws Exception {
        this.database = database;
        // Decoder(IrpDatabase) throws IrpParseException; it expands the database
        // for the recognition path. Declared as `throws Exception` to avoid
        // pinning the exact checked-exception types across library versions.
        this.decoder = new Decoder(database);
    }

    /** Number of protocols loaded, surfaced by /healthz. */
    int protocolCount() {
        return database.size();
    }

    /**
     * Render a protocol + parameters to microsecond timing sequences.
     *
     * <p>Throws (checked exceptions from getProtocol/toIrSignal) for an unknown
     * protocol name or invalid/out-of-domain parameters; the caller maps that to
     * an HTTP 400. Declared broadly (`throws Exception`) so we do not have to pin
     * the library's checked-exception set here.
     */
    JSONObject render(String protocolName, Map<String, Long> params, int repeatCount) throws Exception {
        Protocol protocol = database.getProtocol(protocolName);
        IrSignal signal = protocol.toIrSignal(params);

        Double frequency = signal.getFrequencyWithDefault();
        double frequencyHz = (frequency != null) ? frequency : DEFAULT_FREQUENCY_HZ;

        JSONObject out = new JSONObject();
        out.put("protocol", protocolName);
        out.put("frequencyHz", (int) Math.round(frequencyHz));
        // getIntroInts/getRepeatInts/getEndingInts return unsigned microseconds,
        // mark/space alternating with a MARK first. Any of them may be empty.
        out.put("introUs", toJsonArray(signal.getIntroInts()));
        out.put("repeatUs", toJsonArray(signal.getRepeatInts()));
        out.put("endingUs", toJsonArray(signal.getEndingInts()));
        out.put("repeatCount", repeatCount);
        return out;
    }

    /**
     * Best-effort decode of raw timings. Never throws: on any failure or if
     * nothing recognises, returns {@code {"protocol":null,"params":{}}} so the
     * handler can always answer HTTP 200 per the contract.
     */
    JSONObject decode(double frequencyHz, double[] timingsUs) {
        JSONObject out = new JSONObject();
        try {
            double[] durations = absoluteEvenLength(timingsUs);
            if (durations.length < 2) {
                return noDecode(out);
            }

            // IrpTransmogrifier disposes of signs and treats even indices as
            // flashes (marks) and odd indices as gaps (spaces); we pre-abs and
            // trim to an even length so a capture that used signed spaces still
            // yields the correct mark/space alternation (index 0 = mark).
            ModulatedIrSequence sequence = new ModulatedIrSequence(durations, frequencyHz);
            // Wrap the whole capture as the intro sequence (repeat/ending empty);
            // decodeIrSignal then recognises it against every known protocol.
            IrSignal signal = new IrSignal(sequence);

            Decoder.SimpleDecodesSet decodes = decoder.decodeIrSignal(signal);
            Decoder.Decode best = firstDecode(decodes);
            if (best == null) {
                return noDecode(out);
            }

            out.put("protocol", best.getName());
            JSONObject paramsJson = new JSONObject();
            Map<String, Long> map = best.getMap();
            if (map != null) {
                for (Map.Entry<String, Long> entry : map.entrySet()) {
                    paramsJson.put(entry.getKey(), (long) entry.getValue());
                }
            }
            out.put("params", paramsJson);
            return out;
        } catch (Exception e) {
            // Best-effort: any error (odd sequence, no match, internal) -> no decode.
            return noDecode(out);
        }
    }

    /**
     * The best decode from the set. SimpleDecodesSet is Iterable&lt;Decode&gt; and,
     * for the default (non-strict) parameters, decodes are already reduced by the
     * protocols' {@code prefer-over} rules and sorted, so the first element is the
     * preferred pick. {@code getPreferred()} exists on the collection too, but
     * iteration order is sufficient and keeps this fully typed to Decode.
     */
    private static Decoder.Decode firstDecode(Decoder.SimpleDecodesSet decodes) {
        if (decodes == null || decodes.isEmpty()) {
            return null;
        }
        for (Decoder.Decode decode : decodes) {
            return decode;
        }
        return null;
    }

    private static JSONObject noDecode(JSONObject out) {
        out.put("protocol", JSONObject.NULL);
        out.put("params", new JSONObject());
        return out;
    }

    private static JSONArray toJsonArray(int[] values) {
        JSONArray array = new JSONArray();
        if (values != null) {
            for (int value : values) {
                array.put(value);
            }
        }
        return array;
    }

    private static double[] absoluteEvenLength(double[] timings) {
        if (timings == null) {
            return new double[0];
        }
        int n = timings.length;
        if ((n & 1) == 1) {
            n--; // drop a dangling sample so the sequence is whole flash/gap pairs
        }
        double[] out = new double[Math.max(n, 0)];
        for (int i = 0; i < n; i++) {
            out[i] = Math.abs(timings[i]);
        }
        return out;
    }
}

package com.continualmi.emwaver.ir;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;

/**
 * {@code POST /decode}
 *
 * <p>Request:  {@code {"frequencyHz":38000,"timingsUs":[...]}} &mdash; timings may be
 * signed (negative = space) or unsigned mark/space alternating; {@code frequencyHz}
 * is optional and defaults to {@value IrService#DEFAULT_FREQUENCY_HZ}.
 *
 * <p>Response: {@code {"protocol":"NEC","params":{"D":1,"S":2,"F":3}}} on a hit, or
 * {@code {"protocol":null,"params":{}}} when nothing decodes. Best-effort: always
 * HTTP 200 unless the request JSON itself is malformed.
 */
final class DecodeHandler implements HttpHandler {

    private final IrService service;

    DecodeHandler(IrService service) {
        this.service = service;
    }

    @Override
    public void handle(HttpExchange exchange) throws IOException {
        try {
            if (!Http.requirePost(exchange)) {
                return;
            }

            JSONObject request = new JSONObject(Http.readBody(exchange));

            double frequencyHz = (request.has("frequencyHz") && !request.isNull("frequencyHz"))
                    ? request.getDouble("frequencyHz")
                    : IrService.DEFAULT_FREQUENCY_HZ;

            JSONArray timingsJson = request.getJSONArray("timingsUs");
            double[] timings = new double[timingsJson.length()];
            for (int i = 0; i < timings.length; i++) {
                timings[i] = timingsJson.getDouble(i);
            }

            JSONObject result = service.decode(frequencyHz, timings);
            Http.writeJson(exchange, 200, result); // always 200 (best-effort)
        } catch (JSONException e) {
            Http.error(exchange, 400, "invalid decode request: " + e.getMessage());
        } catch (IOException e) {
            throw e; // response-write failure: let the server surface it, don't retry
        } catch (Exception e) {
            Http.error(exchange, 400, "decode request failed: " + e.getMessage());
        }
    }
}

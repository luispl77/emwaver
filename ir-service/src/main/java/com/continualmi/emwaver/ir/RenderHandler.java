package com.continualmi.emwaver.ir;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.util.HashMap;
import java.util.Map;

/**
 * {@code POST /render}
 *
 * <p>Request:  {@code {"protocol":"NEC","params":{"D":1,"S":2,"F":3},"repeatCount":1}}
 * ({@code repeatCount} optional, defaults to 1).
 *
 * <p>Response: {@code {"protocol":"NEC","frequencyHz":38000,"introUs":[...],
 * "repeatUs":[...],"endingUs":[...],"repeatCount":1}} &mdash; all durations are
 * unsigned microseconds, mark first.
 */
final class RenderHandler implements HttpHandler {

    private final IrService service;

    RenderHandler(IrService service) {
        this.service = service;
    }

    @Override
    public void handle(HttpExchange exchange) throws IOException {
        try {
            if (!Http.requirePost(exchange)) {
                return;
            }

            JSONObject request = new JSONObject(Http.readBody(exchange));
            String protocol = request.getString("protocol");

            Map<String, Long> params = new HashMap<>();
            if (request.has("params") && !request.isNull("params")) {
                JSONObject paramsJson = request.getJSONObject("params");
                for (String key : paramsJson.keySet()) {
                    params.put(key, paramsJson.getLong(key));
                }
            }

            int repeatCount = request.optInt("repeatCount", 1);
            if (repeatCount < 0) {
                repeatCount = 0;
            }

            JSONObject result = service.render(protocol, params, repeatCount);
            Http.writeJson(exchange, 200, result);
        } catch (JSONException e) {
            // Malformed request body / missing "protocol" / non-integer param.
            Http.error(exchange, 400, "invalid render request: " + e.getMessage());
        } catch (IOException e) {
            throw e; // response-write failure: let the server surface it, don't retry
        } catch (Exception e) {
            // Unknown protocol or invalid/out-of-domain parameters -> client error.
            Http.error(exchange, 400, "render failed: " + e.getMessage());
        }
    }
}

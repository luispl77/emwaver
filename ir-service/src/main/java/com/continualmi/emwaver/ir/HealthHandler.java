package com.continualmi.emwaver.ir;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import org.json.JSONObject;

import java.io.IOException;

/**
 * {@code GET /healthz} -&gt; {@code {"ok":true,"protocols":<count>}} with HTTP 200.
 */
final class HealthHandler implements HttpHandler {

    private final IrService service;

    HealthHandler(IrService service) {
        this.service = service;
    }

    @Override
    public void handle(HttpExchange exchange) throws IOException {
        JSONObject body = new JSONObject()
                .put("ok", true)
                .put("protocols", service.protocolCount());
        Http.writeJson(exchange, 200, body);
    }
}

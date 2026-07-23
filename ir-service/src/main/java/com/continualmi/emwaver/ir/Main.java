package com.continualmi.emwaver.ir;

import com.sun.net.httpserver.HttpServer;
import org.harctoolbox.irp.IrpDatabase;

import java.net.InetSocketAddress;
import java.util.concurrent.Executors;

/**
 * EMWaver IR service: a small persistent HTTP sidecar wrapping IrpTransmogrifier.
 *
 * <p>It loads the bundled IR protocol database once at startup and exposes three
 * INTERNAL-only endpoints (never expose this on a public interface):
 * <ul>
 *   <li>{@code POST /render}  &mdash; protocol + params -&gt; microsecond timings</li>
 *   <li>{@code POST /decode}  &mdash; frequency + timings -&gt; protocol + params (best-effort)</li>
 *   <li>{@code GET  /healthz} &mdash; liveness + loaded-protocol count</li>
 * </ul>
 *
 * <p>Uses the JDK built-in {@link com.sun.net.httpserver.HttpServer} so the runtime
 * image stays tiny (no Spring / servlet container). Binds 0.0.0.0:$PORT (default 8080).
 */
public final class Main {

    private Main() {
    }

    public static void main(String[] args) throws Exception {
        int port = resolvePort();

        // Load the protocol database once. newDefaultIrpDatabase() reads the
        // bundled classpath resource /IrpProtocols.xml (IrpDatabase.DEFAULT_CONFIG_FILE)
        // shipped inside the IrpTransmogrifier jar, and expands it. This is the
        // expensive step; keeping the process persistent amortises it across requests.
        IrpDatabase database = IrpDatabase.newDefaultIrpDatabase();

        // IrService builds the Decoder (which expands the database again for the
        // decode side) once; both render and decode reuse these singletons.
        IrService service = new IrService(database);

        HttpServer server = HttpServer.create(new InetSocketAddress("0.0.0.0", port), 0);
        server.createContext("/render", new RenderHandler(service));
        server.createContext("/decode", new DecodeHandler(service));
        server.createContext("/healthz", new HealthHandler(service));

        // A small bounded thread pool: render/decode are CPU-bound and fast.
        int threads = Math.max(4, Runtime.getRuntime().availableProcessors() * 2);
        server.setExecutor(Executors.newFixedThreadPool(threads));
        server.start();

        System.out.println("[emwaver-ir] listening on 0.0.0.0:" + port
                + " (" + service.protocolCount() + " protocols loaded, "
                + threads + " worker threads)");
    }

    private static int resolvePort() {
        String value = System.getenv("PORT");
        if (value == null || value.isBlank()) {
            return 8080;
        }
        try {
            return Integer.parseInt(value.trim());
        } catch (NumberFormatException e) {
            System.err.println("[emwaver-ir] invalid PORT='" + value + "', falling back to 8080");
            return 8080;
        }
    }
}

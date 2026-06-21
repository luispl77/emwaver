/*
 * In-app AI agent proxy (Slice 7), mounted on the relay's HTTP server alongside
 * the auth/account/device/script routes so the /air page shares one origin.
 *
 *   POST /api/agent  { messages, context? } -> text/event-stream (SSE)
 *
 * The browser NEVER sees the provider key, the system prompt, or any model
 * routing. This endpoint:
 *   1. auth-gates via the emwaver_session cookie (401 when signed out),
 *   2. enforces the Plus/Max entitlement (402 + upsell, never a hard error),
 *   3. streams the latest Claude model's response back as SSE, and
 *   4. debits usage credits per request from the shared Continual wallet once
 *      the model reports its token usage.
 *
 * Tool calls (send a relay command, write+run a .emw script, run the buffer) are
 * described to the model as tools; the browser executes them and keeps every
 * transmit/destructive action behind an explicit user confirmation. The proxy
 * stays a single request/response turn — no autonomous multi-step loop here.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { request as httpsRequest } from "node:https";
import { getSessionUserFromCookieHeader } from "../auth/session.ts";
import { getEmwaverEntitlement, getCoreRuntime, EMWAVER_PRODUCT_KEY } from "../db/core.ts";
import { debitUsageCredits } from "continual-core";
import { getAnthropicApiKey, getAgentSystemPrompt } from "../server-env.ts";

// The latest, most capable Claude model. Sourced from the project's claude-api
// reference (Current Models table: claude-opus-4-8 is the recommended default).
const AGENT_MODEL = "claude-opus-4-8";
const ANTHROPIC_VERSION = "2023-06-01";
const MAX_TOKENS = 8000;
const MAX_REQUEST_BYTES = 256 * 1024;

// A minimal, generic system prompt. The proprietary prompt pack (if any) is
// loaded from EMWAVER_AGENT_SYSTEM_PROMPT at runtime and is NOT committed.
const DEFAULT_SYSTEM_PROMPT =
  "You are the EMWaver Air assistant, embedded in the emwaver.ai control surface. " +
  "EMWaver Air is an ESP32-S3 hardware exploration device with a CC1101 433 MHz radio, " +
  "IR RX/TX, and a text command protocol, driven from the browser over a relay. " +
  "Users run .emw scripts (JavaScript + JSX) that render a UI panel and plot signals live. " +
  "Help the user understand device state from the console/script context you are given, " +
  "and propose or run .emw scripts and relay commands using the provided tools. " +
  "Transmit and other destructive actions require explicit user confirmation — the UI " +
  "enforces this, so always explain what an action will do before requesting it. " +
  "Be concise and grounded in the actual context provided.";

// Tools the browser executes. Definitions live here (generic, not proprietary).
const AGENT_TOOLS = [
  {
    name: "send_relay_command",
    description:
      "Send a text-protocol command to the connected EMWaver Air over the relay " +
      "(e.g. \"gpio high 4\", \"fwver\"). Transmit/destructive commands require the " +
      "user to confirm in the UI before they run.",
    input_schema: {
      type: "object",
      properties: {
        command: { type: "string", description: "The text command to send." },
      },
      required: ["command"],
    },
  },
  {
    name: "write_script",
    description:
      "Replace the currently edited .emw script body in the editor with new source. " +
      "Does not run it; use run_script to execute. The user sees the new code.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Optional name/label for the script." },
        body: { type: "string", description: "The full .emw source (JavaScript + JSX)." },
      },
      required: ["body"],
    },
  },
  {
    name: "run_script",
    description:
      "Run an .emw script in the live engine worker. If body is provided it replaces " +
      "the current buffer first, then runs. The user must confirm before it runs.",
    input_schema: {
      type: "object",
      properties: {
        body: { type: "string", description: "Optional .emw source to run; omit to run the current buffer." },
      },
      required: [],
    },
  },
] as const;

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage, maxBytes = MAX_REQUEST_BYTES): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

// A chat message as the client sends it: role + content. content is either a
// plain string (user/assistant text) or an array of Anthropic content blocks
// (so prior tool_use/tool_result turns can be replayed verbatim).
type ClientMessage = { role: "user" | "assistant"; content: unknown };

function sanitizeMessages(raw: unknown): ClientMessage[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: ClientMessage[] = [];
  for (const m of raw) {
    if (!m || typeof m !== "object") return null;
    const role = (m as { role?: unknown }).role;
    const content = (m as { content?: unknown }).content;
    if (role !== "user" && role !== "assistant") return null;
    if (typeof content !== "string" && !Array.isArray(content)) return null;
    out.push({ role, content });
  }
  return out;
}

/**
 * Build the system prompt: the generic in-code base, the optional env override,
 * and a context block the client supplies (recent console lines, the current
 * script, connected device + firmware info). Context is untrusted UI state — it
 * only ever lands in the system prompt as plain text, never as instructions.
 */
function buildSystem(context: unknown): string {
  const base = getAgentSystemPrompt() || DEFAULT_SYSTEM_PROMPT;
  if (!context || typeof context !== "object") return base;
  const c = context as Record<string, unknown>;
  const parts: string[] = [base, "\n\n--- Live device context (read-only) ---"];
  if (typeof c.deviceId === "string" && c.deviceId) parts.push(`Device id: ${c.deviceId}`);
  if (typeof c.firmwareVersion === "string" && c.firmwareVersion) parts.push(`Firmware version: ${c.firmwareVersion}`);
  if (typeof c.linkState === "string" && c.linkState) parts.push(`Link state: ${c.linkState}`);
  if (typeof c.scriptName === "string" && c.scriptName) parts.push(`Open script: ${c.scriptName}`);
  if (typeof c.scriptBody === "string" && c.scriptBody) {
    parts.push(`Current .emw script body:\n\`\`\`\n${c.scriptBody.slice(0, 16000)}\n\`\`\``);
  }
  if (typeof c.console === "string" && c.console) {
    parts.push(`Recent relay/serial console lines:\n\`\`\`\n${c.console.slice(0, 16000)}\n\`\`\``);
  }
  return parts.join("\n");
}

async function handleAgent(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const user = getSessionUserFromCookieHeader(req.headers.cookie);
  if (!user) {
    sendJson(res, 401, { error: "not signed in" });
    return;
  }

  // Plan gate: the in-app AI agent is the Plus/Max feature. A non-entitled user
  // gets a soft 402 + upsell, never an error — the rest of /air keeps working.
  let entitled = false;
  try {
    entitled = (await getEmwaverEntitlement(user.uid)).pro;
  } catch (error) {
    console.error("[emwaver agent] entitlement lookup failed", error);
    sendJson(res, 503, { error: "entitlement check unavailable" });
    return;
  }
  if (!entitled) {
    sendJson(res, 402, { error: "the in-app AI agent requires Plus or Max", upsell: true });
    return;
  }

  const apiKey = getAnthropicApiKey();
  if (!apiKey) {
    // Configured-off: degrade gracefully with a clear message, not a crash.
    sendJson(res, 503, { error: "the AI agent is not configured on this server" });
    return;
  }

  let parsed: { messages?: unknown; context?: unknown };
  try {
    parsed = (await readJsonBody(req)) as { messages?: unknown; context?: unknown };
  } catch (error) {
    sendJson(res, 400, { error: error instanceof Error ? error.message : "bad request" });
    return;
  }

  const messages = sanitizeMessages(parsed.messages);
  if (!messages) {
    sendJson(res, 400, { error: "messages must be a non-empty array of {role, content}" });
    return;
  }

  const payload = JSON.stringify({
    model: AGENT_MODEL,
    max_tokens: MAX_TOKENS,
    stream: true,
    thinking: { type: "adaptive" },
    system: buildSystem(parsed.context),
    tools: AGENT_TOOLS,
    messages,
  });

  // Open the SSE response to the browser. We forward Anthropic's own SSE events
  // through verbatim, plus a synthetic `proxy_error` event on failure.
  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-store",
    connection: "keep-alive",
  });

  const upstream = httpsRequest(
    {
      hostname: "api.anthropic.com",
      path: "/v1/messages",
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
        "content-length": Buffer.byteLength(payload),
      },
    },
    (upRes) => {
      if ((upRes.statusCode ?? 0) >= 400) {
        const errChunks: Buffer[] = [];
        upRes.on("data", (c: Buffer) => errChunks.push(c));
        upRes.on("end", () => {
          const detail = Buffer.concat(errChunks).toString("utf8").slice(0, 500);
          console.error(`[emwaver agent] upstream ${upRes.statusCode}: ${detail}`);
          res.write(`event: proxy_error\ndata: ${JSON.stringify({ error: "the AI agent request failed upstream" })}\n\n`);
          res.end();
        });
        return;
      }

      // Sniff the final usage off the stream so we can debit credits once the
      // turn completes. message_start carries input usage; message_delta carries
      // output usage. We accumulate both, then debit on stream end.
      let buffered = "";
      let inputTokens = 0;
      let outputTokens = 0;

      upRes.on("data", (chunk: Buffer) => {
        const text = chunk.toString("utf8");
        res.write(text); // forward verbatim to the browser
        buffered += text;
        let nl: number;
        while ((nl = buffered.indexOf("\n")) !== -1) {
          const line = buffered.slice(0, nl);
          buffered = buffered.slice(nl + 1);
          if (!line.startsWith("data:")) continue;
          const json = line.slice(5).trim();
          if (!json || json === "[DONE]") continue;
          try {
            const ev = JSON.parse(json) as {
              type?: string;
              message?: { usage?: { input_tokens?: number; output_tokens?: number } };
              usage?: { output_tokens?: number };
            };
            if (ev.type === "message_start" && ev.message?.usage) {
              inputTokens = ev.message.usage.input_tokens ?? 0;
              outputTokens = ev.message.usage.output_tokens ?? 0;
            } else if (ev.type === "message_delta" && ev.usage) {
              outputTokens = ev.usage.output_tokens ?? outputTokens;
            }
          } catch {
            /* partial / non-JSON keep-alive line — ignore */
          }
        }
      });

      upRes.on("end", () => {
        res.end();
        // Debit credits for the turn, out of band. Failures here must not break
        // the (already-delivered) response — log and move on.
        if (inputTokens > 0 || outputTokens > 0) {
          void debitUsageCredits(getCoreRuntime(), {
            userId: user.uid,
            productKey: EMWAVER_PRODUCT_KEY,
            surfaceKey: "air-agent",
            workloadKey: "chat",
            model: AGENT_MODEL,
            provider: "anthropic",
            inputTokens,
            outputTokens,
            totalTokens: inputTokens + outputTokens,
          }).catch((error) => {
            console.error("[emwaver agent] credit debit failed", error);
          });
        }
      });

      upRes.on("error", (error) => {
        console.error("[emwaver agent] upstream stream error", error);
        res.write(`event: proxy_error\ndata: ${JSON.stringify({ error: "the AI agent stream was interrupted" })}\n\n`);
        res.end();
      });
    },
  );

  upstream.on("error", (error) => {
    console.error("[emwaver agent] upstream connect error", error);
    if (!res.headersSent) {
      sendJson(res, 502, { error: "could not reach the AI provider" });
      return;
    }
    res.write(`event: proxy_error\ndata: ${JSON.stringify({ error: "could not reach the AI provider" })}\n\n`);
    res.end();
  });

  // If the browser disconnects, abort the upstream request so we stop billing.
  req.on("close", () => upstream.destroy());

  upstream.write(payload);
  upstream.end();
}

/**
 * Dispatch /api/agent. Returns true if the request was handled, false to fall
 * through to the next handler / static serving.
 */
export function handleAgentHttp(req: IncomingMessage, res: ServerResponse): boolean {
  const method = (req.method ?? "GET").toUpperCase();
  const path = (req.url ?? "").split("?")[0].replace(/\/$/, "") || "/";

  if (path === "/api/agent") {
    if (method === "POST") {
      void handleAgent(req, res);
      return true;
    }
    sendJson(res, 405, { error: "method not allowed" });
    return true;
  }

  return false;
}

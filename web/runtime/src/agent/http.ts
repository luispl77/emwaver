/*
 * In-app AI agent (Slice 7), mounted on the relay's HTTP server alongside the
 * auth/account/device/script routes so the /air page shares one origin.
 *
 *   POST /api/agent              { messages, context? } -> text/event-stream (SSE)
 *   POST /api/agent/tool-result  { sessionId, toolCallId, text, isError }
 *
 * This runs a REAL agent loop using the Pi SDK (`@earendil-works/pi-ai`): the
 * model streams a turn, we run any tool calls, feed the results back, and loop
 * until it stops. Pi owns the provider protocol, streaming, tool-call parsing,
 * and per-turn token usage; we only orchestrate the loop and the tool round-trip.
 *
 * Inference runs through the MGPT backend (the OpenAI-compatible generation
 * backend the `mdl` gateway forwards to). EMWaver is first-party: it reaches
 * MGPT with a single shared service secret (never a per-user API key) and bills
 * each turn to the signed-in user's own Continual wallet via `debitUsageCredits`.
 * The browser never sees the secret, the system prompt, or any model routing.
 *
 * The agent's tools are EMWaver-domain actions that live in the browser (read the
 * console, send a relay command, write/run an .emw script). Because the loop runs
 * server-side but those tools need the browser + live device + confirmation UI,
 * each tool call is delegated to the browser over the SSE stream and its result
 * is posted back to /api/agent/tool-result, keyed by sessionId + toolCallId.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import { Type } from "typebox";
import { stream } from "@earendil-works/pi-ai";
import type { AssistantMessage, Message, Model, Provider, Tool, ToolCall, Usage } from "@earendil-works/pi-ai";
import { getSessionUserFromCookieHeader } from "../auth/session.ts";
import { getEmwaverEntitlement, getCoreRuntime, EMWAVER_PRODUCT_KEY } from "../db/core.ts";
import { debitUsageCredits } from "continual-core";
import { getMgptBackendConfig, getAgentSystemPrompt } from "../server-env.ts";

// Default text model. deepseek-v4-pro is one of the MGPT-cataloged models.
const AGENT_MODEL = "deepseek-v4-pro";
const MAX_TOKENS = 8000;
const MAX_TURNS = 8; // hard cap on loop iterations so a tool-happy turn can't run away
const MAX_REQUEST_BYTES = 256 * 1024;
const TOOL_RESULT_TIMEOUT_MS = 5 * 60 * 1000; // user confirmation can be slow

// A minimal, generic system prompt. The proprietary prompt pack (if any) is
// loaded from EMWAVER_AGENT_SYSTEM_PROMPT at runtime and is NOT committed.
const DEFAULT_SYSTEM_PROMPT =
  "You are the EMWaver Air assistant, embedded in the emwaver.ai control surface. " +
  "EMWaver Air is an ESP32-S3 hardware exploration device with a CC1101 433 MHz radio, " +
  "IR RX/TX, and a text command protocol, driven from the browser over a relay. " +
  "Users run .emw scripts (JavaScript + JSX) that render a UI panel and plot signals live. " +
  "You have tools to read the live console, send relay commands, and write/run .emw scripts. " +
  "Use read_console to ground yourself in real device output before acting. " +
  "Transmit and other destructive actions require explicit user confirmation in the UI, so " +
  "always explain what an action will do. Be concise and grounded in the actual context.";

// Tool SCHEMAS for the model (pi-ai does not execute tools — the browser does).
const AGENT_TOOLS: Tool[] = [
  {
    name: "read_console",
    description:
      "Read the most recent relay/serial console lines from the user's browser to inspect " +
      "live device output. Use this to ground yourself before answering or acting.",
    parameters: Type.Object({
      lines: Type.Optional(Type.Number({ description: "How many recent lines to return (default 50)." })),
    }),
  },
  {
    name: "send_relay_command",
    description:
      "Send a text-protocol command to the connected EMWaver Air over the relay " +
      '(e.g. "gpio high 4", "fwver"). Transmit/destructive commands require the user to ' +
      "confirm in the UI before they run. Returns any immediate device response.",
    parameters: Type.Object({
      command: Type.String({ description: "The text command to send." }),
    }),
  },
  {
    name: "write_script",
    description:
      "Replace the currently edited .emw script body in the editor with new source. " +
      "Does not run it; use run_script to execute. The user sees the new code.",
    parameters: Type.Object({
      name: Type.Optional(Type.String({ description: "Optional name/label for the script." })),
      body: Type.String({ description: "The full .emw source (JavaScript + JSX)." }),
    }),
  },
  {
    name: "run_script",
    description:
      "Run an .emw script in the live engine worker. If body is provided it replaces the " +
      "current buffer first, then runs. The user must confirm before it runs.",
    parameters: Type.Object({
      body: Type.Optional(Type.String({ description: "Optional .emw source to run; omit to run the current buffer." })),
    }),
  },
];

// One in-flight agent turn. Tool calls park here until the browser posts results.
type PendingTool = { resolve: (r: { text: string; isError: boolean }) => void };
type AgentSession = { tools: Map<string, PendingTool>; userUid: string };
const sessions = new Map<string, AgentSession>();

const ZERO_USAGE: Usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function sse(res: ServerResponse, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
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

/** Build the MGPT model descriptor for pi-ai. The OpenAI-compatible client posts
 *  to `${baseUrl}/chat/completions`, so baseUrl points at the MGPT chat root. */
function mgptModel(backendBaseUrl: string): Model<"openai-completions"> {
  return {
    id: AGENT_MODEL,
    name: "DeepSeek V4 Pro (MGPT)",
    api: "openai-completions",
    provider: "mgpt" as Provider,
    baseUrl: `${backendBaseUrl}/api/mgpt`,
    reasoning: true,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128000,
    maxTokens: MAX_TOKENS,
    // Custom endpoint can't be auto-detected from the URL; set deepseek thinking
    // format and the standard max_tokens field explicitly.
    compat: { thinkingFormat: "deepseek", maxTokensField: "max_tokens" },
  };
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

/** Convert the client's plain text thread into pi-ai messages. Prior assistant
 *  turns are replayed as minimal text-only AssistantMessages. */
function toPiMessages(raw: unknown): Message[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: Message[] = [];
  for (const m of raw) {
    if (!m || typeof m !== "object") return null;
    const role = (m as { role?: unknown }).role;
    const content = (m as { content?: unknown }).content;
    const text = typeof content === "string" ? content : "";
    if (role === "user") {
      out.push({ role: "user", content: text, timestamp: Date.now() });
    } else if (role === "assistant") {
      out.push({
        role: "assistant",
        content: [{ type: "text", text }],
        api: "openai-completions",
        provider: "mgpt" as Provider,
        model: AGENT_MODEL,
        usage: ZERO_USAGE,
        stopReason: "stop",
        timestamp: Date.now(),
      });
    } else {
      return null;
    }
  }
  return out;
}

/** Park a tool call until the browser posts its result (or we time out / abort). */
function waitForTool(session: AgentSession, toolCallId: string, signal: AbortSignal): Promise<{ text: string; isError: boolean }> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (r: { text: string; isError: boolean }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      session.tools.delete(toolCallId);
      resolve(r);
    };
    const timer = setTimeout(() => done({ text: "(tool timed out waiting for the browser)", isError: true }), TOOL_RESULT_TIMEOUT_MS);
    signal.addEventListener("abort", () => done({ text: "(client disconnected)", isError: true }), { once: true });
    session.tools.set(toolCallId, { resolve: done });
  });
}

function billTurn(userUid: string, usage: Usage): void {
  if (!(usage.input > 0 || usage.output > 0 || usage.totalTokens > 0)) return;
  void debitUsageCredits(getCoreRuntime(), {
    userId: userUid,
    productKey: EMWAVER_PRODUCT_KEY,
    surfaceKey: "air-agent",
    workloadKey: "chat",
    model: AGENT_MODEL,
    provider: "mgpt",
    inputTokens: usage.input,
    outputTokens: usage.output,
    totalTokens: usage.totalTokens || usage.input + usage.output,
  }).catch((error) => {
    console.error("[emwaver agent] credit debit failed", error);
  });
}

async function handleAgentStart(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const user = getSessionUserFromCookieHeader(req.headers.cookie);
  if (!user) {
    sendJson(res, 401, { error: "not signed in" });
    return;
  }

  // Plan gate: the in-app AI agent is the Plus/Max feature. Non-entitled users
  // get a soft 402 + upsell, never an error — the rest of /air keeps working.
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

  const mgpt = getMgptBackendConfig();
  if (!mgpt.baseUrl || !mgpt.secret) {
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

  const messages = toPiMessages(parsed.messages);
  if (!messages) {
    sendJson(res, 400, { error: "messages must be a non-empty array of {role, content}" });
    return;
  }

  const sessionId = randomUUID();
  const session: AgentSession = { tools: new Map(), userUid: user.uid };
  sessions.set(sessionId, session);

  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-store",
    connection: "keep-alive",
  });
  sse(res, "session", { id: sessionId });

  const abort = new AbortController();
  req.on("close", () => {
    abort.abort();
    for (const pending of session.tools.values()) pending.resolve({ text: "(client disconnected)", isError: true });
    sessions.delete(sessionId);
  });

  const model = mgptModel(mgpt.baseUrl);
  const systemPrompt = buildSystem(parsed.context);

  try {
    for (let turn = 0; turn < MAX_TURNS; turn += 1) {
      const events = stream(model, { systemPrompt, messages, tools: AGENT_TOOLS }, {
        apiKey: mgpt.secret,
        maxTokens: MAX_TOKENS,
        signal: abort.signal,
      });
      for await (const ev of events) {
        if (ev.type === "text_delta") sse(res, "text", { delta: ev.delta });
      }
      const assistant: AssistantMessage = await events.result();
      billTurn(user.uid, assistant.usage);
      messages.push(assistant);

      if (assistant.stopReason !== "toolUse") break;
      const calls = assistant.content.filter((c): c is ToolCall => c.type === "toolCall");
      if (calls.length === 0) break;

      for (const call of calls) {
        if (abort.signal.aborted) break;
        sse(res, "tool_request", { id: call.id, name: call.name, input: call.arguments });
        const result = await waitForTool(session, call.id, abort.signal);
        sse(res, "tool_result", { id: call.id, isError: result.isError });
        messages.push({
          role: "toolResult",
          toolCallId: call.id,
          toolName: call.name,
          content: [{ type: "text", text: result.text || "(no output)" }],
          isError: result.isError,
          timestamp: Date.now(),
        });
      }
    }
    if (!abort.signal.aborted) sse(res, "done", {});
  } catch (error) {
    if (!abort.signal.aborted) {
      console.error("[emwaver agent] loop error", error);
      sse(res, "error", { error: "the AI agent request failed" });
    }
  } finally {
    sessions.delete(sessionId);
    res.end();
  }
}

async function handleToolResult(req: IncomingMessage, res: ServerResponse): Promise<void> {
  // Auth-gate the result channel too, so only a signed-in user can feed results.
  const user = getSessionUserFromCookieHeader(req.headers.cookie);
  if (!user) {
    sendJson(res, 401, { error: "not signed in" });
    return;
  }
  let body: { sessionId?: unknown; toolCallId?: unknown; text?: unknown; isError?: unknown };
  try {
    body = (await readJsonBody(req)) as typeof body;
  } catch (error) {
    sendJson(res, 400, { error: error instanceof Error ? error.message : "bad request" });
    return;
  }
  const sessionId = typeof body.sessionId === "string" ? body.sessionId : "";
  const toolCallId = typeof body.toolCallId === "string" ? body.toolCallId : "";
  const session = sessionId ? sessions.get(sessionId) : undefined;
  if (!session || session.userUid !== user.uid) {
    sendJson(res, 404, { error: "no such agent session" });
    return;
  }
  const pending = session.tools.get(toolCallId);
  if (pending) {
    pending.resolve({ text: typeof body.text === "string" ? body.text : "", isError: Boolean(body.isError) });
  }
  sendJson(res, 200, { ok: true });
}

/**
 * Dispatch /api/agent and /api/agent/tool-result. Returns true if handled.
 */
export function handleAgentHttp(req: IncomingMessage, res: ServerResponse): boolean {
  const method = (req.method ?? "GET").toUpperCase();
  const path = (req.url ?? "").split("?")[0].replace(/\/$/, "") || "/";

  if (path === "/api/agent") {
    if (method === "POST") {
      void handleAgentStart(req, res);
      return true;
    }
    sendJson(res, 405, { error: "method not allowed" });
    return true;
  }
  if (path === "/api/agent/tool-result") {
    if (method === "POST") {
      void handleToolResult(req, res);
      return true;
    }
    sendJson(res, 405, { error: "method not allowed" });
    return true;
  }

  return false;
}

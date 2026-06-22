/*
 * EMWaver Carrier store HTTP endpoints, mounted on the relay's HTTP server like
 * the auth/scripts/signals routes so the static storefront and these routes
 * share one origin (no CORS, the session cookie just works):
 *
 *   GET  /api/store/config    -> { available, productKind, currency? }  (no secrets)
 *   POST /api/store/checkout  { quantity?, returnPath? } -> { url }      (302 target)
 *   POST /api/store/webhook   (Stripe-signed, RAW body) -> { received }
 *
 * The storefront is a static export, so the Buy button is a client component that
 * POSTs to /checkout and redirects to the returned Stripe URL — there are no Next
 * API routes to host this. Auth is optional: a signed-in user's id is recorded on
 * the order (client_reference_id), but guest checkout is allowed.
 *
 * The webhook is the only writer that marks an order paid; everything is keyed by
 * the Checkout Session id and de-duplicated through emwaver.stripe_webhook_events
 * so Stripe's at-least-once delivery is safe.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import type Stripe from "stripe";
import { getSessionUserFromCookieHeader } from "../auth/session.ts";
import { isStripeConfigured } from "../server-env.ts";
import { createCarrierCheckoutSession, constructWebhookEvent, getCarrierPriceInfo } from "./stripe.ts";
import { createPendingOrder, markOrderPaid, recordWebhookEventOnce } from "../db/orders.ts";

const PRODUCT_KIND = "carrier";
const MAX_QUANTITY = 10;

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage, maxBytes = 16 * 1024): Promise<unknown> {
  const raw = await readRawBody(req, maxBytes);
  const text = raw.toString("utf8").trim();
  if (!text) return {};
  return JSON.parse(text);
}

/** Collect the exact request bytes. The webhook needs these unparsed so Stripe's
 *  signature still verifies — never feed it the output of JSON.parse. */
async function readRawBody(req: IncomingMessage, maxBytes = 1024 * 1024): Promise<Buffer> {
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
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** Reconstruct the public origin so Stripe's success/cancel URLs are absolute and
 *  point back at the same host the browser used (behind the Container App proxy). */
function getRequestOrigin(req: IncomingMessage): string {
  const proto = String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim() || "https";
  const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "").split(",")[0].trim();
  return host ? `${proto}://${host}` : "https://emwaver.ai";
}

/** Only allow same-origin relative return paths (no open redirect). */
function safeReturnPath(value: unknown): string {
  if (typeof value === "string" && value.startsWith("/") && !value.startsWith("//")) return value;
  return "/device/EMWAVER_DIY_V1";
}

function clampQuantity(value: unknown): number {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(MAX_QUANTITY, n);
}

async function handleConfig(res: ServerResponse): Promise<void> {
  const available = isStripeConfigured();
  // Surface the live Stripe amount so the storefront shows the real price instead
  // of a hard-coded figure that can drift. Best-effort: a Stripe hiccup just omits
  // the price (the Buy button still works), it never fails the probe.
  let price: { unitAmount: number; currency: string } | null = null;
  if (available) {
    try {
      price = await getCarrierPriceInfo();
    } catch (error) {
      console.error("[emwaver store] price lookup failed", error);
    }
  }
  sendJson(res, 200, { available, productKind: PRODUCT_KIND, price });
}

async function handleCheckout(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!isStripeConfigured()) {
    sendJson(res, 503, { error: "checkout is not available yet" });
    return;
  }
  let body: { quantity?: unknown; returnPath?: unknown };
  try {
    body = (await readJsonBody(req)) as { quantity?: unknown; returnPath?: unknown };
  } catch (error) {
    sendJson(res, 400, { error: error instanceof Error ? error.message : "bad request" });
    return;
  }

  const user = getSessionUserFromCookieHeader(req.headers.cookie);
  const quantity = clampQuantity(body.quantity ?? 1);
  const returnUrl = new URL(safeReturnPath(body.returnPath), getRequestOrigin(req)).toString();

  try {
    const session = await createCarrierCheckoutSession({
      userId: user?.uid ?? null,
      email: user?.email ?? null,
      quantity,
      successBaseUrl: returnUrl,
      cancelBaseUrl: returnUrl,
    });
    // Best-effort pending row; the webhook is authoritative for "paid".
    await createPendingOrder({
      ownerUid: user?.uid ?? null,
      productKind: PRODUCT_KIND,
      quantity,
      stripeCheckoutSessionId: session.id,
    }).catch((error) => console.error("[emwaver store] pending order insert failed", error));

    sendJson(res, 200, { url: session.url, sessionId: session.id });
  } catch (error) {
    console.error("[emwaver store] checkout failed", error);
    sendJson(res, 502, { error: "could not start checkout" });
  }
}

/** Pull the order fields we persist out of a paid Checkout Session. Shipping
 *  lives in different places across API versions, so read defensively. */
function orderFromSession(session: Stripe.Checkout.Session) {
  const loose = session as unknown as {
    shipping_details?: unknown;
    collected_information?: { shipping_details?: unknown };
    customer_details?: { email?: string | null; address?: unknown; name?: string | null; phone?: string | null };
  };
  const shipping =
    loose.shipping_details ?? loose.collected_information?.shipping_details ?? null;
  return {
    ownerUid:
      (typeof session.client_reference_id === "string" && session.client_reference_id) ||
      (typeof session.metadata?.userId === "string" && session.metadata.userId) ||
      null,
    quantity: clampQuantity(session.metadata?.quantity ?? 1),
    stripeCheckoutSessionId: session.id,
    stripePaymentIntentId: typeof session.payment_intent === "string" ? session.payment_intent : null,
    amountTotal: session.amount_total ?? null,
    currency: session.currency ?? null,
    email: session.customer_details?.email ?? session.customer_email ?? null,
    shipping: (shipping ?? loose.customer_details ?? null) as Record<string, unknown> | null,
  };
}

async function handleWebhook(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const signature = req.headers["stripe-signature"];
  if (typeof signature !== "string" || !signature) {
    sendJson(res, 400, { error: "missing Stripe signature" });
    return;
  }
  let event: Stripe.Event;
  try {
    const raw = await readRawBody(req);
    event = constructWebhookEvent(raw, signature);
  } catch (error) {
    // Bad signature / malformed payload — never 5xx these (Stripe would retry).
    sendJson(res, 400, { error: error instanceof Error ? error.message : "invalid webhook" });
    return;
  }

  try {
    const fresh = await recordWebhookEventOnce({ id: event.id, type: event.type, payload: event });
    if (!fresh) {
      sendJson(res, 200, { received: true, duplicate: true });
      return;
    }
    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.mode === "payment" && session.payment_status === "paid") {
        await markOrderPaid({ productKind: PRODUCT_KIND, ...orderFromSession(session) });
      }
    }
    sendJson(res, 200, { received: true });
  } catch (error) {
    // A DB hiccup here SHOULD 5xx so Stripe retries and we don't lose the order.
    console.error("[emwaver store] webhook processing failed", error);
    sendJson(res, 500, { error: "webhook processing failed" });
  }
}

/**
 * Dispatch /api/store routes. Returns true if the request was handled, false to
 * fall through to the next handler / static serving.
 */
export function handleStoreHttp(req: IncomingMessage, res: ServerResponse): boolean {
  const method = (req.method ?? "GET").toUpperCase();
  const path = (req.url ?? "").split("?")[0].replace(/\/$/, "") || "/";

  if (path === "/api/store/config") {
    if (method !== "GET") {
      sendJson(res, 405, { error: "method not allowed" });
      return true;
    }
    void handleConfig(res);
    return true;
  }
  if (path === "/api/store/checkout") {
    if (method !== "POST") {
      sendJson(res, 405, { error: "method not allowed" });
      return true;
    }
    void handleCheckout(req, res);
    return true;
  }
  if (path === "/api/store/webhook") {
    if (method !== "POST") {
      sendJson(res, 405, { error: "method not allowed" });
      return true;
    }
    void handleWebhook(req, res);
    return true;
  }
  return false;
}

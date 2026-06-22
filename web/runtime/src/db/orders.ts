/*
 * EMWaver hardware order storage — the Carrier store.
 *
 * Unlike signals/scripts (a signed-in user's saved files), an order records a
 * one-time purchase of a physical board paid through Stripe Checkout. EMWaver is
 * a Continual product, but a board sale is NOT a wallet/credit grant — it ships
 * in a box — so this lives entirely in the `emwaver` schema and never touches
 * core.wallet_*. Guest checkout is allowed, so owner_uid is nullable.
 *
 * Two tables, both owned here (so the schema self-provisions like emwaver.signals):
 *
 *   emwaver.orders                — one row per Checkout Session, keyed by its id
 *   emwaver.stripe_webhook_events — dedupe ledger so webhook retries are idempotent
 *
 * The webhook is the source of truth for "paid": Stripe retries delivery, so we
 * upsert the order by session id on checkout.session.completed and rely on the
 * events table to process each event exactly once. Mirrors the idempotency shape
 * mdl/lib/billing-stripe.ts uses for credit top-ups, minus the wallet side.
 */
import { randomUUID } from "node:crypto";
import { getPool } from "./core.ts";

export type OrderStatus = "created" | "paid" | "canceled";

export type OrderRecord = {
  id: string;
  ownerUid: string | null;
  status: OrderStatus;
  productKind: string;
  quantity: number;
  stripeCheckoutSessionId: string;
  stripePaymentIntentId: string | null;
  amountTotal: number | null;
  currency: string | null;
  email: string | null;
  shipping: Record<string, unknown> | null;
  createdAt: string;
  paidAt: string | null;
};

let schemaReady: Promise<void> | undefined;

/**
 * Create the orders + webhook-event tables if absent. Idempotent and cached per
 * process (a failed attempt is not cached, so a transient DB outage retries),
 * exactly like ensureSignalsSchema — a fresh deploy self-provisions.
 */
export function ensureOrdersSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      const pool = getPool();
      // owner_uid is nullable (guest checkout) and ON DELETE SET NULL so removing
      // a core user never erases the fulfillment/accounting record of a shipped
      // board. The session id is the natural key the webhook upserts against.
      await pool.query(`
        CREATE SCHEMA IF NOT EXISTS emwaver;
        CREATE TABLE IF NOT EXISTS emwaver.orders (
          id                          uuid PRIMARY KEY,
          owner_uid                   uuid REFERENCES core.users(id) ON DELETE SET NULL,
          status                      text NOT NULL DEFAULT 'created',
          product_kind                text NOT NULL DEFAULT 'carrier',
          quantity                    integer NOT NULL DEFAULT 1,
          stripe_checkout_session_id  text NOT NULL UNIQUE,
          stripe_payment_intent_id    text,
          amount_total                bigint,
          currency                    text,
          email                       text,
          shipping                    jsonb,
          created_at                  timestamptz NOT NULL DEFAULT now(),
          paid_at                     timestamptz
        );
        CREATE INDEX IF NOT EXISTS orders_owner_idx ON emwaver.orders (owner_uid);
        CREATE INDEX IF NOT EXISTS orders_status_idx ON emwaver.orders (status);

        CREATE TABLE IF NOT EXISTS emwaver.stripe_webhook_events (
          id          text PRIMARY KEY,
          event_type  text NOT NULL,
          payload     jsonb NOT NULL,
          received_at timestamptz NOT NULL DEFAULT now()
        );
      `);
    })().catch((error) => {
      schemaReady = undefined;
      throw error;
    });
  }
  return schemaReady;
}

function mapOrder(row: {
  id: string;
  owner_uid: string | null;
  status: string;
  product_kind: string;
  quantity: number | string;
  stripe_checkout_session_id: string;
  stripe_payment_intent_id: string | null;
  amount_total: number | string | null;
  currency: string | null;
  email: string | null;
  shipping: unknown;
  created_at: Date | string;
  paid_at: Date | string | null;
}): OrderRecord {
  return {
    id: row.id,
    ownerUid: row.owner_uid,
    status: row.status as OrderStatus,
    productKind: row.product_kind,
    quantity: Number(row.quantity),
    stripeCheckoutSessionId: row.stripe_checkout_session_id,
    stripePaymentIntentId: row.stripe_payment_intent_id,
    amountTotal: row.amount_total === null ? null : Number(row.amount_total),
    currency: row.currency,
    email: row.email,
    shipping: (row.shipping && typeof row.shipping === "object" ? row.shipping : null) as Record<string, unknown> | null,
    createdAt: new Date(row.created_at).toISOString(),
    paidAt: row.paid_at ? new Date(row.paid_at).toISOString() : null,
  };
}

/**
 * Record a freshly-created Checkout Session as a pending order. Best-effort: if
 * this insert is lost, the webhook still upserts the order on payment, so the
 * 'created' row is only there to surface abandoned/pending checkouts.
 */
export async function createPendingOrder(input: {
  ownerUid: string | null;
  productKind: string;
  quantity: number;
  stripeCheckoutSessionId: string;
}): Promise<OrderRecord> {
  await ensureOrdersSchema();
  const pool = getPool();
  const { rows } = await pool.query(
    `INSERT INTO emwaver.orders
        (id, owner_uid, status, product_kind, quantity, stripe_checkout_session_id)
      VALUES ($1, $2, 'created', $3, $4, $5)
      ON CONFLICT (stripe_checkout_session_id) DO NOTHING
      RETURNING *`,
    [randomUUID(), input.ownerUid, input.productKind, input.quantity, input.stripeCheckoutSessionId],
  );
  return mapOrder(rows[0]);
}

/**
 * Mark the order for a paid Checkout Session, creating the row if the pending
 * insert never landed. Keyed by session id so repeated webhook deliveries are a
 * no-op (status/paid_at only move forward).
 */
export async function markOrderPaid(input: {
  ownerUid: string | null;
  productKind: string;
  quantity: number;
  stripeCheckoutSessionId: string;
  stripePaymentIntentId: string | null;
  amountTotal: number | null;
  currency: string | null;
  email: string | null;
  shipping: Record<string, unknown> | null;
}): Promise<OrderRecord> {
  await ensureOrdersSchema();
  const pool = getPool();
  const { rows } = await pool.query(
    `INSERT INTO emwaver.orders
        (id, owner_uid, status, product_kind, quantity, stripe_checkout_session_id,
         stripe_payment_intent_id, amount_total, currency, email, shipping, paid_at)
      VALUES ($1, $2, 'paid', $3, $4, $5, $6, $7, $8, $9, $10::jsonb, now())
      ON CONFLICT (stripe_checkout_session_id) DO UPDATE SET
        status                   = 'paid',
        owner_uid                = COALESCE(emwaver.orders.owner_uid, EXCLUDED.owner_uid),
        stripe_payment_intent_id = EXCLUDED.stripe_payment_intent_id,
        amount_total             = EXCLUDED.amount_total,
        currency                 = EXCLUDED.currency,
        email                    = EXCLUDED.email,
        shipping                 = EXCLUDED.shipping,
        paid_at                  = COALESCE(emwaver.orders.paid_at, now())
      RETURNING *`,
    [
      randomUUID(),
      input.ownerUid,
      input.productKind,
      input.quantity,
      input.stripeCheckoutSessionId,
      input.stripePaymentIntentId,
      input.amountTotal,
      input.currency,
      input.email,
      input.shipping === null ? null : JSON.stringify(input.shipping),
    ],
  );
  return mapOrder(rows[0]);
}

/**
 * Insert a Stripe event id into the dedupe ledger. Returns true when the row was
 * newly inserted (caller should process the event), false when it was already
 * seen (a retry — skip). Mirrors mdl's insertStripeWebhookEvent.
 */
export async function recordWebhookEventOnce(input: {
  id: string;
  type: string;
  payload: unknown;
}): Promise<boolean> {
  await ensureOrdersSchema();
  const pool = getPool();
  const result = await pool.query(
    `INSERT INTO emwaver.stripe_webhook_events (id, event_type, payload)
      VALUES ($1, $2, $3::jsonb)
      ON CONFLICT (id) DO NOTHING
      RETURNING id`,
    [input.id, input.type, JSON.stringify(input.payload)],
  );
  return (result.rowCount ?? 0) > 0;
}

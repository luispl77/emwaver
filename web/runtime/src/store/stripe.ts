/*
 * Stripe wiring for the EMWaver Carrier store. Ported from mdl/lib/stripe.ts and
 * cut down to what one shippable, one-time SKU needs: a singleton client, a
 * Checkout Session builder (mode=payment + shipping + tax), and raw-body webhook
 * verification. No subscriptions, no managed_payments, no wallet — a Carrier is
 * a physical good, so the only side effect on payment is an order row.
 */
import Stripe from "stripe";
import { getStripeServerEnv } from "../server-env.ts";

let client: Stripe | undefined;

export function getStripe(): Stripe {
  if (!client) {
    client = new Stripe(getStripeServerEnv().secretKey);
  }
  return client;
}

export type CarrierCheckoutInput = {
  /** core.users id when signed in; null for guest checkout. */
  userId: string | null;
  /** Prefill the email field when we know it. */
  email: string | null;
  quantity: number;
  /** Absolute base URLs to return to; Stripe appends its session id to success. */
  successBaseUrl: string;
  cancelBaseUrl: string;
};

function appendQueryParams(baseUrl: string, params: Record<string, string>): string {
  const url = new URL(baseUrl);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

/**
 * Validate the configured Carrier price before checkout — a deleted/inactive
 * price should fail loudly here, not as a confusing Stripe error mid-redirect.
 * (mdl asserts the unit_amount matches an app constant; we treat the Stripe
 * Price as the source of truth for amount, so we only check it's usable.)
 */
async function assertCarrierPrice(stripe: Stripe, priceId: string): Promise<void> {
  const price = await stripe.prices.retrieve(priceId);
  if (("deleted" in price && price.deleted) || !price.active) {
    throw new Error("Carrier checkout is unavailable: the configured Stripe price is inactive");
  }
}

export async function createCarrierCheckoutSession(
  input: CarrierCheckoutInput,
): Promise<Stripe.Checkout.Session> {
  const stripe = getStripe();
  const env = getStripeServerEnv();
  await assertCarrierPrice(stripe, env.carrierPriceId);

  const metadata = {
    kind: "carrier",
    userId: input.userId ?? "",
    quantity: String(input.quantity),
  };

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    line_items: [{ price: env.carrierPriceId, quantity: input.quantity }],
    // Physical good: collect a shipping destination and let Stripe Tax compute
    // tax from it. Guest checkout is fine — client_reference_id is only set when
    // we have a signed-in user to tie the order back to.
    shipping_address_collection: { allowed_countries: env.shippingCountries as Stripe.Checkout.SessionCreateParams.ShippingAddressCollection.AllowedCountry[] },
    billing_address_collection: "auto",
    phone_number_collection: { enabled: true },
    automatic_tax: { enabled: env.taxEnabled },
    customer_email: input.email ?? undefined,
    client_reference_id: input.userId ?? undefined,
    metadata,
    allow_promotion_codes: false,
    success_url: appendQueryParams(input.successBaseUrl, {
      checkout: "success",
      session_id: "{CHECKOUT_SESSION_ID}",
    }),
    cancel_url: appendQueryParams(input.cancelBaseUrl, { checkout: "cancel" }),
  });

  if (!session.url) {
    throw new Error("Stripe checkout session did not return a redirect URL");
  }
  return session;
}

export type CarrierPriceInfo = {
  /** Smallest currency unit (e.g. cents). */
  unitAmount: number;
  /** Lowercase ISO currency code, as Stripe returns it. */
  currency: string;
};

// The configured Price is the source of truth for the displayed amount, but the
// storefront probes it on every page load, so cache it briefly to avoid a Stripe
// round-trip per view. A price change shows up within the TTL.
let priceCache: { info: CarrierPriceInfo; at: number } | undefined;
const PRICE_CACHE_TTL_MS = 5 * 60 * 1000;

/**
 * The Carrier's display price, read from the configured Stripe Price. Returns
 * null when the price is missing/inactive/unpriced so the storefront can fall
 * back gracefully instead of showing a broken amount.
 */
export async function getCarrierPriceInfo(): Promise<CarrierPriceInfo | null> {
  const now = Date.now();
  if (priceCache && now - priceCache.at < PRICE_CACHE_TTL_MS) return priceCache.info;
  const env = getStripeServerEnv();
  const price = await getStripe().prices.retrieve(env.carrierPriceId);
  if (("deleted" in price && price.deleted) || !price.active || price.unit_amount == null) {
    return null;
  }
  const info: CarrierPriceInfo = { unitAmount: price.unit_amount, currency: price.currency };
  priceCache = { info, at: now };
  return info;
}

/** Verify + parse a webhook payload. MUST receive the raw request body (the
 *  exact bytes Stripe signed) — a JSON round-trip breaks the signature. */
export function constructWebhookEvent(rawBody: Buffer | string, signature: string): Stripe.Event {
  const env = getStripeServerEnv();
  return getStripe().webhooks.constructEvent(rawBody, signature, env.webhookSecret);
}

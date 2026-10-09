// The store is a Stripe Payment Link on Luís's personal Stripe account: Stripe
// hosts checkout, collects the shipping address and sends the receipt, so this
// site stays a static export with no server, no webhook and no customer data.
//
// Both values stay null until the device may be sold. That needs the activity
// registration to cover retail goods (a CAE added to the consultor activity),
// the board's RED/CE conformity, and a Portuguese invoicing path — see
// `docs/store.md`. Setting them is the switch; nothing else gates the button.
// `scripts/stripe/setup-store.mjs` prints both.
export const STORE = {
  checkoutUrl: null as string | null,
  priceLabel: null as string | null,
} as const;

export const storeOpen = Boolean(STORE.checkoutUrl && STORE.priceLabel);

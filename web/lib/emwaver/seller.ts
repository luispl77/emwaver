// The one place the seller is named. Confirmed by Luís and the tax review on
// 2026-09-02. The seller is a person, not a company: EMWaver is a trading name
// that may appear alongside the legal identity, never instead of it.
export const SELLER = {
  legalName: "Luís Pedro Soares Marnoto Gaspar Lopes",
  nif: "241286506",
  address:
    "Qta da Penha Longa, Aldeamento C, Casa 31, 2645-103 Alcabideche, Portugal",
  email: "support@emwaver.ai",
} as const;

export const SELLER_NAME = SELLER.legalName;
export const SUPPORT_EMAIL = SELLER.email;

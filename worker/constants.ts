// Shared backend constants and environment bindings.

export const COOKIE_NAME = "oddly_session";
export const SESSION_TTL = 60 * 60 * 24 * 30; // 30 days

export const PUBLIC_ID_LENGTH = 8;

// Default platform limits (overridable via the settings table / Admin Console).
export const DEFAULTS = {
  signupRewardEnabled: true,
  signupRewardAmount: 1000, // credits
  maxPromoCredits: 100000,
  minOrderShares: 1,
  maxOrderShares: 100000,
  minOrderCredits: 1, // credits
  maxOrderCredits: 100000, // credits
  feeBps: 0, // platform fee in basis points (0 = no fee by default)
  transferEnabled: false,
  transferMin: 1, // credits
  transferMax: 50000, // credits
  registrationEnabled: true,
  emailVerificationRequired: true,
  maintenanceMode: false,
  paymentOperationsEnabled: false, // developer activation gate (also PAYMENT_OPERATIONS_ENABLED)
};

export const MARKET_STATUSES = [
  "DRAFT",
  "PENDING_APPROVAL",
  "OPEN",
  "PAUSED",
  "CLOSED",
  "PENDING_RESOLUTION",
  "RESOLVED",
  "CANCELLED",
  "DISPUTED",
] as const;

export type MarketStatus = (typeof MARKET_STATUSES)[number];

export const ADMIN_ROLES = ["superadmin", "admin", "moderator"] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

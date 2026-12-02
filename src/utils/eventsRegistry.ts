/** Canonical product analytics event registry (mirrors events/registry.yaml). */
export const REGISTERED_EVENTS = [
  'page_viewed',
  'user_signed_up',
  'user_logged_in',
  'identify',
  'feature_used',
  'checkout_started',
  'payment_completed',
  'error_shown',
] as const;

export type RegisteredEventName = (typeof REGISTERED_EVENTS)[number];

export const REGISTERED_EVENT_SET = new Set<string>(REGISTERED_EVENTS);

export const EVENT_PROPS_BY_NAME: Record<string, string[]> = {
  page_viewed: ['path', 'referrer', 'title', 'utm_source', 'utm_medium', 'utm_campaign'],
  user_signed_up: ['method', 'plan', 'referral_code'],
  user_logged_in: ['method'],
  identify: ['method'],
  feature_used: ['feature', 'action', 'surface'],
  checkout_started: ['plan', 'currency', 'interval'],
  payment_completed: ['plan', 'currency', 'amount_cents', 'interval'],
  error_shown: ['code', 'surface'],
};

export const PII_DENYLIST_PROPS = new Set(['email', 'ip', 'phone', 'password', 'token', 'secret']);

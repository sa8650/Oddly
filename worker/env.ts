export interface Env {
  DB: D1Database;
  R2: R2Bucket;
  SESSION_SECRET: string;
  PAYMENT_OPERATIONS_ENABLED?: string;
  PAYMENT_ENCRYPTION_KEY?: string;
  ADMIN_BOOTSTRAP_SECRET?: string;
  APP_ORIGIN?: string;
}

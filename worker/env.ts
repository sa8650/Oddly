export interface Env {
  DB: D1Database;
  R2: R2Bucket;
  SESSION_SECRET: string;
  PAYMENT_OPERATIONS_ENABLED?: string;
  PAYMENT_ENCRYPTION_KEY?: string;
  BOOTSTRAP_ADMIN_EMAIL?: string;
  BOOTSTRAP_ADMIN_PASSWORD?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  APP_ORIGIN?: string;
}

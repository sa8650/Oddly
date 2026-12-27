-- =============================================================================
-- ODDY · PREDICTION MARKET PLATFORM — D1 SCHEMA (migration 0001)
-- Cloudflare D1 (SQLite). All monetary values are INTEGER virtual credits.
-- Share reserves are INTEGER values scaled by SHARE_SCALE (1_000_000) to keep
-- the AMM exact in integer math; prices are stored as basis points (0..10000).
-- Internal auto-increment rowids are NEVER exposed; external identifiers are
-- random 8-digit numeric User IDs and UUIDs for markets/orders/etc.
-- =============================================================================

PRAGMA foreign_keys = ON;

-- -----------------------------------------------------------------------------
-- USERS
-- -----------------------------------------------------------------------------
CREATE TABLE users (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id           TEXT NOT NULL UNIQUE,                -- 8-digit numeric, public
  email             TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash     TEXT NOT NULL,
  password_salt    TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'active',      -- active|suspended|deleted
  email_verified    INTEGER NOT NULL DEFAULT 0,
  suspended_at      INTEGER,
  suspended_reason  TEXT,
  deleted_at        INTEGER,
  age_verified      INTEGER NOT NULL DEFAULT 0,
  trading_restricted INTEGER NOT NULL DEFAULT 0,
  transfers_restricted INTEGER NOT NULL DEFAULT 0,
  country           TEXT,
  login_count       INTEGER NOT NULL DEFAULT 0,
  last_login_at     INTEGER,
  last_login_ip     TEXT,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);
CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_status ON users(status);

-- -----------------------------------------------------------------------------
-- USER SESSIONS (server-side session registry; JWT carries the jti)
-- -----------------------------------------------------------------------------
CREATE TABLE user_sessions (
  id            TEXT PRIMARY KEY,                        -- jti (random)
  user_id       TEXT NOT NULL,
  ip            TEXT,
  user_agent    TEXT,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL,
  revoked_at    INTEGER,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);
CREATE INDEX idx_sessions_user ON user_sessions(user_id);
CREATE INDEX idx_sessions_expires ON user_sessions(expires_at);

-- -----------------------------------------------------------------------------
-- EMAIL VERIFICATIONS / OTP
-- -----------------------------------------------------------------------------
CREATE TABLE email_verifications (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT,
  email       TEXT NOT NULL,
  code_hash   TEXT NOT NULL,
  purpose     TEXT NOT NULL,                             -- signup|login|email_change
  expires_at  INTEGER NOT NULL,
  consumed_at INTEGER,
  attempts    INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);
CREATE INDEX idx_ev_email_purpose ON email_verifications(email, purpose);
CREATE INDEX idx_ev_expires ON email_verifications(expires_at);

-- -----------------------------------------------------------------------------
-- PASSWORD RESETS / OTP
-- -----------------------------------------------------------------------------
CREATE TABLE password_resets (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT NOT NULL,
  code_hash   TEXT NOT NULL,
  expires_at  INTEGER NOT NULL,
  consumed_at INTEGER,
  attempts    INTEGER NOT NULL DEFAULT 0,
  ip          TEXT,
  created_at  INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);
CREATE INDEX idx_pr_user ON password_resets(user_id);
CREATE INDEX idx_pr_expires ON password_resets(expires_at);

-- -----------------------------------------------------------------------------
-- USER PROFILES (public-facing config)
-- -----------------------------------------------------------------------------
CREATE TABLE user_profiles (
  user_id            TEXT PRIMARY KEY,
  display_name       TEXT NOT NULL,
  username           TEXT NOT NULL UNIQUE,
  bio                TEXT,
  avatar_url         TEXT,
  banner_url         TEXT,
  location           TEXT,
  website            TEXT,
  privacy_profile    TEXT NOT NULL DEFAULT 'public',    -- public|private
  privacy_activity   TEXT NOT NULL DEFAULT 'public',    -- public|private
  created_at         INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);
CREATE INDEX idx_profiles_username ON user_profiles(username);

-- -----------------------------------------------------------------------------
-- USER BALANCES (single virtual-credit balance per user)
-- -----------------------------------------------------------------------------
CREATE TABLE user_balances (
  user_id         TEXT PRIMARY KEY,
  balance         INTEGER NOT NULL DEFAULT 0,           -- integer virtual credits
  total_earned    INTEGER NOT NULL DEFAULT 0,
  total_spent    INTEGER NOT NULL DEFAULT 0,
  lifetime_volume INTEGER NOT NULL DEFAULT 0,
  updated_at      INTEGER NOT NULL,
  created_at      INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  CHECK (balance >= 0)
);

-- -----------------------------------------------------------------------------
-- CREDIT LEDGER (immutable, append-only transaction log)
-- -----------------------------------------------------------------------------
CREATE TABLE credit_ledger (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  txn_id           TEXT NOT NULL UNIQUE,                 -- public transaction id
  user_id          TEXT NOT NULL,
  type             TEXT NOT NULL,                        -- see LEDGER TYPES in docs
  amount           INTEGER NOT NULL,                    -- +credit / -credit
  prev_balance     INTEGER NOT NULL,
  new_balance      INTEGER NOT NULL,
  market_id        TEXT,
  order_id         TEXT,
  status           TEXT NOT NULL DEFAULT 'completed',   -- completed|reversed
  description      TEXT,
  metadata         TEXT,                                -- JSON
  idempotency_key  TEXT UNIQUE,
  created_at       INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);
CREATE INDEX idx_ledger_user ON credit_ledger(user_id, created_at);
CREATE INDEX idx_ledger_market ON credit_ledger(market_id);
CREATE INDEX idx_ledger_idem ON credit_ledger(idempotency_key);

-- -----------------------------------------------------------------------------
-- CREDIT TRANSFERS (user-to-user; disabled until legally approved)
-- -----------------------------------------------------------------------------
CREATE TABLE credit_transfers (
  id              TEXT PRIMARY KEY,                     -- transfer id (uuid)
  from_user_id    TEXT NOT NULL,
  to_user_id      TEXT NOT NULL,
  amount          INTEGER NOT NULL,
  fee             INTEGER NOT NULL DEFAULT 0,
  status          TEXT NOT NULL DEFAULT 'completed',    -- completed|reversed
  note            TEXT,
  idempotency_key TEXT UNIQUE,
  created_at      INTEGER NOT NULL,
  txn_id_debit    TEXT,
  txn_id_credit   TEXT,
  FOREIGN KEY (from_user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  FOREIGN KEY (to_user_id) REFERENCES users(user_id) ON DELETE CASCADE
);
CREATE INDEX idx_transfers_from ON credit_transfers(from_user_id, created_at);
CREATE INDEX idx_transfers_to ON credit_transfers(to_user_id, created_at);

-- -----------------------------------------------------------------------------
-- CATEGORIES
-- -----------------------------------------------------------------------------
CREATE TABLE categories (
  slug          TEXT PRIMARY KEY,                       -- e.g. "politics"
  name          TEXT NOT NULL,
  description   TEXT,
  color         TEXT NOT NULL DEFAULT '#3b82f6',
  icon          TEXT,
  is_restricted INTEGER NOT NULL DEFAULT 0,             -- compliance gating
  is_active      INTEGER NOT NULL DEFAULT 1,
  sort_order     INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

-- -----------------------------------------------------------------------------
-- MARKETS
-- -----------------------------------------------------------------------------
CREATE TABLE markets (
  id                    TEXT PRIMARY KEY,               -- uuid, public
  creator_id            TEXT NOT NULL,
  category_slug         TEXT NOT NULL,
  question              TEXT NOT NULL,
  short_description     TEXT,
  description           TEXT,
  resolution_criteria   TEXT,
  resolution_source     TEXT,
  image_url             TEXT,
  banner_url            TEXT,
  status                TEXT NOT NULL DEFAULT 'draft',  -- see STATUS enum in docs
  outcome               TEXT,                           -- YES|NO|VOID at resolution
  jurisdiction          TEXT,
  compliance_status     TEXT NOT NULL DEFAULT 'none',   -- none|flagged|approved|rejected
  liquidity             INTEGER NOT NULL,               -- scaled initial liquidity (L)
  collateral            INTEGER NOT NULL DEFAULT 0,      -- credits held by market
  volume_total          INTEGER NOT NULL DEFAULT 0,
  volume_yes            INTEGER NOT NULL DEFAULT 0,
  volume_no             INTEGER NOT NULL DEFAULT 0,
  participants_count    INTEGER NOT NULL DEFAULT 0,
  comments_count        INTEGER NOT NULL DEFAULT 0,
  fee_bps               INTEGER NOT NULL DEFAULT 0,
  min_order_credits    INTEGER NOT NULL DEFAULT 10,
  max_order_credits    INTEGER NOT NULL DEFAULT 1000000,
  created_at            INTEGER NOT NULL,
  updated_at            INTEGER NOT NULL,
  opened_at             INTEGER,
  closes_at             INTEGER,
  resolved_at           INTEGER,
  resolution_explanation TEXT,
  resolution_evidence    TEXT,
  FOREIGN KEY (creator_id) REFERENCES users(user_id) ON DELETE RESTRICT,
  FOREIGN KEY (category_slug) REFERENCES categories(slug) ON DELETE RESTRICT
);
CREATE INDEX idx_markets_status ON markets(status, created_at);
CREATE INDEX idx_markets_category ON markets(category_slug, status);
CREATE INDEX idx_markets_closes ON markets(closes_at);
CREATE INDEX idx_markets_volume ON markets(volume_total DESC);

-- -----------------------------------------------------------------------------
-- MARKET OUTCOMES (YES / NO reserves + per-outcome volume)
-- -----------------------------------------------------------------------------
CREATE TABLE market_outcomes (
  id              TEXT PRIMARY KEY,
  market_id       TEXT NOT NULL,
  label           TEXT NOT NULL,                        -- YES | NO
  reserve         INTEGER NOT NULL,                     -- scaled AMM-held shares
  volume          INTEGER NOT NULL DEFAULT 0,           -- credits traded on outcome
  created_at      INTEGER NOT NULL,
  FOREIGN KEY (market_id) REFERENCES markets(id) ON DELETE CASCADE,
  UNIQUE (market_id, label)
);
CREATE INDEX idx_outcomes_market ON market_outcomes(market_id);

-- -----------------------------------------------------------------------------
-- MARKET PRICES (latest snapshot, cached for fast reads)
-- -----------------------------------------------------------------------------
CREATE TABLE market_prices (
  market_id       TEXT PRIMARY KEY,
  price_yes       INTEGER NOT NULL,                     -- basis points
  price_no        INTEGER NOT NULL,
  last_trade_at   INTEGER,
  updated_at      INTEGER NOT NULL,
  FOREIGN KEY (market_id) REFERENCES markets(id) ON DELETE CASCADE
);

-- -----------------------------------------------------------------------------
-- MARKET PRICE HISTORY (time series for charts)
-- -----------------------------------------------------------------------------
CREATE TABLE market_price_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  market_id   TEXT NOT NULL,
  price_yes   INTEGER NOT NULL,
  price_no    INTEGER NOT NULL,
  volume      INTEGER NOT NULL DEFAULT 0,
  bucket      TEXT NOT NULL DEFAULT 'tick',             -- tick|1h|6h|1d|1w|1m
  timestamp   INTEGER NOT NULL,
  FOREIGN KEY (market_id) REFERENCES markets(id) ON DELETE CASCADE
);
CREATE INDEX idx_pricehist_market_time ON market_price_history(market_id, timestamp);

-- -----------------------------------------------------------------------------
-- ORDERS (market + limit, with partial fills, cancellation, expiry)
-- -----------------------------------------------------------------------------
CREATE TABLE orders (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL,
  market_id         TEXT NOT NULL,
  side              TEXT NOT NULL,                      -- YES | NO
  action            TEXT NOT NULL,                      -- BUY | SELL
  type              TEXT NOT NULL,                      -- MARKET | LIMIT
  status            TEXT NOT NULL DEFAULT 'open',        -- open|partial|filled|cancelled|expired|rejected
  quantity          INTEGER NOT NULL,                   -- scaled target shares
  filled_quantity   INTEGER NOT NULL DEFAULT 0,
  filled_credits    INTEGER NOT NULL DEFAULT 0,
  avg_fill_price    INTEGER,                            -- basis points
  limit_price_bps   INTEGER,                            -- for LIMIT orders
  expires_at        INTEGER,
  idempotency_key   TEXT UNIQUE,
  created_at        INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  FOREIGN KEY (market_id) REFERENCES markets(id) ON DELETE CASCADE
);
CREATE INDEX idx_orders_market ON orders(market_id, status);
CREATE INDEX idx_orders_user ON orders(user_id, created_at);
CREATE INDEX idx_orders_idem ON orders(idempotency_key);

-- -----------------------------------------------------------------------------
-- TRADES (individual fills)
-- -----------------------------------------------------------------------------
CREATE TABLE trades (
  id          TEXT PRIMARY KEY,
  market_id   TEXT NOT NULL,
  order_id    TEXT,
  user_id     TEXT NOT NULL,
  side        TEXT NOT NULL,
  action      TEXT NOT NULL,
  shares      INTEGER NOT NULL,                         -- scaled shares
  price_bps   INTEGER NOT NULL,
  credits     INTEGER NOT NULL,                         -- credits moved
  fee         INTEGER NOT NULL DEFAULT 0,
  txn_id      TEXT,
  created_at  INTEGER NOT NULL,
  FOREIGN KEY (market_id) REFERENCES markets(id) ON DELETE CASCADE,
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);
CREATE INDEX idx_trades_market ON trades(market_id, created_at);
CREATE INDEX idx_trades_user ON trades(user_id, created_at);

-- -----------------------------------------------------------------------------
-- POSITIONS (net long positions per user/market/side)
-- -----------------------------------------------------------------------------
CREATE TABLE positions (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL,
  market_id         TEXT NOT NULL,
  side              TEXT NOT NULL,                      -- YES | NO
  shares            INTEGER NOT NULL DEFAULT 0,         -- scaled net shares (long only)
  avg_price_bps     INTEGER NOT NULL DEFAULT 0,
  realized_credits  INTEGER NOT NULL DEFAULT 0,
  opened_at         INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL,
  status            TEXT NOT NULL DEFAULT 'open',        -- open|resolved|refunded|cancelled
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  FOREIGN KEY (market_id) REFERENCES markets(id) ON DELETE CASCADE,
  UNIQUE (user_id, market_id, side)
);
CREATE INDEX idx_positions_user ON positions(user_id, status);
CREATE INDEX idx_positions_market ON positions(market_id);

-- -----------------------------------------------------------------------------
-- MARKET RESOLUTIONS (authoritative resolution record)
-- -----------------------------------------------------------------------------
CREATE TABLE market_resolutions (
  id            TEXT PRIMARY KEY,
  market_id     TEXT NOT NULL,
  outcome       TEXT NOT NULL,                          -- YES | NO | VOID
  resolved_by   TEXT NOT NULL,
  explanation   TEXT,
  evidence_url  TEXT,
  created_at    INTEGER NOT NULL,
  FOREIGN KEY (market_id) REFERENCES markets(id) ON DELETE CASCADE,
  FOREIGN KEY (resolved_by) REFERENCES users(user_id) ON DELETE RESTRICT
);

-- -----------------------------------------------------------------------------
-- MARKET SETTLEMENTS (per-user payout records; idempotent)
-- -----------------------------------------------------------------------------
CREATE TABLE market_settlements (
  id              TEXT PRIMARY KEY,
  market_id       TEXT NOT NULL,
  user_id         TEXT NOT NULL,
  position_side   TEXT NOT NULL,
  shares          INTEGER NOT NULL,
  payout_credits  INTEGER NOT NULL,
  txn_id          TEXT,
  created_at      INTEGER NOT NULL,
  FOREIGN KEY (market_id) REFERENCES markets(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  UNIQUE (market_id, user_id, position_side)
);
CREATE INDEX idx_settlements_market ON market_settlements(market_id);

-- -----------------------------------------------------------------------------
-- MARKET COMMENTS (threaded)
-- -----------------------------------------------------------------------------
CREATE TABLE market_comments (
  id            TEXT PRIMARY KEY,
  market_id     TEXT NOT NULL,
  user_id       TEXT NOT NULL,
  parent_id     TEXT,
  body          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'visible',        -- visible|hidden|removed
  likes_count   INTEGER NOT NULL DEFAULT 0,
  replies_count INTEGER NOT NULL DEFAULT 0,
  reports_count INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  deleted_at    INTEGER,
  FOREIGN KEY (market_id) REFERENCES markets(id) ON DELETE CASCADE,
  FOREIGN KEY (parent_id) REFERENCES market_comments(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);
CREATE INDEX idx_comments_market ON market_comments(market_id, created_at);
CREATE INDEX idx_comments_parent ON market_comments(parent_id);

-- -----------------------------------------------------------------------------
-- COMMENT REACTIONS (likes)
-- -----------------------------------------------------------------------------
CREATE TABLE comment_reactions (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  comment_id  TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  type        TEXT NOT NULL DEFAULT 'like',
  created_at  INTEGER NOT NULL,
  FOREIGN KEY (comment_id) REFERENCES market_comments(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  UNIQUE (comment_id, user_id, type)
);

-- -----------------------------------------------------------------------------
-- COMMENT REPORTS
-- -----------------------------------------------------------------------------
CREATE TABLE comment_reports (
  id           TEXT PRIMARY KEY,
  comment_id   TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  reason       TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending',         -- pending|reviewed|dismissed
  created_at   INTEGER NOT NULL,
  reviewed_at  INTEGER,
  reviewed_by  TEXT,
  FOREIGN KEY (comment_id) REFERENCES market_comments(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  UNIQUE (comment_id, user_id)
);

-- -----------------------------------------------------------------------------
-- NOTIFICATIONS
-- -----------------------------------------------------------------------------
CREATE TABLE notifications (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  type        TEXT NOT NULL,
  title       TEXT NOT NULL,
  body        TEXT,
  link        TEXT,
  read        INTEGER NOT NULL DEFAULT 0,
  metadata    TEXT,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);
CREATE INDEX idx_notifs_user ON notifications(user_id, read, created_at);

-- -----------------------------------------------------------------------------
-- USER NOTIFICATION SETTINGS
-- -----------------------------------------------------------------------------
CREATE TABLE user_notification_settings (
  user_id                    TEXT PRIMARY KEY,
  inapp_enabled              INTEGER NOT NULL DEFAULT 1,
  email_order_executed       INTEGER NOT NULL DEFAULT 1,
  email_market_resolved      INTEGER NOT NULL DEFAULT 1,
  email_comment_reply        INTEGER NOT NULL DEFAULT 1,
  email_transfer_received    INTEGER NOT NULL DEFAULT 1,
  email_announcements        INTEGER NOT NULL DEFAULT 1,
  email_marketing            INTEGER NOT NULL DEFAULT 0,
  created_at                 INTEGER NOT NULL,
  updated_at                 INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

-- -----------------------------------------------------------------------------
-- PROMOTIONAL CAMPAIGNS
-- -----------------------------------------------------------------------------
CREATE TABLE promotional_campaigns (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  description    TEXT,
  code           TEXT UNIQUE,
  credits        INTEGER NOT NULL,
  status         TEXT NOT NULL DEFAULT 'active',        -- active|paused|ended
  max_per_user   INTEGER NOT NULL DEFAULT 1,
  total_budget   INTEGER,                               -- NULL = unlimited
  distributed    INTEGER NOT NULL DEFAULT 0,
  starts_at      INTEGER,
  ends_at        INTEGER,
  credits_expiry INTEGER,                               -- when claimed credits expire
  created_by     TEXT NOT NULL,
  created_at     INTEGER NOT NULL,
  updated_at     INTEGER NOT NULL,
  FOREIGN KEY (created_by) REFERENCES users(user_id) ON DELETE RESTRICT
);
CREATE INDEX idx_campaigns_code ON promotional_campaigns(code);

-- -----------------------------------------------------------------------------
-- PROMOTIONAL CLAIMS
-- -----------------------------------------------------------------------------
CREATE TABLE promotional_claims (
  id           TEXT PRIMARY KEY,
  campaign_id  TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  amount       INTEGER NOT NULL,
  code         TEXT,
  txn_id       TEXT,
  claimed_at   INTEGER NOT NULL,
  expires_at   INTEGER,
  FOREIGN KEY (campaign_id) REFERENCES promotional_campaigns(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
  UNIQUE (campaign_id, user_id)
);

-- -----------------------------------------------------------------------------
-- USER ACTIVITY (login history, security events)
-- -----------------------------------------------------------------------------
CREATE TABLE user_activity (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT NOT NULL,
  type        TEXT NOT NULL,                            -- login|logout|trade|...
  metadata    TEXT,
  ip          TEXT,
  created_at  INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);
CREATE INDEX idx_activity_user ON user_activity(user_id, created_at);

-- -----------------------------------------------------------------------------
-- ADMIN USERS
-- -----------------------------------------------------------------------------
CREATE TABLE admin_users (
  user_id         TEXT PRIMARY KEY,
  role            TEXT NOT NULL DEFAULT 'moderator',    -- admin|super_admin|moderator
  created_by      TEXT,
  created_at      INTEGER NOT NULL,
  last_action_at  INTEGER,
  FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
);

-- -----------------------------------------------------------------------------
-- ADMIN AUDIT LOGS
-- -----------------------------------------------------------------------------
CREATE TABLE admin_audit_logs (
  id           TEXT PRIMARY KEY,
  admin_user_id TEXT NOT NULL,
  action       TEXT NOT NULL,
  target_type  TEXT,
  target_id    TEXT,
  prev_value   TEXT,
  new_value    TEXT,
  reason       TEXT,
  ip           TEXT,
  created_at   INTEGER NOT NULL,
  FOREIGN KEY (admin_user_id) REFERENCES users(user_id) ON DELETE CASCADE
);
CREATE INDEX idx_audit_admin ON admin_audit_logs(admin_user_id, created_at);
CREATE INDEX idx_audit_action ON admin_audit_logs(action, created_at);

-- -----------------------------------------------------------------------------
-- PLATFORM SETTINGS (key/value; JSON values)
-- -----------------------------------------------------------------------------
CREATE TABLE platform_settings (
  key         TEXT PRIMARY KEY,
  value       TEXT NOT NULL,
  updated_at  INTEGER NOT NULL,
  updated_by  TEXT
);

-- =============================================================================
-- SEED DATA
-- =============================================================================

INSERT INTO categories (slug, name, description, color, icon, is_restricted, sort_order, created_at, updated_at) VALUES
  ('politics',        'Politics',        'Political events and outcomes worldwide.',                  '#ef4444', 'landmark',   1, 1, 0, 0),
  ('elections',       'Elections',       'Election results and polling outcomes.',                   '#f97316', 'vote',       1, 2, 0, 0),
  ('sports',          'Sports',          'Sporting events across all disciplines.',                  '#22c55e', 'trophy',     0, 3, 0, 0),
  ('cricket',         'Cricket',         'International and domestic cricket.',                      '#16a34a', 'shield',     0, 4, 0, 0),
  ('football',        'Football',        'Club and international football.',                         '#0ea5e9', 'goal',       0, 5, 0, 0),
  ('technology',      'Technology',      'Tech product launches and company milestones.',            '#8b5cf6', 'cpu',        0, 6, 0, 0),
  ('business',        'Business',        'Corporate results and business moves.',                    '#6366f1', 'briefcase',  0, 7, 0, 0),
  ('economy',         'Economy',         'Macroeconomic indicators and policy.',                     '#0d9488', 'trending-up',0, 8, 0, 0),
  ('entertainment',   'Entertainment',   'Films, TV, music and celebrity news.',                     '#ec4899', 'star',       0, 9, 0, 0),
  ('movies',          'Movies',          'Box office and film outcomes.',                           '#d946ef', 'film',       0, 10, 0, 0),
  ('gaming',          'Gaming',          'Video game releases and esports.',                        '#a855f7', 'gamepad',    0, 11, 0, 0),
  ('science',         'Science',         'Scientific discoveries and space.',                       '#14b8a6', 'flask',      0, 12, 0, 0),
  ('social-trends',   'Social Trends',   'Viral moments and internet culture.',                     '#f43f5e', 'hash',       0, 13, 0, 0),
  ('general-knowledge','General Knowledge','Trivia, records and fun facts.',                         '#64748b', 'book',       0, 14, 0, 0),
  ('fun',             'Fun',             'Lighthearted and novelty markets.',                       '#eab308', 'smile',      0, 15, 0, 0),
  ('other',           'Other',           'Everything else.',                                        '#94a3b8', 'dots',       0, 16, 0, 0);

INSERT INTO platform_settings (key, value, updated_at, updated_by) VALUES
  ('site_name',           '"Oddly"', 0, NULL),
  ('maintenance_mode',    'false', 0, NULL),
  ('registration_enabled','true', 0, NULL),
  ('min_age',             '18', 0, NULL),
  ('signup_credits_enabled','true', 0, NULL),
  ('default_signup_credits', '1000', 0, NULL),
  ('max_promo_credits',   '1000', 0, NULL),
  ('transfers_enabled',   'false', 0, NULL),
  ('market_fee_bps',      '0', 0, NULL),
  ('default_liquidity_credits', '"20000"', 0, NULL),
  ('allowed_countries',   '["IN","US","GB","CA","AU","SG"]', 0, NULL),
  ('compliance_config',   '{"restricted_categories":["politics","elections"],"auto_publish_restricted":false}', 0, NULL);

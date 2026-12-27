CREATE TABLE users (
  id TEXT PRIMARY KEY,
  public_id TEXT NOT NULL UNIQUE CHECK (length(public_id) = 8 AND public_id GLOB '[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'),
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  username TEXT UNIQUE COLLATE NOCASE CHECK (username IS NULL OR length(username) BETWEEN 3 AND 24),
  display_name TEXT CHECK (display_name IS NULL OR length(display_name) <= 60),
  bio TEXT CHECK (bio IS NULL OR length(bio) <= 280),
  avatar_media_id TEXT,
  is_public_profile INTEGER NOT NULL DEFAULT 1 CHECK (is_public_profile IN (0, 1)),
  show_positions INTEGER NOT NULL DEFAULT 1 CHECK (show_positions IN (0, 1)),
  notify_email INTEGER NOT NULL DEFAULT 0 CHECK (notify_email IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleted', 'system')),
  trading_restricted INTEGER NOT NULL DEFAULT 0 CHECK (trading_restricted IN (0, 1)),
  transfers_restricted INTEGER NOT NULL DEFAULT 0 CHECK (transfers_restricted IN (0, 1)),
  promo_eligible INTEGER NOT NULL DEFAULT 1 CHECK (promo_eligible IN (0, 1)),
  transfer_limit_units INTEGER CHECK (transfer_limit_units IS NULL OR transfer_limit_units >= 0),
  email_verified_at INTEGER,
  failed_logins INTEGER NOT NULL DEFAULT 0 CHECK (failed_logins >= 0),
  locked_until INTEGER,
  last_login_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  revoked_at INTEGER,
  ip TEXT,
  user_agent TEXT
);
CREATE INDEX idx_sessions_user ON sessions(user_id, revoked_at);

CREATE TABLE login_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  email_attempt TEXT NOT NULL,
  success INTEGER NOT NULL CHECK (success IN (0, 1)),
  ip TEXT,
  user_agent TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_login_events_user ON login_events(user_id, created_at);

CREATE TABLE email_codes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify', 'reset')),
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_email_codes_user ON email_codes(user_id, purpose, created_at);

CREATE TABLE rate_limits (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL CHECK (count >= 0),
  window_start INTEGER NOT NULL
);

CREATE TABLE balances (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  available_units INTEGER NOT NULL DEFAULT 0 CHECK (available_units >= 0),
  reserved_units INTEGER NOT NULL DEFAULT 0 CHECK (reserved_units >= 0),
  updated_at INTEGER NOT NULL
);

CREATE TABLE ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL CHECK (type IN (
    'SIGNUP_REWARD', 'PROMO_GRANT', 'ADMIN_CREDIT', 'ADMIN_DEBIT',
    'ORDER_RESERVE', 'ORDER_RELEASE', 'TRADE_BUY', 'TRADE_SELL', 'FEE',
    'SETTLEMENT_PAYOUT', 'SETTLEMENT_REFUND', 'MINT_COLLATERAL', 'BURN_COLLATERAL',
    'TRANSFER_OUT', 'TRANSFER_IN',
    'FUNDING_CREDIT', 'WITHDRAWAL_RESERVE', 'WITHDRAWAL_RELEASE', 'WITHDRAWAL_PAID'
  )),
  credit_class TEXT NOT NULL DEFAULT 'PROMO' CHECK (credit_class IN ('PROMO', 'CASH')),
  amount_units INTEGER NOT NULL,
  delta_available INTEGER NOT NULL,
  delta_reserved INTEGER NOT NULL,
  prev_available INTEGER NOT NULL CHECK (prev_available >= 0),
  new_available INTEGER NOT NULL CHECK (new_available >= 0),
  prev_reserved INTEGER NOT NULL CHECK (prev_reserved >= 0),
  new_reserved INTEGER NOT NULL CHECK (new_reserved >= 0),
  market_id TEXT,
  order_id TEXT,
  transfer_id TEXT,
  status TEXT NOT NULL DEFAULT 'POSTED' CHECK (status = 'POSTED'),
  idempotency_key TEXT NOT NULL UNIQUE,
  memo TEXT,
  actor_user_id TEXT,
  created_at INTEGER NOT NULL,
  CHECK (amount_units = delta_available + delta_reserved)
);
CREATE INDEX idx_ledger_user ON ledger(user_id, created_at);
CREATE INDEX idx_ledger_market ON ledger(market_id);
CREATE INDEX idx_ledger_order ON ledger(order_id);
CREATE INDEX idx_ledger_transfer ON ledger(transfer_id);

CREATE TRIGGER ledger_no_update BEFORE UPDATE ON ledger
BEGIN
  SELECT RAISE(ABORT, 'ledger is append-only');
END;

CREATE TRIGGER ledger_no_delete BEFORE DELETE ON ledger
BEGIN
  SELECT RAISE(ABORT, 'ledger is append-only');
END;

CREATE TABLE transfers (
  id TEXT PRIMARY KEY,
  from_user_id TEXT NOT NULL REFERENCES users(id),
  to_user_id TEXT NOT NULL REFERENCES users(id),
  amount_units INTEGER NOT NULL CHECK (amount_units > 0),
  status TEXT NOT NULL CHECK (status IN ('COMPLETED')),
  memo TEXT CHECK (memo IS NULL OR length(memo) <= 140),
  receipt_code TEXT NOT NULL UNIQUE,
  idempotency_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  CHECK (from_user_id <> to_user_id),
  UNIQUE (from_user_id, idempotency_key)
);
CREATE INDEX idx_transfers_from ON transfers(from_user_id, created_at);
CREATE INDEX idx_transfers_to ON transfers(to_user_id, created_at);

CREATE TABLE categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  publish_restricted INTEGER NOT NULL DEFAULT 0 CHECK (publish_restricted IN (0, 1)),
  requires_compliance INTEGER NOT NULL DEFAULT 0 CHECK (requires_compliance IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE markets (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  question TEXT NOT NULL CHECK (length(question) BETWEEN 10 AND 240),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 5000),
  category_id INTEGER REFERENCES categories(id),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN (
    'DRAFT', 'PENDING_APPROVAL', 'OPEN', 'PAUSED', 'CLOSED',
    'PENDING_RESOLUTION', 'RESOLVED', 'CANCELLED', 'DISPUTED'
  )),
  resolution_criteria TEXT NOT NULL DEFAULT '' CHECK (length(resolution_criteria) <= 5000),
  resolution_source TEXT NOT NULL DEFAULT '' CHECK (length(resolution_source) <= 1000),
  image_media_id TEXT,
  banner_media_id TEXT,
  closes_at INTEGER NOT NULL,
  requires_compliance INTEGER NOT NULL DEFAULT 0 CHECK (requires_compliance IN (0, 1)),
  compliance_reviewed_by TEXT,
  created_by TEXT REFERENCES users(id),
  approved_by TEXT,
  approved_at INTEGER,
  rejected_reason TEXT,
  outcome TEXT CHECK (outcome IS NULL OR outcome IN ('YES', 'NO', 'CANCELLED')),
  resolution_explanation TEXT,
  resolution_evidence_url TEXT,
  resolved_by TEXT,
  resolved_at INTEGER,
  settled_at INTEGER,
  last_yes_price INTEGER CHECK (last_yes_price IS NULL OR last_yes_price BETWEEN 1 AND 99),
  volume_units INTEGER NOT NULL DEFAULT 0 CHECK (volume_units >= 0),
  trade_count INTEGER NOT NULL DEFAULT 0 CHECK (trade_count >= 0),
  comment_count INTEGER NOT NULL DEFAULT 0 CHECK (comment_count >= 0),
  next_seq INTEGER NOT NULL DEFAULT 1,
  book_version INTEGER NOT NULL DEFAULT 0,
  last_trade_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_markets_status_closes ON markets(status, closes_at);
CREATE INDEX idx_markets_category ON markets(category_id, status);
CREATE INDEX idx_markets_volume ON markets(volume_units);
CREATE INDEX idx_markets_created ON markets(created_at);
CREATE INDEX idx_markets_trade ON markets(last_trade_at);

CREATE TABLE market_versions (
  market_id TEXT NOT NULL REFERENCES markets(id),
  version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (market_id, version)
);

CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  market_id TEXT NOT NULL REFERENCES markets(id),
  outcome TEXT NOT NULL CHECK (outcome IN ('YES', 'NO')),
  side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
  kind TEXT NOT NULL CHECK (kind IN ('LIMIT', 'MARKET')),
  price INTEGER NOT NULL CHECK (price BETWEEN 1 AND 99),
  yes_price INTEGER NOT NULL CHECK (yes_price BETWEEN 1 AND 99),
  book_side TEXT NOT NULL CHECK (book_side IN ('BID', 'ASK')),
  shares INTEGER NOT NULL CHECK (shares > 0),
  filled_shares INTEGER NOT NULL DEFAULT 0 CHECK (filled_shares >= 0 AND filled_shares <= shares),
  reserved_units INTEGER NOT NULL DEFAULT 0 CHECK (reserved_units >= 0),
  reserved_shares INTEGER NOT NULL DEFAULT 0 CHECK (reserved_shares >= 0),
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'PARTIAL', 'FILLED', 'CANCELLED', 'EXPIRED')),
  seq INTEGER NOT NULL,
  expires_at INTEGER,
  cancel_reason TEXT,
  idempotency_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  closed_at INTEGER,
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX idx_orders_book ON orders(market_id, book_side, status, yes_price, seq);
CREATE INDEX idx_orders_user ON orders(user_id, created_at);
CREATE INDEX idx_orders_market_status ON orders(market_id, status);

CREATE TABLE trades (
  id TEXT PRIMARY KEY,
  market_id TEXT NOT NULL REFERENCES markets(id),
  taker_order_id TEXT NOT NULL REFERENCES orders(id),
  maker_order_id TEXT NOT NULL REFERENCES orders(id),
  taker_user_id TEXT NOT NULL REFERENCES users(id),
  maker_user_id TEXT NOT NULL REFERENCES users(id),
  yes_price INTEGER NOT NULL CHECK (yes_price BETWEEN 1 AND 99),
  shares INTEGER NOT NULL CHECK (shares > 0),
  pair_type TEXT NOT NULL CHECK (pair_type IN ('TRANSFER', 'MINT', 'BURN')),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_trades_market ON trades(market_id, created_at);
CREATE INDEX idx_trades_taker ON trades(taker_user_id, created_at);
CREATE INDEX idx_trades_maker ON trades(maker_user_id, created_at);

CREATE TABLE price_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  market_id TEXT NOT NULL REFERENCES markets(id),
  yes_price INTEGER NOT NULL CHECK (yes_price BETWEEN 1 AND 99),
  no_price INTEGER NOT NULL CHECK (no_price BETWEEN 1 AND 99),
  volume_units INTEGER NOT NULL CHECK (volume_units >= 0),
  trade_id TEXT NOT NULL REFERENCES trades(id),
  created_at INTEGER NOT NULL,
  CHECK (yes_price + no_price = 100)
);
CREATE INDEX idx_price_history_market ON price_history(market_id, created_at);

CREATE TABLE positions (
  user_id TEXT NOT NULL REFERENCES users(id),
  market_id TEXT NOT NULL REFERENCES markets(id),
  outcome TEXT NOT NULL CHECK (outcome IN ('YES', 'NO')),
  shares INTEGER NOT NULL DEFAULT 0 CHECK (shares >= 0),
  reserved_shares INTEGER NOT NULL DEFAULT 0 CHECK (reserved_shares >= 0 AND reserved_shares <= shares),
  cost_units INTEGER NOT NULL DEFAULT 0 CHECK (cost_units >= 0),
  realized_units INTEGER NOT NULL DEFAULT 0,
  settled_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, market_id, outcome)
);
CREATE INDEX idx_positions_market ON positions(market_id);

CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  market_id TEXT NOT NULL REFERENCES markets(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  parent_id TEXT REFERENCES comments(id),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  status TEXT NOT NULL DEFAULT 'VISIBLE' CHECK (status IN ('VISIBLE', 'HIDDEN', 'REMOVED')),
  like_count INTEGER NOT NULL DEFAULT 0 CHECK (like_count >= 0),
  reply_count INTEGER NOT NULL DEFAULT 0 CHECK (reply_count >= 0),
  report_count INTEGER NOT NULL DEFAULT 0 CHECK (report_count >= 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_comments_market_new ON comments(market_id, parent_id, created_at);
CREATE INDEX idx_comments_market_top ON comments(market_id, like_count, created_at);
CREATE INDEX idx_comments_user ON comments(user_id, created_at);

CREATE TABLE comment_likes (
  comment_id TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (comment_id, user_id)
);

CREATE TABLE comment_reports (
  id TEXT PRIMARY KEY,
  comment_id TEXT NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  reporter_id TEXT NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 3 AND 500),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACTIONED', 'DISMISSED')),
  handled_by TEXT,
  handled_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (comment_id, reporter_id)
);
CREATE INDEX idx_comment_reports_status ON comment_reports(status, created_at);

CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  link TEXT,
  read_at INTEGER,
  email_status TEXT CHECK (email_status IS NULL OR email_status IN ('SENT', 'FAILED', 'SKIPPED')),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_notifications_user ON notifications(user_id, read_at, created_at);

CREATE TABLE settlements (
  id TEXT PRIMARY KEY,
  market_id TEXT NOT NULL UNIQUE REFERENCES markets(id),
  outcome TEXT NOT NULL CHECK (outcome IN ('YES', 'NO', 'CANCELLED')),
  status TEXT NOT NULL CHECK (status IN ('IN_PROGRESS', 'COMPLETED')),
  total_payout_units INTEGER NOT NULL DEFAULT 0 CHECK (total_payout_units >= 0),
  positions_settled INTEGER NOT NULL DEFAULT 0 CHECK (positions_settled >= 0),
  performed_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  completed_at INTEGER
);

CREATE TABLE resolutions (
  id TEXT PRIMARY KEY,
  market_id TEXT NOT NULL REFERENCES markets(id),
  outcome TEXT NOT NULL CHECK (outcome IN ('YES', 'NO', 'CANCELLED')),
  explanation TEXT NOT NULL CHECK (length(explanation) BETWEEN 10 AND 5000),
  evidence_url TEXT,
  evidence_media_id TEXT,
  admin_user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_resolutions_market ON resolutions(market_id, created_at);

CREATE TABLE disputes (
  id TEXT PRIMARY KEY,
  market_id TEXT NOT NULL REFERENCES markets(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL CHECK (length(reason) BETWEEN 10 AND 2000),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'UPHELD', 'DISMISSED')),
  handled_by TEXT,
  handled_at INTEGER,
  note TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (market_id, user_id)
);

CREATE TABLE promo_rewards (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id),
  amount_units INTEGER NOT NULL CHECK (amount_units > 0),
  ledger_id TEXT NOT NULL,
  expires_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE platform_settings (
  key TEXT PRIMARY KEY CHECK (
    key NOT LIKE '%secret%' AND key NOT LIKE '%token%' AND key NOT LIKE '%password%'
    AND key NOT LIKE '%api_key%' AND key NOT LIKE '%credential%'
  ),
  value TEXT NOT NULL,
  value_type TEXT NOT NULL CHECK (value_type IN ('bool', 'int', 'string')),
  updated_by TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE admin_users (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('superadmin', 'admin', 'moderator')),
  created_by TEXT,
  created_at INTEGER NOT NULL,
  disabled_at INTEGER
);

CREATE TABLE admin_permissions (
  user_id TEXT NOT NULL REFERENCES admin_users(user_id),
  permission TEXT NOT NULL,
  granted_by TEXT,
  granted_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, permission)
);

CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  before_json TEXT,
  after_json TEXT,
  reason TEXT,
  ip TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_audit_entity ON audit_logs(entity_type, entity_id, created_at);
CREATE INDEX idx_audit_actor ON audit_logs(actor_user_id, created_at);

CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'audit log is append-only');
END;

CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'audit log is append-only');
END;

CREATE TABLE announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 3 AND 140),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 5000),
  created_by TEXT NOT NULL,
  published_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE media_assets (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('avatar', 'market_image', 'market_banner', 'comment_attachment', 'payment_evidence')),
  r2_key TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'private')),
  created_at INTEGER NOT NULL
);

CREATE TABLE payment_methods (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  kind TEXT NOT NULL CHECK (kind IN ('FUNDING', 'PAYOUT')),
  instructions TEXT NOT NULL DEFAULT '' CHECK (length(instructions) <= 2000),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  min_units INTEGER NOT NULL DEFAULT 100 CHECK (min_units > 0),
  max_units INTEGER NOT NULL CHECK (max_units >= min_units),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE funding_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  method_id TEXT NOT NULL REFERENCES payment_methods(id),
  amount_units INTEGER NOT NULL CHECK (amount_units > 0),
  payment_reference TEXT NOT NULL CHECK (length(payment_reference) BETWEEN 3 AND 120),
  evidence_media_id TEXT REFERENCES media_assets(id),
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  review_reason TEXT,
  reviewed_by TEXT,
  reviewed_at INTEGER,
  ledger_id TEXT,
  idempotency_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX idx_funding_status ON funding_requests(status, created_at);

CREATE TABLE withdrawal_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  method_id TEXT NOT NULL REFERENCES payment_methods(id),
  amount_units INTEGER NOT NULL CHECK (amount_units > 0),
  payout_details_ciphertext TEXT NOT NULL,
  payout_details_iv TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'PROCESSING', 'PAID', 'REJECTED')),
  reserve_ledger_id TEXT NOT NULL,
  release_ledger_id TEXT,
  debit_ledger_id TEXT,
  payout_reference TEXT,
  review_reason TEXT,
  reviewed_by TEXT,
  reviewed_at INTEGER,
  paid_at INTEGER,
  idempotency_key TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX idx_withdrawal_status ON withdrawal_requests(status, created_at);

CREATE TABLE payment_ledger (
  id TEXT PRIMARY KEY,
  direction TEXT NOT NULL CHECK (direction IN ('IN', 'OUT')),
  kind TEXT NOT NULL CHECK (kind IN ('FUNDING', 'WITHDRAWAL')),
  reference_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  amount_units INTEGER NOT NULL CHECK (amount_units > 0),
  external_reference TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TRIGGER payment_ledger_no_update BEFORE UPDATE ON payment_ledger
BEGIN
  SELECT RAISE(ABORT, 'payment ledger is append-only');
END;

CREATE TRIGGER payment_ledger_no_delete BEFORE DELETE ON payment_ledger
BEGIN
  SELECT RAISE(ABORT, 'payment ledger is append-only');
END;

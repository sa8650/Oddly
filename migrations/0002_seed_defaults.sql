INSERT INTO users (id, public_id, email, password_hash, status, is_public_profile, show_positions, notify_email, trading_restricted, transfers_restricted, promo_eligible, created_at, updated_at)
VALUES ('system', '00000000', 'system@oddly.internal', 'disabled', 'system', 0, 0, 0, 1, 1, 0, 0, 0);

INSERT INTO users (id, public_id, email, password_hash, status, is_public_profile, show_positions, notify_email, trading_restricted, transfers_restricted, promo_eligible, created_at, updated_at)
VALUES ('escrow', '00000001', 'escrow@oddly.internal', 'disabled', 'system', 0, 0, 0, 1, 1, 0, 0, 0);

INSERT INTO balances (user_id, available_units, reserved_units, updated_at) VALUES ('system', 0, 0, 0), ('escrow', 0, 0, 0);

INSERT INTO categories (slug, name, sort_order, enabled, publish_restricted, requires_compliance, created_at, updated_at) VALUES
('politics', 'Politics', 1, 1, 1, 1, 0, 0),
('elections', 'Elections', 2, 1, 1, 1, 0, 0),
('sports', 'Sports', 3, 1, 0, 0, 0, 0),
('cricket', 'Cricket', 4, 1, 0, 0, 0, 0),
('football', 'Football', 5, 1, 0, 0, 0, 0),
('esports', 'Esports', 6, 1, 0, 0, 0, 0),
('entertainment', 'Entertainment', 7, 1, 0, 0, 0, 0),
('movies', 'Movies', 8, 1, 0, 0, 0, 0),
('technology', 'Technology', 9, 1, 0, 0, 0, 0),
('business', 'Business', 10, 1, 0, 0, 0, 0),
('economy', 'Economy', 11, 1, 0, 0, 0, 0),
('science', 'Science', 12, 1, 0, 0, 0, 0),
('social-trends', 'Social trends', 13, 1, 0, 0, 0, 0),
('gaming', 'Gaming', 14, 1, 0, 0, 0, 0),
('culture', 'Culture', 15, 1, 0, 0, 0, 0),
('fun', 'Fun', 16, 1, 0, 0, 0, 0),
('general', 'General', 17, 1, 0, 0, 0, 0),
('other', 'Other', 18, 1, 0, 0, 0, 0);

INSERT INTO platform_settings (key, value, value_type, updated_at) VALUES
('site_name', 'Oddly', 'string', 0),
('default_language', 'en', 'string', 0),
('maintenance_mode', 'false', 'bool', 0),
('registration_enabled', 'true', 'bool', 0),
('email_verification_required', 'true', 'bool', 0),
('signup_reward_enabled', 'true', 'bool', 0),
('signup_reward_credits', '1000', 'int', 0),
('promo_max_credits', '100000', 'int', 0),
('promo_expiry_days', '0', 'int', 0),
('min_account_age_hours', '0', 'int', 0),
('transfers_enabled', 'false', 'bool', 0),
('transfer_min_credits', '1', 'int', 0),
('transfer_max_credits', '50000', 'int', 0),
('min_order_shares', '1', 'int', 0),
('max_order_shares', '100000', 'int', 0),
('max_order_credits', '100000', 'int', 0),
('fee_bps', '0', 'int', 0),
('market_approval_required', 'true', 'bool', 0),
('comments_enabled', 'true', 'bool', 0),
('comment_rate_limit_per_hour', '30', 'int', 0),
('email_provider', 'resend', 'string', 0),
('email_notifications_enabled', 'false', 'bool', 0),
('payout_methods_visible', 'false', 'bool', 0);

INSERT INTO platform_settings (key, value, value_type, updated_at) VALUES
('default_theme', 'system', 'string', 0),
('brand_accent_color', '#3D7BF6', 'string', 0),
('site_logo_url', '', 'string', 0),
('site_announcement', '', 'string', 0)
ON CONFLICT(key) DO NOTHING;

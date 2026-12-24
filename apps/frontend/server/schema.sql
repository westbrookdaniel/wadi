CREATE OR REPLACE FUNCTION wadi_now() RETURNS text LANGUAGE sql AS $$ SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') $$;



        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY NOT NULL,
            email TEXT NOT NULL UNIQUE,
            password_hash TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
        );

        CREATE TABLE IF NOT EXISTS profiles (
            id TEXT PRIMARY KEY NOT NULL,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            avatar_key TEXT NOT NULL DEFAULT 'avatar-1',
            theme_color TEXT,
            created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
            updated_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
            UNIQUE(user_id, name)
        );

        CREATE TABLE IF NOT EXISTS sessions (
            id TEXT PRIMARY KEY NOT NULL,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
            token_hash TEXT NOT NULL UNIQUE,
            created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
            expires_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS addons (
            id TEXT PRIMARY KEY NOT NULL,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            source_url TEXT NOT NULL,
            transport TEXT NOT NULL,
            manifest_json TEXT NOT NULL,
            config_json TEXT,
            installed_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
            updated_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
            UNIQUE(user_id, source_url)
        );

        CREATE TABLE IF NOT EXISTS lists (
            id TEXT PRIMARY KEY NOT NULL,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            profile_id TEXT REFERENCES profiles(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            description TEXT,
            created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
            updated_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
            UNIQUE(user_id, profile_id, name)
        );

        CREATE TABLE IF NOT EXISTS list_items (
            id TEXT PRIMARY KEY NOT NULL,
            list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            profile_id TEXT REFERENCES profiles(id) ON DELETE CASCADE,
            addon_id TEXT,
            media_type TEXT NOT NULL,
            media_id TEXT NOT NULL,
            video_id TEXT,
            title TEXT NOT NULL,
            poster TEXT,
            release_info TEXT,
            meta_json TEXT,
            created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
        );

        CREATE TABLE IF NOT EXISTS watch_states (
            id TEXT PRIMARY KEY NOT NULL,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            profile_id TEXT REFERENCES profiles(id) ON DELETE CASCADE,
            media_type TEXT NOT NULL,
            media_id TEXT NOT NULL,
            video_id TEXT,
            watched INTEGER NOT NULL DEFAULT 0,
            position_seconds INTEGER NOT NULL DEFAULT 0,
            duration_seconds INTEGER,
            created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
            updated_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
        );

        CREATE TABLE IF NOT EXISTS user_settings (
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            profile_id TEXT REFERENCES profiles(id) ON DELETE CASCADE,
            browse_layout_json TEXT NOT NULL DEFAULT '{}',
            playback_prefs_json TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
            updated_at TEXT NOT NULL DEFAULT (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
            PRIMARY KEY (user_id, profile_id)
        );

        CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash);
        CREATE INDEX IF NOT EXISTS idx_profiles_user ON profiles(user_id);
        CREATE INDEX IF NOT EXISTS idx_addons_user ON addons(user_id);
        CREATE INDEX IF NOT EXISTS idx_lists_user ON lists(user_id, profile_id);
        CREATE INDEX IF NOT EXISTS idx_list_items_list ON list_items(list_id);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_list_items_identity
            ON list_items(list_id, media_type, media_id, COALESCE(video_id, ''));
        CREATE INDEX IF NOT EXISTS idx_watch_states_continue
            ON watch_states(user_id, profile_id, watched, position_seconds, updated_at);
        CREATE INDEX IF NOT EXISTS idx_watch_states_history
            ON watch_states(user_id, profile_id, updated_at DESC, id DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_watch_states_identity
            ON watch_states(user_id, profile_id, media_type, media_id, COALESCE(video_id, ''));

ALTER TABLE addons ADD COLUMN IF NOT EXISTS sort_order INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS player_settings (profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE, media_type TEXT NOT NULL DEFAULT '', media_id TEXT NOT NULL DEFAULT '', value TEXT NOT NULL, PRIMARY KEY(profile_id, media_type, media_id));
CREATE TABLE IF NOT EXISTS desktop_codes (code_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL, challenge TEXT NOT NULL, expires_at TEXT NOT NULL);
ALTER TABLE watch_states ADD COLUMN IF NOT EXISTS last_stream_url TEXT;
ALTER TABLE watch_states ADD COLUMN IF NOT EXISTS recommended_stream_url TEXT;
ALTER TABLE watch_states ADD COLUMN IF NOT EXISTS recommended_stream_signature TEXT;
-- Hides a title from Continue Watching without losing its place; the next saved progress clears it.
ALTER TABLE watch_states ADD COLUMN IF NOT EXISTS dismissed_at TEXT;
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS player_prefs_json TEXT NOT NULL DEFAULT '{}';

ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TEXT;
CREATE TABLE IF NOT EXISTS email_verifications (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  sent_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS email_send_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at TEXT NOT NULL
);

-- One row per page that asked to reset a password, so asking elsewhere cannot cancel someone's code.
-- user_id is NULL when no account has that email: the same work is done, and the code can never be used.
CREATE TABLE IF NOT EXISTS password_resets (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);

-- Set only by scripts/set-role.mjs, or for the first account of an empty database. No API route changes it.
ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('member','admin'));

-- Sign-up invites. allowed is a JSON list of emails and @domains, or NULL for anyone with the link.
-- joined counts accounts made. Those accounts are not linked, so they outlive the invite and the admin who made it.
CREATE TABLE IF NOT EXISTS invites (
  id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  profile_id TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  allowed TEXT, max_joins INTEGER, joined INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT wadi_now(), expires_at TEXT,
  CHECK(max_joins IS NULL OR joined<=max_joins)
);
CREATE INDEX IF NOT EXISTS idx_invites_user ON invites(user_id);
-- Not a foreign key: a pending sign-up may name an invite that has since been turned off.
ALTER TABLE email_verifications ADD COLUMN IF NOT EXISTS invite_id TEXT;

-- Provider metadata is account-scoped; watch state is joined per profile at read time.
CREATE TABLE IF NOT EXISTS episode_catalogs (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  addon_id TEXT NOT NULL REFERENCES addons(id) ON DELETE CASCADE,
  media_type TEXT NOT NULL,
  media_id TEXT NOT NULL,
  source_version TEXT NOT NULL,
  episodes_json TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY(user_id, addon_id, media_type, media_id)
);
-- New episodes, per profile: when the list was last opened, and which episodes were cleared from it.
-- Not in user_settings: a row there says that a profile has settings of its own.
CREATE TABLE IF NOT EXISTS new_episodes_opened (
  profile_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  opened_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cleared_episodes (
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  media_id TEXT NOT NULL,
  video_id TEXT NOT NULL,
  cleared_at TEXT NOT NULL,
  PRIMARY KEY(profile_id, media_id, video_id)
);

-- Default for profiles that have not chosen their own (see user_settings.skip_segments_enabled).
ALTER TABLE users ADD COLUMN IF NOT EXISTS introdb_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE users ALTER COLUMN introdb_enabled SET DEFAULT TRUE;

-- Integrations are account-owned and pinned to one explicitly selected profile.
CREATE TABLE IF NOT EXISTS integration_clients (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, redirect_uris TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT wadi_now()
);
CREATE TABLE IF NOT EXISTS integration_grants (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('api_key','oauth')), name TEXT NOT NULL,
  scopes TEXT NOT NULL, client_id TEXT REFERENCES integration_clients(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT wadi_now(), expires_at TEXT NOT NULL, last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_integration_grants_user ON integration_grants(user_id);
CREATE TABLE IF NOT EXISTS integration_tokens (
  token_hash TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES integration_grants(id) ON DELETE CASCADE,
  audience TEXT NOT NULL, expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_integration_tokens_grant ON integration_tokens(grant_id);
CREATE TABLE IF NOT EXISTS integration_codes (
  code_hash TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES integration_grants(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL, challenge TEXT NOT NULL, resource TEXT NOT NULL, expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS integration_refresh_tokens (
  token_hash TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES integration_grants(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL, used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_integration_refresh_grant ON integration_refresh_tokens(grant_id);
CREATE TABLE IF NOT EXISTS integration_rate_limits (
  key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires_at TEXT NOT NULL
);

-- Additive, rerunnable migration for existing installations.
-- Profile playback defaults; empty settings inherit the device defaults.
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS auto_playback_json TEXT NOT NULL DEFAULT '{}';

-- For You picks. What addons say about titles is account-scoped, because it comes
-- from that account's addons; what a viewer did, and what they were shown, is per profile.
CREATE TABLE IF NOT EXISTS title_facts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  media_type TEXT NOT NULL,
  media_id TEXT NOT NULL,
  facts_json TEXT,
  attempted_at TEXT NOT NULL,
  PRIMARY KEY(user_id, media_type, media_id)
);
CREATE TABLE IF NOT EXISTS catalog_snapshots (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  addon_id TEXT NOT NULL REFERENCES addons(id) ON DELETE CASCADE,
  media_type TEXT NOT NULL,
  catalog_id TEXT NOT NULL,
  source_version TEXT NOT NULL,
  items_json TEXT NOT NULL DEFAULT '[]',
  fetched_at TEXT,
  attempted_at TEXT NOT NULL,
  PRIMARY KEY(user_id, addon_id, media_type, catalog_id)
);
CREATE TABLE IF NOT EXISTS profile_picks (
  profile_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  signature TEXT NOT NULL,
  picks_json TEXT NOT NULL,
  pending INTEGER NOT NULL DEFAULT 0,
  refreshed_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS pick_dismissals (
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  media_type TEXT NOT NULL,
  media_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY(profile_id, media_type, media_id)
);

-- Channels: timetables made from titles the profile's addons already offer.
-- kind is 'own' or 'ready'. A ready channel that was kept keeps its ready_key, so it is not made again.
CREATE TABLE IF NOT EXISTS channels (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  ready_key TEXT,
  number INTEGER NOT NULL,
  name TEXT NOT NULL,
  colour TEXT NOT NULL,
  config_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(profile_id, number),
  UNIQUE(profile_id, ready_key)
);
CREATE TABLE IF NOT EXISTS channel_schedules (
  channel_id TEXT PRIMARY KEY REFERENCES channels(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 1,
  schedule_json TEXT NOT NULL
);
-- How long a film or episode really is, once a channel has played it.
CREATE TABLE IF NOT EXISTS measured_lengths (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  media_type TEXT NOT NULL,
  media_id TEXT NOT NULL,
  video_id TEXT NOT NULL,
  seconds INTEGER NOT NULL,
  PRIMARY KEY(user_id, media_type, media_id, video_id)
);

-- Per-profile subtitle style; empty means the device's earlier style still applies.
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS subtitle_style_json TEXT NOT NULL DEFAULT '{}';
-- Per-profile skip buttons; NULL inherits users.introdb_enabled.
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS skip_segments_enabled BOOLEAN;
-- The last real request to an addon that failed; cleared by the next one that works.
ALTER TABLE addons ADD COLUMN IF NOT EXISTS last_failed_at TEXT;
ALTER TABLE addons ADD COLUMN IF NOT EXISTS last_error TEXT;

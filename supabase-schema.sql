-- Video Academy — schéma PostgreSQL Supabase
-- Le serveur crée automatiquement ces tables au démarrage.
CREATE TABLE IF NOT EXISTS users (
 id BIGSERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
 role TEXT NOT NULL DEFAULT 'student', premium INTEGER NOT NULL DEFAULT 0,
 subscription_id TEXT NOT NULL DEFAULT '', subscription_status TEXT NOT NULL DEFAULT 'inactive',
 subscription_period_end BIGINT NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS courses (
 id BIGSERIAL PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL, description TEXT NOT NULL,
 level TEXT NOT NULL DEFAULT 'Débutant', duration TEXT NOT NULL DEFAULT '20 min',
 premium INTEGER NOT NULL DEFAULT 0, video_url TEXT NOT NULL DEFAULT '', lesson_text TEXT NOT NULL DEFAULT '',
 content_json TEXT NOT NULL DEFAULT '', published INTEGER NOT NULL DEFAULT 1, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS premium_codes (
 id BIGSERIAL PRIMARY KEY, code TEXT UNIQUE NOT NULL, label TEXT NOT NULL DEFAULT '',
 max_uses INTEGER NOT NULL DEFAULT 1, uses INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS progress (
 user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 course_id BIGINT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
 completed INTEGER NOT NULL DEFAULT 0, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(user_id,course_id)
);
CREATE TABLE IF NOT EXISTS payments (
 id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 stripe_session_id TEXT UNIQUE, status TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- connect-pg-simple crée automatiquement user_sessions.

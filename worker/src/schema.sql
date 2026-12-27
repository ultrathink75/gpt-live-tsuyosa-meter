-- Worker が最初に使うときに自動で作ります。手で作るときは次のとおりです。
--   npx wrangler d1 execute gpt-live-tsuyosa-meter --remote --file=src/schema.sql -c wrangler.local.jsonc

-- 会話（GPT-Live との 1 回の接続）。state は pending → open → closed
CREATE TABLE IF NOT EXISTS sessions (
  rid TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  day TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending',
  seconds INTEGER NOT NULL DEFAULT 0,
  confirmed INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  openai_session_id TEXT
);
CREATE INDEX IF NOT EXISTS sessions_day ON sessions(day);
CREATE INDEX IF NOT EXISTS sessions_open ON sessions(last_seen) WHERE state <> 'closed';

-- 接続の応答が途中で失われたときに、同じ応答を取り直すための控え（60 秒で失効）
CREATE TABLE IF NOT EXISTS answers (
  rid TEXT PRIMARY KEY,
  expires INTEGER NOT NULL,
  sdp TEXT NOT NULL
);

-- 1 日の回数（scan: 画像の判定、capture: 撮影の保存）
CREATE TABLE IF NOT EXISTS daily_actions (
  day TEXT NOT NULL,
  action TEXT NOT NULL,
  used INTEGER NOT NULL,
  PRIMARY KEY (day, action)
);

-- 撮影した画像。本体は R2 にあり、ここには場所と概要だけを置く
CREATE TABLE IF NOT EXISTS captures (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  taken_at INTEGER NOT NULL,
  object_key TEXT NOT NULL,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  source TEXT NOT NULL,
  reason TEXT NOT NULL,
  power INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS captures_time ON captures(owner, taken_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS captures_power ON captures(owner, power DESC, id DESC);

-- 計測。1 枚の画像に写った被写体ごとに 1 行。
-- mode は測ったもの（power: 戦闘力、tipsy: 酔っ払い度）。値は、power か tipsy のどちらか一方にだけ入る。
-- この 3 列（mode、tipsy、previous_tipsy）がない前の版の表には、Worker が最初に使うときに列だけを足す（database.ts）
CREATE TABLE IF NOT EXISTS readings (
  capture_id TEXT NOT NULL REFERENCES captures(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  subject_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  character_id TEXT,
  change TEXT NOT NULL,
  power INTEGER,
  previous_power INTEGER,
  display_ja TEXT NOT NULL,
  display_en TEXT NOT NULL,
  title_ja TEXT NOT NULL,
  title_en TEXT NOT NULL,
  traits_ja TEXT NOT NULL DEFAULT '',
  traits_en TEXT NOT NULL DEFAULT '',
  previous_ja TEXT,
  previous_en TEXT,
  mode TEXT NOT NULL DEFAULT 'power',
  tipsy INTEGER,
  previous_tipsy INTEGER,
  PRIMARY KEY (capture_id, position)
);
CREATE INDEX IF NOT EXISTS readings_subject ON readings(subject_id);
CREATE INDEX IF NOT EXISTS readings_kind ON readings(kind, capture_id);

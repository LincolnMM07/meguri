-- Meguri の倉庫（事実の倉庫＝2つ目の脳）
-- 仕入れ先（Wikidata・Wikipedia・OSM）から取った情報を、出典と一緒に保管する。
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 出典：どこから、いつ、どの版を取ったか
CREATE TABLE IF NOT EXISTS sources (
  id           SERIAL PRIMARY KEY,
  kind         TEXT NOT NULL,            -- wikidata / wikipedia_ja / wikipedia_en / osm
  url          TEXT NOT NULL UNIQUE,
  revision     BIGINT,                   -- 版の番号。変わったら作り直す
  license      TEXT NOT NULL,            -- CC0 / CC BY-SA 4.0 / ODbL
  retrieved_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- スポット
CREATE TABLE IF NOT EXISTS places (
  id          TEXT PRIMARY KEY,          -- Wikidata の ID（例：Q1013399）
  name_ja     TEXT NOT NULL,
  name_en     TEXT,
  kind        TEXT NOT NULL,             -- shrine / temple / castle / garden / museum / spot
  popularity  INTEGER NOT NULL DEFAULT 0, -- 人気の目安 0〜100：日本語版 Wikipedia で60日に読まれた回数を対数にしたもの（ingest/src/load.ts）
  osm_ref     TEXT,                      -- 例：way/123456
  jawiki      TEXT,
  enwiki      TEXT,
  geom        GEOGRAPHY(Point, 4326) NOT NULL,
  status      TEXT NOT NULL DEFAULT 'active',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS places_geom_idx ON places USING GIST (geom);
CREATE INDEX IF NOT EXISTS places_name_ja_trgm ON places USING GIN (name_ja gin_trgm_ops);
CREATE INDEX IF NOT EXISTS places_name_en_trgm ON places USING GIN (name_en gin_trgm_ops);
-- 別名（Wikidata の aliases と日本語版 Wikipedia の記事名。「|」でつなぐ）。検索だけに使う。例：大坂城 → 大阪城
ALTER TABLE places ADD COLUMN IF NOT EXISTS aliases TEXT;
-- どの都道府県の名所か（取り込んだ地域。検索の候補で、同じ名前の名所を見分けるため）
ALTER TABLE places ADD COLUMN IF NOT EXISTS pref_ja TEXT;
ALTER TABLE places ADD COLUMN IF NOT EXISTS pref_en TEXT;
CREATE INDEX IF NOT EXISTS places_aliases_trgm ON places USING GIN (aliases gin_trgm_ops);

-- 事実：1件ずつ、出典と一緒に
CREATE TABLE IF NOT EXISTS facts (
  id            SERIAL PRIMARY KEY,
  place_id      TEXT NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  prop          TEXT NOT NULL,           -- founded / founder / heritage / deity / style / part_of / type
  value         TEXT NOT NULL,           -- 年（例：1601）か、項目の ID（例：Q171977）
  label_ja      TEXT,
  label_en      TEXT,
  has_reference BOOLEAN NOT NULL DEFAULT false, -- Wikidata 側に出典が付いているか
  source_id     INTEGER NOT NULL REFERENCES sources(id),
  status        TEXT NOT NULL DEFAULT 'active', -- active / hidden（報告があったら hidden）
  UNIQUE (place_id, prop, value)
);

-- 解説：事実から作った文章（①土台＝型にはめた文、②AIの書き直し）
CREATE TABLE IF NOT EXISTS texts (
  place_id   TEXT NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  lang       TEXT NOT NULL,              -- ja / en
  layer      TEXT NOT NULL,              -- template / ai
  body       TEXT NOT NULL,
  fact_ids   INTEGER[] NOT NULL DEFAULT '{}',
  status     TEXT NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (place_id, lang, layer)
);

-- スタンプ（チェックインの記録）。ログインは後で。今は端末ごとの ID で記録する
CREATE TABLE IF NOT EXISTS stamps (
  id         SERIAL PRIMARY KEY,
  device_id  TEXT NOT NULL,
  place_id   TEXT NOT NULL REFERENCES places(id),
  geom       GEOGRAPHY(Point, 4326) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (device_id, place_id)
);

-- 「間違いを報告」の記録
CREATE TABLE IF NOT EXISTS reports (
  id         SERIAL PRIMARY KEY,
  place_id   TEXT NOT NULL REFERENCES places(id),
  lang       TEXT,
  reason     TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 行レベルのセキュリティ（RLS）。ポリシーは作らない＝持ち主（API が使う postgres）以外は読み書きできない。
-- Supabase の公開 API（anon キー）から、テーブルが見えないようにするため。ローカルでは影響なし
ALTER TABLE sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE places  ENABLE ROW LEVEL SECURITY;
ALTER TABLE facts   ENABLE ROW LEVEL SECURITY;
ALTER TABLE texts   ENABLE ROW LEVEL SECURITY;
ALTER TABLE stamps  ENABLE ROW LEVEL SECURITY;
ALTER TABLE reports ENABLE ROW LEVEL SECURITY;

-- ユーザーが登録した聖地（現地にいる人だけが登録できる）。ほかのサイトのデータは入れない
-- places とはつながない（倉庫の入れ直しで消えないように）
CREATE TABLE IF NOT EXISTS user_spots (
  id         SERIAL PRIMARY KEY,
  work_key   TEXT NOT NULL,          -- 作品（seichi_works.json の k）
  work_name  TEXT NOT NULL,
  name       TEXT NOT NULL,          -- 場所の名前（40字まで）
  episode    TEXT,                   -- 何話・何巻（任意、20字まで）
  geom       GEOGRAPHY(Point, 4326) NOT NULL,  -- 登録した人の現在地
  device_id  TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'active',   -- active / hidden
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS user_spots_geom ON user_spots USING GIST (geom);
CREATE INDEX IF NOT EXISTS user_spots_device ON user_spots (device_id, created_at);
-- 「ここだった」「違った」（現地 100m 以内でだけ。1台につき1回）
CREATE TABLE IF NOT EXISTS user_spot_votes (
  id         SERIAL PRIMARY KEY,
  spot_id    INT NOT NULL REFERENCES user_spots(id) ON DELETE CASCADE,
  device_id  TEXT NOT NULL,
  vote       TEXT NOT NULL,          -- here / not
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (spot_id, device_id)
);
-- 報告（1件で、すぐ隠す）
CREATE TABLE IF NOT EXISTS user_spot_reports (
  id         SERIAL PRIMARY KEY,
  spot_id    INT NOT NULL REFERENCES user_spots(id) ON DELETE CASCADE,
  reason     TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE user_spots        ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_spot_votes   ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_spot_reports ENABLE ROW LEVEL SECURITY;
-- 出典が Wikidata の作品の舞台も、同じ表に入れる（source='wikidata'）。ユーザーの登録は source='user'
ALTER TABLE user_spots ADD COLUMN IF NOT EXISTS source    TEXT NOT NULL DEFAULT 'user';
ALTER TABLE user_spots ADD COLUMN IF NOT EXISTS place_qid TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS user_spots_wd ON user_spots (work_key, place_qid) WHERE source = 'wikidata';

-- 駅・バス停（OpenStreetMap の地図ファイルから。ingest/scripts/pbf_stops.py → ingest/src/stops.ts）
-- 作品の舞台をめぐるルートで「近くの駅・バス停から歩く」を選ぶために使う
CREATE TABLE IF NOT EXISTS stops (
  id       SERIAL PRIMARY KEY,
  kind     TEXT NOT NULL,                 -- station / bus
  name     TEXT NOT NULL,
  name_en  TEXT,
  geom     GEOGRAPHY(Point, 4326) NOT NULL
);
CREATE INDEX IF NOT EXISTS stops_geom ON stops USING GIST (geom);
ALTER TABLE stops ENABLE ROW LEVEL SECURITY;

-- カフェ・レストラン（OpenStreetMap の地図ファイルから。ingest/scripts/pbf_food.py → ingest/src/food.ts）
-- ルートの近くの一覧に出し、名所と同じようにルートへ追加できるようにする
CREATE TABLE IF NOT EXISTS food (
  id       SERIAL PRIMARY KEY,
  kind     TEXT NOT NULL,                 -- cafe / restaurant
  name     TEXT NOT NULL,
  name_en  TEXT,
  cuisine  TEXT,                          -- OpenStreetMap の cuisine（例：ramen;japanese）
  geom     GEOGRAPHY(Point, 4326) NOT NULL
);
CREATE INDEX IF NOT EXISTS food_geom ON food USING GIST (geom);
ALTER TABLE food ENABLE ROW LEVEL SECURITY;

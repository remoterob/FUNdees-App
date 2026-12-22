-- ============================================================
-- SNAPPA SLAYER — competition module (schema + seed)
-- ============================================================
-- Run once in Supabase → SQL Editor. Safe to re-run (idempotent).
-- Needs is_admin() and update_updated_at() from supabase-schema.sql.
--
-- Separate from the sc_* tables because Spear & Cook allows only one active
-- competition at a time.
--
-- Scores are NOT stored. They are worked out from the settings below each
-- time, so changing a setting re-scores every catch.
-- Catch locations are private, so members have no direct read access to
-- ss_catches: everything goes through netlify/functions/ss-snapper.js.
-- ============================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE IF NOT EXISTS ss_competitions (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name             TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','archived')),
  entries_open     BOOLEAN NOT NULL DEFAULT false,  -- organisers' on/off switch, on top of the dates
  practice_open    BOOLEAN NOT NULL DEFAULT false,  -- allow practice entries before date_start
  date_start       DATE NOT NULL,                   -- first and last day, NZ time, inclusive
  date_end         DATE NOT NULL,
  rules_text       TEXT NOT NULL DEFAULT '',
  prizes_text      TEXT NOT NULL DEFAULT '',        -- blank = 'to be announced'
  -- Scoring: weight_kg × points_per_kg ÷ (1 + distance_km ÷ half_distance_km)
  centre_name      TEXT NOT NULL DEFAULT 'the PumpHouse, Lake Pupuke',
  centre_lat       DOUBLE PRECISION NOT NULL DEFAULT -36.78545,
  centre_lng       DOUBLE PRECISION NOT NULL DEFAULT 174.76779,
  points_per_kg    NUMERIC NOT NULL DEFAULT 10 CHECK (points_per_kg > 0),
  half_distance_km NUMERIC NOT NULL DEFAULT 10 CHECK (half_distance_km > 0),
  count_best       INTEGER NOT NULL DEFAULT 1 CHECK (count_best >= 0),  -- 0 = all fish count
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (date_end >= date_start)
);

-- Only one active competition at a time.
CREATE UNIQUE INDEX IF NOT EXISTS ss_competitions_one_active
  ON ss_competitions (status) WHERE status = 'active';

DROP TRIGGER IF EXISTS ss_competitions_updated_at ON ss_competitions;
CREATE TRIGGER ss_competitions_updated_at
  BEFORE UPDATE ON ss_competitions
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TABLE IF NOT EXISTS ss_catches (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  competition_id UUID NOT NULL REFERENCES ss_competitions(id) ON DELETE CASCADE,
  member_id      UUID NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  weight_g       INTEGER NOT NULL CHECK (weight_g > 0),
  lat            DOUBLE PRECISION NOT NULL,
  lng            DOUBLE PRECISION NOT NULL,
  photo_url      TEXT NOT NULL,
  practice       BOOLEAN NOT NULL DEFAULT false,  -- entered before the comp: never counts
  deleted        BOOLEAN NOT NULL DEFAULT false,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ss_catches_comp ON ss_catches(competition_id);

ALTER TABLE ss_competitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE ss_catches      ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ss_comp_admin    ON ss_competitions;
DROP POLICY IF EXISTS ss_catches_admin ON ss_catches;
CREATE POLICY ss_comp_admin    ON ss_competitions FOR ALL USING (is_admin());
CREATE POLICY ss_catches_admin ON ss_catches      FOR ALL USING (is_admin());

-- Starts as a draft: only admins can see it until it is made active.
INSERT INTO ss_competitions (name, date_start, date_end, rules_text)
SELECT 'FUNdees Snappa Slayer', '2027-02-01', '2027-04-30',
'1. Snapper only, speared on breath hold. No tanks or any other underwater breathing gear.
2. Your snapper must be legally caught: legal size, within the daily limit, and not from a marine reserve or high protection area. Those are marked in red on the map, and a fish from inside one can''t be entered.
3. It must be speared between the comp dates above.
4. Weigh it whole, not gutted or gilled, and add a photo.
5. Enter the spot where you speared it. Your location will not be shared. Only you and the comp admins can see the spot itself.
6. You need an active FUNdees membership to enter. Anyone can view the leaderboards without signing in, so your name, photo, weight, score and distance from the PumpHouse are public.'
WHERE NOT EXISTS (SELECT 1 FROM ss_competitions);

-- Link to the official structure PDF on the operator's site for each
-- tournament. Populated from the community-maintained SpaceyFCB Vegas
-- summer schedule by scripts/backfill/backfill_structure_urls.js.
-- Surfaced as a "Structure (PDF)" button on /tournament/<slug>.

ALTER TABLE tournaments ADD COLUMN structure_url TEXT;

COMMENT ON COLUMN tournaments.structure_url IS
  'Link to the official structure PDF on the operator''s site. Populated from the community-maintained SpaceyFCB Vegas summer schedule.';

-- Re-entry rule as published by the operator, e.g. "Unlimited", "2", "1/flight".
-- Populated from the SpaceyFCB community schedule alongside structure_url.

ALTER TABLE tournaments ADD COLUMN reentries_allowed TEXT;

COMMENT ON COLUMN tournaments.reentries_allowed IS
  'Re-entry rule as published, e.g. "Unlimited", "2", "1/flight". Populated from the SpaceyFCB community schedule. Notation: UL = unlimited, x = x re-entries, x/fl = x per flight.';

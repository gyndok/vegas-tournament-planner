-- Rake as a fraction of buy-in. The single most important value metric for
-- serious tournament players. Populated from the wizardofviz community
-- schedule (https://wizardofviz.github.io/summer_vegas_poker/).

ALTER TABLE tournaments ADD COLUMN rake_pct NUMERIC(5,4);

COMMENT ON COLUMN tournaments.rake_pct IS
  'Rake as a fraction of buy-in (e.g. 0.1700 = 17%). Populated from the wizardofviz community schedule. Surfaced on /tournament/<slug> and as a filter on /browse.';

CREATE INDEX idx_tournaments_rake_pct ON tournaments(rake_pct) WHERE rake_pct IS NOT NULL;

-- PERF — Cut D1 rows read by the heaviest aggregate queries.
--
-- D1 bills (and rate-limits) by rows read, and a COUNT over a covering index
-- still reads every index entry. In the 30 days to 2026-12-15, aggregates over
-- character_attributes (~3.9M rows) accounted for ~1.5B of guess-db's ~1.58B
-- rows read. The code changes that ship with this migration read
-- characters.attribute_count (kept current by the trg_attr_count_* triggers)
-- instead of counting character_attributes, and lean on the small partial
-- indexes below for the counts that have no counter.
--
-- Every index here is partial or replaces an existing one, so extra write
-- cost is limited to the rows each one covers.

-- Rows with a NULL value (~75k of 3.9M). Lets "total attribute rows" be
-- computed as SUM(characters.attribute_count) + COUNT(value IS NULL)
-- without scanning the table.
CREATE INDEX IF NOT EXISTS idx_char_attrs_null_value
  ON character_attributes(value)
  WHERE value IS NULL;

-- Rows that carry evidence (~790k of 3.9M). Covers the two evidence counts
-- on /api/admin/data-quality. The WHERE terms must match the queries'
-- terms exactly for SQLite to pick this index.
CREATE INDEX IF NOT EXISTS idx_char_attrs_evidence
  ON character_attributes(attribute_key, value)
  WHERE evidence IS NOT NULL AND TRIM(evidence) <> '';

-- Per-character agreement lookups (GROUP BY character_id) previously walked
-- idx_char_attrs_character and read every row, because the old partial index
-- led with agreement_score. Leading with character_id serves both the
-- per-character GROUP BY and the global AVG/COUNT as a covering scan of only
-- the non-NULL rows.
DROP INDEX IF EXISTS idx_character_attributes_agreement;
CREATE INDEX IF NOT EXISTS idx_character_attributes_agreement
  ON character_attributes(character_id, agreement_score)
  WHERE agreement_score IS NOT NULL;

-- Admin character list: ORDER BY popularity DESC, name ASC LIMIT/OFFSET
-- needed a temp B-tree over all ~54k characters on every page. A composite
-- index lets it stop after OFFSET + LIMIT rows. Its prefix still serves
-- every query that orders by popularity alone, so the old index goes.
CREATE INDEX IF NOT EXISTS idx_characters_popularity_name
  ON characters(popularity DESC, name ASC);
DROP INDEX IF EXISTS idx_characters_popularity;

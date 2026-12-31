import { d1Query } from '../../_helpers'

/** How many characters a player can choose from. */
export const MAX_CANDIDATES = 5

export interface RevealCandidate {
  id: string
  name: string
  category: string
  imageUrl: string | null
}

const CANDIDATE_COLUMNS = 'c.id, c.name, c.category, c.image_url AS imageUrl'

/** The full-text query for names with all these words, the last one possibly unfinished. */
export function toNameQuery(text: string): string | null {
  const words = text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word))
  if (words.length === 0) return null
  // In quotes, so that nothing the player types counts as search syntax
  return `${words.map((word) => `"${word.replaceAll('"', '""')}"`).join(' ')}*`
}

/**
 * The characters a typed name can mean. The same name is often in the catalog more than once, so
 * even an exact name can give several. `exact` says that every candidate has exactly this name.
 */
export async function findCandidates(
  db: D1Database,
  name: string,
): Promise<{ exact: boolean; candidates: RevealCandidate[] }> {
  const sameName = await d1Query<RevealCandidate>(
    db,
    `SELECT ${CANDIDATE_COLUMNS} FROM characters c WHERE LOWER(c.name) = LOWER(?)
     ORDER BY c.popularity DESC, c.id LIMIT ?`,
    [name, MAX_CANDIDATES],
  )
  if (sameName.length > 0) return { exact: true, candidates: sameName }

  const query = toNameQuery(name)
  if (!query) return { exact: false, candidates: [] }

  const similar = await d1Query<RevealCandidate>(
    db,
    `SELECT ${CANDIDATE_COLUMNS} FROM characters_fts f JOIN characters c ON c.rowid = f.rowid
     WHERE characters_fts MATCH ? ORDER BY c.popularity DESC, LENGTH(c.name), c.id LIMIT ?`,
    [query, MAX_CANDIDATES],
  )
  return { exact: false, candidates: similar }
}

/**
 * Pure planning and SQL generation for the production → preview content sync.
 *
 * Kept free of I/O so the diffing rules can be unit tested; the wrangler calls
 * live in `./run.ts`.
 */

export type SqlValue = string | number | null
export type Row = Record<string, SqlValue>

/** Keep statements well under D1's 100 KB limit. */
const MAX_STATEMENT_BYTES = 50_000

export function sqlLiteral(value: SqlValue): string {
  if (value === null) return 'NULL'
  if (typeof value === 'number') return String(value)
  return `'${value.replace(/'/g, "''")}'`
}

export function rowKey(row: Row, keyColumns: string[]): string {
  return JSON.stringify(keyColumns.map((column) => row[column]))
}

function sameRow(a: Row, b: Row, columns: string[]): boolean {
  return columns.every((column) => a[column] === b[column])
}

export interface RowDiff {
  /** Production rows that are missing from preview or differ there. */
  upserts: Row[]
  /** Preview rows with no production counterpart. */
  removals: Row[]
}

export function diffRows(source: Row[], target: Row[], keyColumns: string[]): RowDiff {
  const targetByKey = new Map(target.map((row) => [rowKey(row, keyColumns), row]))
  const upserts: Row[] = []
  for (const row of source) {
    const key = rowKey(row, keyColumns)
    const existing = targetByKey.get(key)
    if (!existing || !sameRow(row, existing, Object.keys(row))) upserts.push(row)
    targetByKey.delete(key)
  }
  return { upserts, removals: [...targetByKey.values()] }
}

/** What the sync needs to know about a character to decide whether to copy it. */
export interface CharacterSummary {
  id: string
  popularity: number
  attributeCount: number
  /** Digest of every column, including the denormalised attributes_json. */
  digest: string
}

export interface CharacterPlan {
  /** Character ids to copy in this run, most popular first. */
  copy: string[]
  /** Changed characters left for the next run because of the row limit. */
  deferred: number
  /** Preview characters that no longer exist in production. */
  remove: string[]
}

/**
 * Choose changed characters, most popular first, until the attribute-row limit.
 * Games draw from the most popular characters, so those matter most in preview.
 */
export function planCharacters(
  source: CharacterSummary[],
  target: CharacterSummary[],
  maxAttributeRows: number
): CharacterPlan {
  const targetById = new Map(target.map((c) => [c.id, c.digest]))
  const sourceIds = new Set(source.map((c) => c.id))
  const changed = source
    .filter((c) => targetById.get(c.id) !== c.digest)
    .sort((a, b) => b.popularity - a.popularity || (a.id < b.id ? -1 : 1))

  const copy: string[] = []
  let rows = 0
  for (const character of changed) {
    rows += character.attributeCount
    if (rows > maxAttributeRows) break
    copy.push(character.id)
  }
  return {
    copy,
    deferred: changed.length - copy.length,
    remove: target.filter((c) => !sourceIds.has(c.id)).map((c) => c.id),
  }
}

export function chunk<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size))
  return chunks
}

/** Multi-row upserts that update in place, so foreign keys and rowids survive. */
export function upsertStatements(table: string, rows: Row[], keyColumns: string[]): string[] {
  if (rows.length === 0) return []
  const columns = Object.keys(rows[0]!)
  const updates = columns
    .filter((column) => !keyColumns.includes(column))
    .map((column) => `${column} = excluded.${column}`)
  const head = `INSERT INTO ${table} (${columns.join(', ')}) VALUES\n`
  const tail = `\nON CONFLICT(${keyColumns.join(', ')}) DO UPDATE SET ${updates.join(', ')};`

  const statements: string[] = []
  let tuples: string[] = []
  let bytes = 0
  const flush = () => {
    if (tuples.length > 0) statements.push(head + tuples.join(',\n') + tail)
    tuples = []
    bytes = 0
  }
  for (const row of rows) {
    const tuple = `(${columns.map((column) => sqlLiteral(row[column] ?? null)).join(', ')})`
    const size = Buffer.byteLength(tuple)
    if (bytes + size > MAX_STATEMENT_BYTES) flush()
    tuples.push(tuple)
    bytes += size
  }
  flush()
  return statements
}

export function deleteStatements(table: string, rows: Row[], keyColumns: string[]): string[] {
  return rows.map((row) => {
    const where = keyColumns.map((column) => `${column} = ${sqlLiteral(row[column] ?? null)}`)
    return `DELETE FROM ${table} WHERE ${where.join(' AND ')};`
  })
}

export interface Trigger {
  name: string
  sql: string
}

/**
 * Wrap statements so the per-attribute triggers do not fire.
 *
 * Those triggers rewrite the parent character (and its search entry) once per
 * attribute row. The sync copies the finished attribute_count and
 * attributes_json from production, so that work would only multiply writes.
 */
export function withoutTriggers(triggers: Trigger[], statements: string[]): string[] {
  return [
    ...triggers.map((trigger) => `DROP TRIGGER IF EXISTS ${trigger.name};`),
    ...statements,
    ...triggers.map((trigger) => `${trigger.sql};`),
  ]
}

/**
 * Bring preview's game content in line with production by copying only what differs.
 *
 * Synced:  attribute_definitions, questions, characters, character_attributes
 * Skipped: everything else (game stats, sessions, caches, search index)
 *
 * Production is only read, in small pages. This avoids `wrangler d1 export`,
 * which blocks every other request to the database while it runs.
 *
 * A character counts as changed when any of its columns differ, including
 * attributes_json. A change to only an attribute's confidence or evidence is
 * not noticed until the character changes in another way.
 *
 * Usage:
 *   pnpm db:clone-to-preview --dry-run                  # report, write nothing
 *   pnpm db:clone-to-preview                            # apply to preview
 *   pnpm db:clone-to-preview --max-attribute-rows 50000 # smaller batch
 *   pnpm db:clone-to-preview --local <dir>              # both databases under <dir>
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  chunk,
  deleteStatements,
  diffRows,
  planCharacters,
  sqlLiteral,
  upsertStatements,
  withoutTriggers,
  type CharacterSummary,
  type Row,
  type Trigger,
} from './plan.js'

const PRODUCTION = { name: 'guess-db', env: 'production' }
const PREVIEW = { name: 'guess-db-preview', env: 'preview' }
type Database = typeof PRODUCTION

const TABLES = ['attribute_definitions', 'questions', 'characters', 'character_attributes']
const CHARACTER_PAGE = 5000
/** Characters per attribute query: about 20k rows at 190 attributes each. */
const ATTRIBUTE_BATCH = 100
/**
 * Bounds the D1 writes of one run; the rest is picked up by the next run.
 * Counts rows that differ, and is checked between batches, so a run can go over
 * by up to one batch.
 */
const DEFAULT_MAX_ATTRIBUTE_ROWS = 250_000

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? undefined : process.argv[index + 1]
}

const DRY_RUN = process.argv.includes('--dry-run')
const LOCAL_DIR = arg('local')
const MAX_ATTRIBUTE_ROWS = Number(arg('max-attribute-rows') ?? DEFAULT_MAX_ATTRIBUTE_ROWS)
if (!Number.isInteger(MAX_ATTRIBUTE_ROWS) || MAX_ATTRIBUTE_ROWS <= 0) {
  console.error('--max-attribute-rows must be a positive whole number')
  process.exit(1)
}

// ── D1 access ─────────────────────────────────────────────────────────────────

function wrangler(database: Database, args: string[]): string {
  const target = LOCAL_DIR ? ['--local', '--persist-to', LOCAL_DIR] : ['--remote']
  return execFileSync(
    'npx',
    ['wrangler', 'd1', 'execute', database.name, '--env', database.env, ...target, '--yes', ...args],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 512 * 1024 * 1024 }
  )
}

function query(database: Database, sql: string): Row[] {
  const parsed = JSON.parse(wrangler(database, ['--json', '--command', sql])) as Array<{
    results?: Row[]
  }>
  return parsed[0]?.results ?? []
}

// ── Reads ─────────────────────────────────────────────────────────────────────

function assertSameColumns(): void {
  for (const table of TABLES) {
    const sql = `SELECT name FROM pragma_table_info('${table}') ORDER BY name`
    const [source, target] = [PRODUCTION, PREVIEW].map((db) =>
      query(db, sql).map((row) => row['name']).join(', ')
    )
    if (source !== target) {
      throw new Error(
        `${table} has different columns in production and preview. Apply migrations first.\n` +
          `  production: ${source}\n  preview:    ${target}`
      )
    }
  }
}

function loadCharacterSummaries(database: Database): CharacterSummary[] {
  const summaries: CharacterSummary[] = []
  let after = ''
  for (;;) {
    const page = query(
      database,
      `SELECT * FROM characters WHERE id > ${sqlLiteral(after)} ORDER BY id LIMIT ${CHARACTER_PAGE}`
    )
    for (const row of page) {
      const columns = Object.keys(row).sort()
      summaries.push({
        id: String(row['id']),
        popularity: Number(row['popularity'] ?? 0),
        digest: createHash('sha256')
          .update(JSON.stringify(columns.map((column) => row[column])))
          .digest('base64'),
      })
    }
    if (page.length < CHARACTER_PAGE) return summaries
    after = summaries[summaries.length - 1]!.id
  }
}

/** Triggers on character_attributes, read from production so they are always complete. */
function loadAttributeTriggers(): Trigger[] {
  return query(
    PRODUCTION,
    "SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'character_attributes'"
  ).map((row) => ({ name: String(row['name']), sql: String(row['sql']) }))
}

// ── Main ──────────────────────────────────────────────────────────────────────

function diffTable(table: string, key: string) {
  const sql = `SELECT * FROM ${table}`
  return diffRows(query(PRODUCTION, sql), query(PREVIEW, sql), [key])
}

function main(): void {
  console.log(`Production → preview content sync${DRY_RUN ? ' (dry run)' : ''}`)
  assertSameColumns()

  const definitions = diffTable('attribute_definitions', 'key')
  const questions = diffTable('questions', 'id')
  const characters = planCharacters(
    loadCharacterSummaries(PRODUCTION),
    loadCharacterSummaries(PREVIEW)
  )

  const characterRows: Row[] = []
  const attributeUpserts: Row[] = []
  const attributeRemovals: Row[] = []
  for (const ids of chunk(characters.changed, ATTRIBUTE_BATCH)) {
    if (attributeUpserts.length + attributeRemovals.length >= MAX_ATTRIBUTE_ROWS) break
    const list = ids.map(sqlLiteral).join(', ')
    characterRows.push(...query(PRODUCTION, `SELECT * FROM characters WHERE id IN (${list})`))
    const sql = `SELECT * FROM character_attributes WHERE character_id IN (${list})`
    const diff = diffRows(query(PRODUCTION, sql), query(PREVIEW, sql), [
      'character_id',
      'attribute_key',
    ])
    attributeUpserts.push(...diff.upserts)
    attributeRemovals.push(...diff.removals)
  }

  const deferred = characters.changed.length - characterRows.length

  console.log(`  attribute_definitions  ${definitions.upserts.length} to write`)
  console.log(
    `  questions              ${questions.upserts.length} to write, ${questions.removals.length} to remove`
  )
  console.log(
    `  characters             ${characterRows.length} to write, ${characters.remove.length} to remove`
  )
  console.log(
    `  character_attributes   ${attributeUpserts.length} to write, ${attributeRemovals.length} to remove`
  )
  if (definitions.removals.length > 0) {
    console.log(`  ${definitions.removals.length} preview-only attribute definitions left in place`)
  }
  if (deferred > 0) {
    console.log(`  ${deferred} changed characters left for the next run (row limit)`)
  }

  // Parents before children, so foreign keys hold at every step.
  const statements = [
    ...upsertStatements('attribute_definitions', definitions.upserts, ['key']),
    ...deleteStatements('questions', questions.removals, ['id']),
    ...upsertStatements('questions', questions.upserts, ['id']),
    // Attributes go with their character through ON DELETE CASCADE.
    ...deleteStatements('characters', characters.remove.map((id) => ({ id })), ['id']),
    ...upsertStatements('characters', characterRows, ['id']),
    ...deleteStatements('character_attributes', attributeRemovals, [
      'character_id',
      'attribute_key',
    ]),
    ...upsertStatements('character_attributes', attributeUpserts, [
      'character_id',
      'attribute_key',
    ]),
  ]
  if (statements.length === 0) {
    console.log('Preview already matches production.')
    return
  }
  if (DRY_RUN) {
    console.log('Dry run: nothing written.')
    return
  }

  // One file is one import, which D1 rolls back if any statement fails.
  const directory = mkdtempSync(join(tmpdir(), 'preview-sync-'))
  try {
    const file = join(directory, 'sync.sql')
    writeFileSync(file, withoutTriggers(loadAttributeTriggers(), statements).join('\n') + '\n')
    console.log(wrangler(PREVIEW, ['--file', file]))
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
  console.log('Preview updated.')
}

main()

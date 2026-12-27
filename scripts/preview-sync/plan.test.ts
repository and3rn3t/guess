import { describe, expect, it } from 'vitest'
import {
  deleteStatements,
  diffRows,
  planCharacters,
  sqlLiteral,
  upsertStatements,
  withoutTriggers,
  type CharacterSummary,
} from './plan'

const character = (
  id: string,
  popularity: number,
  digest = 'same',
  attributeCount = 10
): CharacterSummary => ({ id, popularity, digest, attributeCount })

describe('sqlLiteral', () => {
  it('escapes quotes and keeps null and numbers unquoted', () => {
    expect(sqlLiteral("O'Neil")).toBe("'O''Neil'")
    expect(sqlLiteral(null)).toBe('NULL')
    expect(sqlLiteral(0.5)).toBe('0.5')
  })
})

describe('diffRows', () => {
  it('returns only new, changed and removed rows', () => {
    const source = [
      { id: 'same', v: 1 },
      { id: 'changed', v: null },
      { id: 'new', v: 3 },
    ]
    const target = [
      { id: 'same', v: 1 },
      { id: 'changed', v: 0 },
      { id: 'gone', v: 4 },
    ]
    const diff = diffRows(source, target, ['id'])
    expect(diff.upserts.map((row) => row.id)).toEqual(['changed', 'new'])
    expect(diff.removals.map((row) => row.id)).toEqual(['gone'])
  })
})

describe('planCharacters', () => {
  it('skips unchanged characters and copies the most popular first', () => {
    const plan = planCharacters(
      [character('a', 0.1, 'new'), character('b', 0.9, 'new'), character('c', 1)],
      [character('a', 0.1), character('c', 1), character('d', 1)],
      1000
    )
    expect(plan).toEqual({ copy: ['b', 'a'], deferred: 0, remove: ['d'] })
  })

  it('stops at the attribute-row limit and reports what is left', () => {
    const source = [character('a', 3), character('b', 2), character('c', 1)]
    expect(planCharacters(source, [], 25)).toEqual({ copy: ['a', 'b'], deferred: 1, remove: [] })
  })
})

describe('SQL generation', () => {
  it('upserts on the key and updates the other columns', () => {
    expect(upsertStatements('t', [{ id: 'x', v: 1 }], ['id'])).toEqual([
      "INSERT INTO t (id, v) VALUES\n('x', 1)\nON CONFLICT(id) DO UPDATE SET v = excluded.v;",
    ])
    expect(upsertStatements('t', [], ['id'])).toEqual([])
  })

  it('splits large batches to stay under the D1 statement limit', () => {
    const rows = Array.from({ length: 50 }, (_, id) => ({ id, v: 'é'.repeat(2000) }))
    const statements = upsertStatements('t', rows, ['id'])
    expect(statements.length).toBeGreaterThan(1)
    for (const statement of statements) expect(Buffer.byteLength(statement)).toBeLessThan(100_000)
    expect(statements.join('').match(/é{2000}/g)).toHaveLength(50)
  })

  it('deletes by the full key', () => {
    expect(deleteStatements('t', [{ a: 'x', b: 'y', v: 1 }], ['a', 'b'])).toEqual([
      "DELETE FROM t WHERE a = 'x' AND b = 'y';",
    ])
  })

  it('drops the triggers first and recreates them last', () => {
    const trigger = { name: 'trg', sql: 'CREATE TRIGGER trg AFTER INSERT ON t BEGIN SELECT 1; END' }
    expect(withoutTriggers([trigger], ['X;'])).toEqual([
      'DROP TRIGGER IF EXISTS trg;',
      'X;',
      `${trigger.sql};`,
    ])
  })
})

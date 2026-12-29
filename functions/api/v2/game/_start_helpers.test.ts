import { describe, expect, it } from 'vitest'
import { parseTrivia } from './_start_helpers'

describe('parseTrivia', () => {
  it('returns the facts from a JSON string array', () => {
    expect(parseTrivia('["First fact","Second fact"]')).toEqual(['First fact', 'Second fact'])
  })

  it.each([null, undefined, ''])('returns undefined for a missing value: %j', (raw) => {
    expect(parseTrivia(raw)).toBeUndefined()
  })

  it('returns undefined for invalid JSON', () => {
    expect(parseTrivia('not json')).toBeUndefined()
  })

  it.each(['"a fact"', '{"fact":"a"}', '42', 'null'])(
    'returns undefined for JSON that is not an array: %s',
    (raw) => {
      expect(parseTrivia(raw)).toBeUndefined()
    },
  )

  it('trims facts and drops blank and non-string items', () => {
    expect(parseTrivia('[1,"  padded  ","   ",null,"",{"a":1},"kept"]')).toEqual(['padded', 'kept'])
  })

  it('keeps only the first three usable facts', () => {
    expect(parseTrivia('["", "one", 2, "two", "three", "four"]')).toEqual(['one', 'two', 'three'])
  })

  it.each(['[]', '["  ", 7]'])('returns undefined when no usable facts remain: %s', (raw) => {
    expect(parseTrivia(raw)).toBeUndefined()
  })
})

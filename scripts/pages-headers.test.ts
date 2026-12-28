import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/** Parse a Cloudflare Pages `_headers` file into `url pattern -> header lines`. */
function parseHeaders(source: string): Map<string, string[]> {
  const rules = new Map<string, string[]>()
  let current: string[] = []
  for (const line of source.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue
    if (/^\s/.test(line)) {
      current.push(line.trim())
    } else {
      current = []
      rules.set(line.trim(), current)
    }
  }
  return rules
}

describe('public/_headers search visibility', () => {
  const rules = parseHeaders(
    readFileSync(new URL('../public/_headers', import.meta.url), 'utf8')
  )
  const robotsRules = [...rules].filter(([, headers]) =>
    headers.some((header) => /^x-robots-tag:/i.test(header))
  )

  it('sends noindex on the preview hostname and nowhere else', () => {
    expect(robotsRules).toEqual([
      ['https://guess-preview.andernet.dev/*', ['X-Robots-Tag: noindex']],
    ])
  })
})

#!/usr/bin/env tsx
/**
 * pnpm tail — pretty-print the game's live requests
 *
 * Wraps `cf observability tail` with colored output and optional filtering.
 * It prints no headers.
 *
 * Usage:
 *   pnpm tail                          # tail preview environment
 *   pnpm tail --env=production         # tail production
 *   pnpm tail --filter=status>=400     # only show error responses
 *   pnpm tail --filter=path~/api/v2    # only show matching paths (regex)
 *   pnpm tail --env=production --filter=status>=500
 */
import { spawn } from 'node:child_process'

// ── CLI args ──────────────────────────────────────────────────────────────────

const args = process.argv.slice(2)

const envArg = args.find((a) => a.startsWith('--env='))
const env: 'production' | 'preview' = envArg?.includes('production') ? 'production' : 'preview'

const filterArg = args.find((a) => a.startsWith('--filter='))
const filterStr = filterArg?.replace('--filter=', '') ?? null

interface Filter {
  kind: 'status' | 'path'
  op: '>=' | '<=' | '==' | '~'
  value: string | number
}

function parseFilter(raw: string): Filter | null {
  const statusMatch = raw.match(/^status(>=|<=|==)(\d+)$/)
  if (statusMatch) return { kind: 'status', op: statusMatch[1] as Filter['op'], value: parseInt(statusMatch[2], 10) }
  const pathMatch = raw.match(/^path~(.+)$/)
  if (pathMatch) return { kind: 'path', op: '~', value: pathMatch[1] }
  return null
}

const filter = filterStr ? parseFilter(filterStr) : null
if (filterStr && !filter) {
  console.error(`Invalid --filter value: "${filterStr}"`)
  console.error('Examples: --filter=status>=400  --filter=path~/api/v2')
  process.exit(1)
}

// ── Colors ────────────────────────────────────────────────────────────────────

const RESET = '\x1b[0m'
const BOLD = '\x1b[1m'
const DIM = '\x1b[2m'
const GREEN = '\x1b[32m'
const YELLOW = '\x1b[33m'
const RED = '\x1b[31m'
const CYAN = '\x1b[36m'
const MAGENTA = '\x1b[35m'

function colorStatus(status: number): string {
  if (status < 300) return `${GREEN}${status}${RESET}`
  if (status < 400) return `${CYAN}${status}${RESET}`
  if (status < 500) return `${YELLOW}${status}${RESET}`
  return `${RED}${BOLD}${status}${RESET}`
}

function colorMethod(method: string): string {
  const colors: Record<string, string> = {
    GET: GREEN,
    POST: CYAN,
    PUT: YELLOW,
    PATCH: YELLOW,
    DELETE: RED,
  }
  return `${colors[method] ?? MAGENTA}${method}${RESET}`
}

// ── Event types ───────────────────────────────────────────────────────────────

/** One line of `cf observability tail`: a finished request, or something it logged. */
interface TailEvent {
  timestamp?: number
  $metadata?: { level?: string; message?: string; error?: string }
  $workers?: {
    event?: {
      request?: { method?: string; url?: string }
      response?: { status?: number }
    }
    outcome?: string
    cpuTimeMs?: number
  }
}

// ── Filtering ─────────────────────────────────────────────────────────────────

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function shouldShow(ev: TailEvent): boolean {
  if (!filter) return true
  const status = ev.$workers?.event?.response?.status ?? 0
  const url = ev.$workers?.event?.request?.url ?? ''
  const path = (() => {
    try {
      return new URL(url).pathname
    } catch {
      return url
    }
  })()

  if (filter.kind === 'status') {
    const threshold = filter.value as number
    if (filter.op === '>=') return status >= threshold
    if (filter.op === '<=') return status <= threshold
    if (filter.op === '==') return status === threshold
  }
  if (filter.kind === 'path') {
    try {
      return new RegExp(escapeRegExp(filter.value as string)).test(path)
    } catch {
      return path.includes(filter.value as string)
    }
  }
  return true
}

// ── Rendering ─────────────────────────────────────────────────────────────────

function renderEvent(ev: TailEvent): void {
  const req = ev.$workers?.event?.request
  const res = ev.$workers?.event?.response
  if (!req) return

  const ts = ev.timestamp
    ? new Date(ev.timestamp).toISOString().replace('T', ' ').slice(0, 23)
    : new Date().toISOString().replace('T', ' ').slice(0, 23)

  const method = req.method ?? 'GET'
  let path = req.url ?? '/'
  try {
    path = new URL(req.url ?? '').pathname
  } catch {
    // keep raw url
  }
  const status = res?.status ?? 0
  const cpuTime = ev.$workers?.cpuTimeMs
  const cpu = cpuTime != null ? ` ${DIM}${cpuTime}ms${RESET}` : ''
  const result = ev.$workers?.outcome
  const outcome = result && result !== 'ok' ? ` ${YELLOW}[${result}]${RESET}` : ''

  console.log(
    `${DIM}${ts}${RESET}  ${colorMethod(method)} ${BOLD}${path}${RESET}  ${colorStatus(status)}${cpu}${outcome}`,
  )

  // An error is a line of its own that names the request it belongs to
  const error = ev.$metadata?.error ?? (ev.$metadata?.level === 'error' ? ev.$metadata.message : null)
  if (error) console.log(`  ${RED}↳ ${error}${RESET}`)
}

// ── Spawn cf ──────────────────────────────────────────────────────────────────

const worker = env === 'production' ? 'guess-site' : 'guess-site-preview'
const cfArgs = ['observability', 'tail', '--worker', worker]

console.log(
  `${BOLD}guess tail${RESET}  env=${CYAN}${env}${RESET}${filter ? `  filter=${MAGENTA}${filterStr}${RESET}` : ''}`,
)
console.log(`${DIM}cf ${cfArgs.join(' ')}${RESET}\n`)

const proc = spawn('cf', cfArgs, {
  stdio: ['inherit', 'pipe', 'inherit'],
})

let buffer = ''

proc.stdout.on('data', (chunk: Buffer) => {
  buffer += chunk.toString()
  const lines = buffer.split('\n')
  buffer = lines.pop() ?? ''

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const ev = JSON.parse(trimmed) as TailEvent
      if (shouldShow(ev)) renderEvent(ev)
    } catch {
      // Non-JSON lines (cf's own messages) — print as-is
      if (!trimmed.startsWith('{')) {
        console.log(`${DIM}${trimmed}${RESET}`)
      }
    }
  }
})

proc.on('exit', (code) => {
  process.exit(code ?? 0)
})

process.on('SIGINT', () => {
  proc.kill('SIGINT')
})

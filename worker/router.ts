/// <reference types="@cloudflare/workers-types" />
/**
 * Turns the files in ../functions into addresses, by the rules Cloudflare Pages has:
 *
 *   functions/api/health.ts            /api/health
 *   functions/api/daily/index.ts       /api/daily
 *   functions/api/items/[id].ts        /api/items/<one part>, as params.id
 *   functions/api/images/[[path]].ts   /api/images and all below, as params.path (a list)
 *
 * A file's `onRequestGet` answers GET, `onRequest` any method, and so on. A request that no file
 * answers is for the built app's files.
 */

export type Handler = (context: Context) => Response | Promise<Response>
export type FunctionModule = Record<string, unknown>
type Params = Record<string, string | string[]>

export interface Context {
  request: Request
  env: unknown
  params: Params
  data: Record<string, unknown>
  functionPath: string
  waitUntil(promise: Promise<unknown>): void
  passThroughOnException(): void
  next(): Promise<Response>
}

interface Part {
  kind: 'fixed' | 'param' | 'rest'
  value: string
}

interface Route {
  parts: Part[]
  module: FunctionModule
}

const RANK = { fixed: 0, param: 1, rest: 2 }

function toPart(segment: string): Part {
  const rest = /^\[\[(\w+)\]\]$/.exec(segment)
  if (rest) return { kind: 'rest', value: rest[1] }
  const param = /^\[(\w+)\]$/.exec(segment)
  if (param) return { kind: 'param', value: param[1] }
  return { kind: 'fixed', value: segment }
}

/** `../functions/api/items/[id]/index.ts` becomes its parts: api, items, [id]. */
function toParts(file: string): Part[] {
  const segments = file.replace(/^.*?functions\//, '').replace(/\.ts$/, '').split('/')
  if (segments.at(-1) === 'index') segments.pop()
  return segments.map(toPart)
}

/** A fixed name wins over a parameter, and a parameter over "all below". */
function bySpecificity(a: Route, b: Route): number {
  for (let i = 0; i < Math.max(a.parts.length, b.parts.length); i++) {
    const [left, right] = [a.parts[i], b.parts[i]]
    if (!left) return right.kind === 'rest' ? -1 : 1
    if (!right) return left.kind === 'rest' ? 1 : -1
    if (left.kind !== right.kind) return RANK[left.kind] - RANK[right.kind]
  }
  return 0
}

function match(parts: Part[], segments: string[]): Params | null {
  const params: Params = {}
  for (const [i, part] of parts.entries()) {
    if (part.kind === 'rest') {
      if (segments.length > i) params[part.value] = segments.slice(i)
      return params
    }
    const segment = segments[i]
    if (!segment || (part.kind === 'fixed' && part.value !== segment)) return null
    if (part.kind === 'param') params[part.value] = segment
  }
  return parts.length === segments.length ? params : null
}

function handlerFor(module: FunctionModule, method: string): Handler | undefined {
  const name = `onRequest${method[0]}${method.slice(1).toLowerCase()}`
  return (module[name] ?? module.onRequest) as Handler | undefined
}

export type FindRoute = (
  method: string,
  pathname: string
) => { handler: Handler; params: Params } | null

export function createRouter(modules: Record<string, FunctionModule>): FindRoute {
  const routes = Object.entries(modules)
    .map(([file, module]) => ({ parts: toParts(file), module }))
    .sort(bySpecificity)

  return (method, pathname) => {
    // One slash at the end makes no difference, as on Pages
    const segments = pathname.replace(/\/$/, '').split('/').slice(1)
    for (const { parts, module } of routes) {
      const handler = handlerFor(module, method)
      const params = handler && match(parts, segments)
      if (handler && params) return { handler, params }
    }
    return null
  }
}

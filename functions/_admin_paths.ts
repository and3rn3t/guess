/**
 * Centralized predicate for the admin auth gate enforced by `_middleware.ts`.
 *
 * Exported as a standalone module so it can be unit-tested and so the SE.2
 * RBAC coverage audit (functions/api/admin/__tests__/rbac-coverage.test.ts)
 * can prove every admin route file falls under the gated prefix.
 *
 * Two prefixes are gated:
 *   - `/admin*`       — the SPA admin shell
 *   - `/api/admin*`   — the admin JSON API
 *
 * Static assets under `/assets/*` are NOT under either prefix and are
 * therefore unaffected.
 *
 * Upper and lower case count as the same, because Cloudflare Pages treats them
 * as the same when it picks the file that answers.
 */
export function isAdminPath(path: string): boolean {
  const lower = path.toLowerCase()
  return (
    lower === '/admin' ||
    lower.startsWith('/admin/') ||
    lower === '/api/admin' ||
    lower.startsWith('/api/admin/')
  )
}

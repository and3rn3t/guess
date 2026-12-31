# Copilot Instructions for Guess

## Project Overview
AI-powered guessing game deployed on **Cloudflare Workers**. The AI asks strategic yes/no questions to deduce what character the user is thinking of, using Bayesian probability scoring with full reasoning transparency.

> For full system design, data layer, API reference, and CI/CD details, see [ARCHITECTURE.md](../ARCHITECTURE.md).

## Tech Stack
- **Cloudflare Workers**: `worker/` serves the built app and routes to the API in `functions/`
- React 19 + TypeScript (strict null checks) + Vite 8
- Tailwind CSS v4 + shadcn/ui (new-york style, `components.json`)
- `motion/react` for animations (migrated from `framer-motion`)
- Phosphor Icons (`@phosphor-icons/react`) for custom icons, Lucide for shadcn defaults
- Recharts + D3 for data visualization

## Key Conventions

### TypeScript
- Use explicit types for function signatures — avoid `any`
- Character attributes are `Record<string, boolean | null>` (null = unknown/not set)
- Game phases are a union type: `GamePhase` in App.tsx
- Game difficulty is a union type: `Difficulty` in `packages/game-engine/src/types.ts`
- Prefer `const` over `let`; never use `var`
- Use early returns to reduce nesting

### Styling
- Use Tailwind utility classes with `cn()` helper from `@/lib/utils`
- `cva` (class-variance-authority) for component variants
- Theme uses cosmic purple/indigo palette — see `theme.json` and `src/styles/theme.css`
- Font: Space Grotesk
- Glassmorphism effects on cards (`backdrop-blur`)
- Respect `prefers-reduced-motion`

### File Organization
- Path alias: `@/` maps to `src/`
- Components: PascalCase, one per file, in `src/components/`
- UI primitives: `src/components/ui/` (shadcn/ui — do not manually edit)
- Business logic: `src/lib/`
- Hooks: `src/hooks/`
- Shared engine: `packages/game-engine/` (`@guess/game-engine`) — shared types, scoring, and question selection used by both client and server

## Commands
```bash
pnpm dev            # Start dev server
pnpm build          # Type-check + build
pnpm lint           # ESLint
pnpm validate       # Type-check + lint + test (full check)
pnpm preview        # Preview build
pnpm deploy         # Build + deploy to Cloudflare (production)
pnpm deploy:preview # Build + deploy to Cloudflare (preview)
pnpm cf:login       # Authenticate with Cloudflare
pnpm cf:dev         # Dev server with Cloudflare bindings
```

## CI Workflow Conventions
- Reuse shared setup: `.github/actions/setup` for Node + pnpm install.
- Reuse shared guards/actions where applicable:
	- `.github/actions/verify-secrets` for required env/secret checks.
	- `.github/actions/smoke-test-url` for deploy URL smoke tests.
- For diagnostic command steps in workflows:
	- Use `set -o pipefail`.
	- Write logs under `.ci-artifacts/<workflow-name>/...` with `tee`.
	- Upload logs/metadata via `actions/upload-artifact`.
	- Add a short `$GITHUB_STEP_SUMMARY` artifact list for run visibility.
- Keep CI artifact documentation in sync in `docs/ci-artifacts.md` whenever artifact names or contents change.

## Important Warnings
- Do NOT manually edit files in `src/components/ui/` — use `npx shadcn@latest add <component>`
- Character IDs must be unique lowercase strings
- All attribute keys must be camelCase booleans

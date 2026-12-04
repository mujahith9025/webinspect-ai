# WebInspect AI

Deterministic website quality inspection ledger for SEO, performance, accessibility, links, images, and content — with AI-assisted explanation, grouping, and fix drafting.

## Stack

- **Framework**: Next.js 16 (App Router, TypeScript `strict: true`)
- **Platform**: Vercel (`vercel.ts` on Node.js / Fluid Compute)
- **Data & Auth**: Supabase (`@supabase/ssr`, `@supabase/supabase-js`)
- **AI Layer**: Vercel AI SDK + AI Gateway (planned Phase 3)
- **Inspection & Testing**: PageSpeed Insights API, `axe-core`, HTML parser, Playwright

## Local Development

1. Copy `.env.example` to `.env.local` and populate required variables.
2. Install dependencies:

```bash
npm install
```

3. Run quality checks and tests:

```bash
npm run typecheck
npm run lint
npm run build
npm run test:e2e
```

4. Start the development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) or inspect `/api/health` for live runtime readiness. Any unconfigured integration reports `not measured` rather than `passed`.

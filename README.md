# Perfloom

**PageSpeed tells you what is slow. Perfloom tells you which setting to change on your stack.**

Perfloom is a WordPress plugin with a small API behind it. The plugin
reads the stack a site already runs: theme, page builder, cache plugin and
its current settings, image optimiser, CDN and the heavy plugins. The API
combines that with Google PageSpeed Insights data and turns each finding into
steps for the exact plugins on the site, such as
*LiteSpeed Cache › Page Optimization › CSS Settings › Generate UCSS: On*,
instead of generic advice.

The plugin is free for every site, with no paid plan. It is supported by
donations through a [monobank jar](https://send.monobank.ua/jar/6TzE22DVW1).

Website: **[perfloom.com](https://perfloom.com)**

## Status

Updated 2026-12-07. The full plan is in [docs/ROADMAP.md](docs/ROADMAP.md);
the public version is on [perfloom.com](https://perfloom.com/#roadmap-title).

| | Milestone |
|---|---|
| ✅ | Stack detection in the plugin: theme, page builder, cache plugin settings, image optimiser, CDN, key plugins, home-page asset counts |
| ✅ | Landing page with an email list, signup emails and a daily digest |
| ✅ | API: site registration with plugin verification, audits on a job queue, PageSpeed Insights metrics with a 24-hour cache |
| ✅ | Advice engine: knowledge base of fixes per plugin, rule-based results, AI prioritisation with fallbacks |
| ✅ | Audits in wp-admin: opt-in screen, *Run audit*, results, feedback on each tip |
| ✅ | Production: deploys from CI, nightly off-site database backup |
| 🎯 | Release 0.1.0 on WordPress.org, submitted in December 2026 |
| ⏭ | More stacks in the knowledge base, led by user feedback |

## How it works

```
WordPress site                          Perfloom API (api.perfloom.com)
┌──────────────────────────┐            ┌───────────────────────────────┐
│ Perfloom plugin          │  snapshot  │ registration + site keys      │
│  • detects the stack     │ ─────────▶ │ audit queue (SQLite)          │
│  • Perfloom admin page   │            │ PageSpeed Insights + cache    │
│  • answers verification  │ ◀───────── │ knowledge base → advice       │
└──────────────────────────┘   result   └───────────────────────────────┘
```

- The plugin sends a **snapshot** of the stack: slugs, versions and a short
  list of yes/no settings, never content, users or other plugins' keys. The
  exact list is in [docs/ARCHITECTURE.md §4](docs/ARCHITECTURE.md).
- The site address goes to the API and to Google PageSpeed Insights, never
  to an AI model.
- Nothing changes on the site: Perfloom gives advice only.

## Repository

| Path | What it is |
|---|---|
| [`plugin/`](plugin) | WordPress plugin, PHP 8.1+, WordPress 6.6+ |
| [`api/`](api) | API: Node 24, TypeScript, Fastify, SQLite (Drizzle) |
| [`landing/`](landing) | perfloom.com: static HTML on Cloudflare Pages |
| [`docs/`](docs) | Product, architecture, decisions, roadmap, risks, conventions |
| [`scripts/`](scripts) | Helpers, such as rendering the link-preview image |

## Running it locally

Plugin, with WordPress on http://localhost:8890 (user `admin`, password `password`):

```bash
cd plugin
npm install && npm run env:start
composer install && composer test
```

API on http://localhost:3100:

```bash
cd api
cp .env.example .env    # add PSI_API_KEY for PageSpeed metrics
npm ci && npm run dev
npm test
```

Landing page on http://localhost:8080:

```bash
cd landing && python3 -m http.server 8080 --bind 127.0.0.1
```

Every command, the coding conventions and the pull-request rules are in
[docs/CONTRIBUTING.md](docs/CONTRIBUTING.md).

## Documentation

- [PRD](docs/PRD.md): what the MVP does and does not do
- [Architecture](docs/ARCHITECTURE.md): components, API, data model, privacy
- [Decisions](docs/DECISIONS.md): ADRs, append-only
- [Roadmap](docs/ROADMAP.md): week-by-week plan with "done when" checks
- [Risks](docs/RISKS.md): technical risks and their tripwires
- [Contributing](docs/CONTRIBUTING.md): commands, conventions, pull requests

## Deployment

- Landing page: Cloudflare Pages, project `perfloom` (`npx wrangler pages deploy landing --project-name perfloom --branch main`).
- API: Railway, project `perfloom`, service `api` (`cd api && railway up`), SQLite on a volume at `/app/data`.

Both deploy from CI on every push to `main`, after all checks pass and only when their folder changed (ADR-022). The commands above are the manual fallback.

## Contact

[hello@perfloom.com](mailto:hello@perfloom.com)

## License

Private repository. All rights reserved.

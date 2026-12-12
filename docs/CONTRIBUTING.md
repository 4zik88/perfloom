# Perfloom — Contributing and Conventions

Read `PRD.md` and `ARCHITECTURE.md` before touching code. If a task
conflicts with them, stop and say so; do not silently widen the scope.
`DECISIONS.md` is append-only: a reversed decision gets a new ADR, the old
one is marked *superseded*.

## What this repo is

A free WordPress plugin (`plugin/`) plus a thin Node API (`api/`) that
together produce stack-aware WordPress performance audits. No dashboard, no
billing (the plugin is free and takes donations through an outside monobank
jar, ADR-024), no one-click fixes in MVP. Solo developer, 6–8 h/week, no new
infrastructure spend (the API runs on the Railway Hobby plan the owner already
pays for, ADR-018). The owner is a WordPress/CWV expert, not a Node specialist:
prefer boring, well-documented choices over clever ones.

## Repository layout

```
perfloom/
├─ docs/                      # PRD, ARCHITECTURE, DECISIONS, ROADMAP, RISKS, CONTRIBUTING
│  ├─ api/openapi.json        # generated from api/src/schemas, do not edit by hand
│  └─ validation/             # concierge report template (format only, no client data)
├─ plugin/                    # the WordPress plugin, slug `perfloom`
│  ├─ perfloom.php
│  ├─ includes/ assets/ languages/ tests/
│  ├─ composer.json           # dev-only tooling, never shipped
│  ├─ package.json            # dev-only: @wordpress/env, ESLint and stylelint with the WordPress configs
│  ├─ phpcs.xml.dist  phpstan.neon.dist  phpunit.xml.dist  eslint.config.js  .stylelintrc.json
│  └─ .wp-env.json
├─ api/                       # Node 24 LTS + TypeScript + Fastify + SQLite (Drizzle)
│  ├─ src/{routes,llm,psi,knowledge,worker,db,schemas}/
│  ├─ knowledge/*.yaml        # the fix-rules knowledge layer (versioned)
│  ├─ test/
│  ├─ Dockerfile              # the image Railway builds (ADR-018)
│  ├─ docker-compose.yml      # api + Caddy: prod-like local run, VPS fallback
│  ├─ Caddyfile
│  └─ package.json
├─ landing/                   # static HTML/CSS for perfloom.com (Cloudflare Pages)
├─ .github/workflows/         # ci.yml: lint+test both halves; on main, deploys what changed (ADR-022)
└─ scripts/                   # build-plugin-zip.sh, backup-db.sh
```

## Commands

Plugin (run from `plugin/`):

```bash
npm install                   # pulls @wordpress/env
npm run env:start             # WP on http://localhost:8890 (admin/password), tests env on :8891
npm run env:stop
npm run env:seed              # install + activate Elementor, LiteSpeed Cache, WooCommerce (detector test site)
composer install              # dev tooling only
composer lint                 # phpcs (WordPress + PHPCompatibilityWP, testVersion 8.1-)
composer lint:fix             # phpcbf
npm run lint:js               # eslint, @wordpress/eslint-plugin (assets/*.js)
npm run lint:css              # stylelint, @wordpress/stylelint-config (assets/*.css)
composer analyze              # phpstan level 6 with phpstan-wordpress
composer test                 # PHPUnit inside the wp-env tests container
npx wp-env run cli wp plugin check perfloom   # Plugin Check (repo + security categories)
npx wp-env run cli wp i18n make-pot . languages/perfloom.pot --slug=perfloom --domain=perfloom --exclude=tests,vendor,node_modules,languages
WP_ENV_PHP_VERSION=8.1 npx wp-env start        # floor-version run for compatibility
```

API (run from `api/`):

```bash
npm ci
npm run dev                   # tsx watch on http://localhost:3100
npm run lint                  # eslint + prettier check
npm run typecheck
npm test                      # vitest
npm run db:generate           # drizzle-kit: new migration from src/db/schema.ts
npm run db:migrate            # apply migrations to ./data/perfloom.db
docker compose up --build     # prod-like run (api + caddy); https://api.localhost/healthz
HTTP_PORT=8080 HTTPS_PORT=8443 docker compose up -d   # if 80/443 are taken locally
```

Landing page (`landing/`, static, no build step):

```bash
cd landing && python3 -m http.server 8080 --bind 127.0.0.1   # http://localhost:8080
# The page calls http://localhost:3100 when served from localhost; run the API
# with LANDING_ORIGINS=http://localhost:8080 (the .env.example default includes it).
```

When `landing/styles.css` or `landing/app.js` changes, bump the `?v=N` on their
links in every HTML page, or returning visitors keep the cached old file.
`landing/_headers` caches them for a year on that basis (Cloudflare Pages);
`npx wrangler pages dev landing` serves the folder with those headers.

The link-preview image `landing/og-image.png` is rendered from
`scripts/og-image.html` with `scripts/render-og-image.sh` (Chrome and
ImageMagick); re-render it when the headline changes. Icons come from
`landing/favicon.svg`. Add new public pages to `landing/sitemap.xml`.

The root `README.md` has a short status table. Update it, with its
"Updated" date, in the same PR that ticks a milestone in `docs/ROADMAP.md`
or changes the landing page's roadmap. It holds no business material
(pricing, market, competitors): that stays in `private/`.

The home page carries a public roadmap (`section.roadmap` in
`landing/index.html`). It lists user-facing milestones, not the weekly plan
in `docs/ROADMAP.md`, and only the private beta has a date. When a milestone
changes status, update its `data-status` and label, the "Updated" date and
the home page's `<lastmod>` in `landing/sitemap.xml` in the same PR.

The snapshot JSON is a contract between the plugin and the API.
`plugin/tests/Unit/SnapshotContractTest.php` compares each fixture's snapshot
with `plugin/tests/fixtures/snapshots/*.json`, and
`api/test/snapshot-contract.test.ts` validates the same files against the
API's schema. After an intended change to the snapshot, regenerate the files
and update `api/src/audits/snapshot.ts` in the same PR:

```bash
cd plugin && npx wp-env run tests-cli --env-cwd=wp-content/plugins/perfloom \
  env PERFLOOM_UPDATE_SNAPSHOTS=1 vendor/bin/phpunit --filter SnapshotContract
```

PageSpeed test fixtures in `api/test/fixtures/psi/` are real responses,
trimmed to what the extractor reads (no URLs, screenshots or asset lists).
To record one, put `PSI_API_KEY` in `api/.env` (git ignores it) and run
`cd api && npx tsx --env-file=.env scripts/record-psi-fixture.ts <url>
<mobile|desktop> <name>`; the script refuses to write a file that still
contains a URL or the key.

Inside wp-env the plugin reaches the host API at
`http://host.docker.internal:3100` via the `PERFLOOM_API_URL` constant set in
`.wp-env.json`. Never hard-code `localhost` in PHP.

## Conventions

### Plugin (PHP)

- Namespace `Perfloom\`, function/option/hook prefix `perfloom_`, text
  domain `perfloom`, one option `perfloom_settings` (array), custom table
  `{$wpdb->prefix}perfloom_audits`.
- `Requires PHP: 8.1`, `Requires at least: 6.6`, `Tested up to:` the current
  stable major.minor (never above the current RC). Keep the three in sync
  between `perfloom.php` and `readme.txt`.
- WordPress Coding Standards (WPCS 3.x) are the law: tabs, Yoda conditions,
  `esc_*` on every output, `sanitize_*`/`wp_unslash` on every input, nonces
  and `current_user_can( 'manage_options' )` on every admin action and REST
  route. PHPCS must pass with zero errors before a commit.
- The admin script and styles follow the WordPress JavaScript and CSS
  standards (`npm run lint:js`, `npm run lint:css`, both in CI): plain JS
  without a build step (ADR-010), JSDoc on helpers, and class names in
  lowercase with single hyphens (`perfloom-tile-title`, not BEM `__`/`--`).
- No Composer autoloader at runtime: `includes/Autoloader.php` maps
  `Perfloom\Foo\Bar` to `includes/Foo/Bar.php`.
- Use PHP 8.1 features freely (enums, readonly, `never`) but nothing from 8.2+,
  because the floor is 8.1. PHPCompatibilityWP enforces it.
- Remote calls only through `Perfloom\Api\Client` (`wp_remote_*`, explicit
  timeouts, no `curl_*`). The browser never calls the API directly.
- Detectors are pure: read WordPress state, return a value object, no side
  effects, no output. Each detector has a fixture-based unit test.
- Anything that leaves the site must be in the allow-list mapper *and* in the
  opt-in text *and* in `readme.txt` → "External services". One test checks the
  first two agree.
- Never `eval`, never fetch remote code, never write files.
- Strings: `__()` / `esc_html__()` with the `perfloom` domain.

### API (TypeScript)

- Strict TypeScript, ESM, Node 24. Fastify with zod schemas on every route;
  the schema is the contract and generates `docs/api/openapi.json`.
- Every LLM provider implements `LlmProvider` from `src/llm/provider.ts` and
  lives in `src/llm/providers/<id>.ts`. Prompt text lives in
  `src/llm/prompts/audit.vN.ts`; changing the prompt bumps `PROMPT_VERSION`.
- Knowledge YAML is validated by a zod schema at startup; an invalid rule file
  fails the boot, not the audit.
- Never log request bodies, site keys or raw snapshots. Log ids and timings.
- Config only via env (`src/config.ts`, validated with zod at boot). No
  secrets in the repo; `.env.example` lists every variable.
- Tests: vitest. Provider classes are tested against recorded fixtures, not
  live APIs. The rules-only fallback has tests per knowledge file.
- Keep dependencies few. Before adding a package, check whether 20 lines of
  code do the job.

### Git

- Default branch `main`, protected by CI. Work on short-lived branches,
  squash-merge. Conventional Commits (`feat(plugin): …`, `fix(api): …`,
  `docs: …`, `chore(ci): …`).
- Author: `Viacheslav Tykhenkyi <4zik88@gmail.com>` (repo-local git config).
  No `Co-Authored-By` trailers or tool attributions in commits or PRs.
- Assistant/editor tooling files (agent instruction files, per-tool settings
  folders) are never committed; keep them in `.git/info/exclude`.
- Business material never goes into git (ADR-019): validation plan, pricing,
  market notes, business risks, competitor research, interviews, concierge
  reports and the weekly validation log live in `private/`, which is listed
  in `.git/info/exclude`. A fresh clone must add that line before creating
  the folder. Tracked docs may point to `private/` files but never copy
  their content.
- Commit at least once per working session, push before closing the laptop.
  The previous codebase was lost; the remote is the backup.
- Tag plugin releases `plugin-vX.Y.Z` and API releases `api-vX.Y.Z`.

### Releasing the plugin (WordPress.org)

The directory serves what is in its SVN repository, not this one. A release is:

1. Merge the fix to `main` (CI green). Bump the version in three places: the
   plugin header, `const VERSION` and `Stable tag` in `readme.txt`; add a
   `= X.Y.Z =` entry to the changelog (and to the upgrade notice if users must
   act). `scripts/build-plugin-zip.sh` fails when the three numbers differ.
2. Run `scripts/svn-release.sh`. It builds the ZIP, updates a local SVN copy in
   `dist/svn` (trunk from the ZIP, `assets/` from `directory-assets/`, removed
   files scheduled for deletion) and prints what changed. It refuses a version
   whose `tags/<version>` already exists, because releases are never rewritten.
3. Commit as the script prints, or run it again with `--commit`. SVN asks for
   the SVN password (WordPress.org profile › Account & Security), which is not
   the login password and is never read by the script.
4. Tag the same commit in git: `git tag -a plugin-vX.Y.Z -m "..." && git push origin plugin-vX.Y.Z`.
5. A new version reaches sites after a delay of about six hours. Check the
   plugin page, then *Plugins › Add New* on a test site.

`scripts/svn-release.sh --assets-only` updates icons, banners and screenshots
without a new version (re-render the banners with
`scripts/render-directory-assets.sh` first).

## How to work

1. Pick the next unchecked item in `ROADMAP.md`; do not skip ahead.
2. For anything bigger than a one-file change, write the plan first, then
   code. Tests first for detectors, providers and rules.
3. Run the relevant lint/analyze/test commands before claiming done.
4. Browser checks of the admin UI use the wp-env site on `:8890`.
5. When a decision is made that is not derivable from the code, append an
   ADR to `DECISIONS.md` in the same PR.
6. Do not introduce billing or paid features (ADR-023), nor a web
   dashboard, user accounts, one-click fix implementations, paid LLM usage,
   or translations, unless `ROADMAP.md` has reached the phase that unlocks
   them.

## Known traps

- Activate WooCommerce and Elementor in separate WP-CLI calls (as `env:seed`
  does): WooCommerce's CLI runner fires `rest_api_init` during activation and
  Elementor fatals if it is activated in the same process.
- Docker Desktop once bound port 8888 itself; wp-env is pinned to 8890/8891.
- The repo folder is `plugin/`, but wp-env mounts it as
  `wp-content/plugins/perfloom` through `mappings` in `.wp-env.json`, and
  activates it in `afterStart`. Do not switch back to `"plugins": ["."]`,
  which would name the plugin `plugin`.
- The WP core test suite of the tests env (WP 6.6) refuses PHPUnit 10+, so
  PHPUnit stays on 9.6 with Yoast polyfills until the WP floor moves.
- `better-sqlite3` compiles from source in Docker; the build stages install
  python3, make and g++. The runtime stage does not need them.
- Ports 80/443 may be held locally by Local WP's router; override
  `HTTP_PORT`/`HTTPS_PORT` for `docker compose`.
- `host.docker.internal` works on macOS Docker Desktop and OrbStack; Linux CI
  needs `--add-host host.docker.internal:host-gateway`.
- PageSpeed Insights needs separate calls for mobile and desktop and takes
  10–30 s each; never call it from a synchronous request.
- Free LLM tiers change limits without notice; limits live in config, not in
  code, and the rules-only fallback must always work with the LLM disabled.
- WordPress.org review: no external call before explicit opt-in, no
  paywalled or "sandbox" features, no remote code, `Stable tag` must not be
  `trunk`, 2FA on the wordpress.org account.

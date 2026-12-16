# Perfloom — Architecture (MVP)

Status: draft for approval · Last updated: 2026-10-09

Scope here is the MVP described in `PRD.md`: a free WordPress plugin, a thin
API, no dashboard, no billing, no one-click fixes. Where the design reserves
room for later phases, it says so explicitly and keeps the reservation cheap.

## 1. Components

```
┌──────────────────────────────┐         ┌─────────────────────────────────┐
│  WordPress site (customer)   │  HTTPS  │  api.perfloom.com (Railway)     │
│                              │ ──────▶ │  one service, one Docker image  │
│  perfloom plugin             │         │                                 │
│   ├─ StackDetector           │ ◀────── │  ┌─ Railway edge (TLS)          │
│   ├─ Admin page (own menu)   │  JSON   │  ├─ api  (Node 24 LTS, Fastify) │
│   ├─ API client              │         │  │   ├─ /v1 routes              │
│   └─ local audit history     │         │  │   ├─ worker (in-process)     │
└──────────────────────────────┘         │  │   ├─ PSI client + cache      │
                                         │  │   ├─ LLM provider layer      │
┌──────────────────────────────┐         │  │   └─ knowledge layer (YAML)  │
│  perfloom.com (landing)      │ ──────▶ │  └─ SQLite on a Railway volume  │
│  Cloudflare Pages, waitlist  │         └───────────┬──────────┬──────────┘
└──────────────────────────────┘                     │          │
                                                     ▼          ▼
                                       PageSpeed Insights   LLM provider
                                       API (Google)         (config-selected)
```

Three deployable things, two of them trivial:

| Component | Tech | Hosting | Cost |
|---|---|---|---|
| Plugin | PHP 8.1+ (see `DECISIONS.md` ADR-004 for the minimum), no runtime Composer | customer's site | — |
| API | Node 24 LTS, TypeScript, Fastify, SQLite via Drizzle, single container | Railway Hobby, SQLite on a volume (ADR-018) | $5/month, already paid |
| Landing | static HTML + CSS, form posts to the API | Cloudflare Pages (ADR-018) | $0 |

What is *gone* compared to the previous version, and why (full reasoning in
`DECISIONS.md`): Next.js (no dashboard in MVP), Clerk (no users), Paddle (no
billing), Neon (SQLite on a volume is zero-ops and sufficient below ~10 req/s),
Upstash (queue is a DB table + in-process worker). Every one of these can be
re-introduced behind an interface when a validation threshold is met.

Hosting moved from the owner's VPS to Railway in ADR-018, as an interim
host: the API is expected to move to the owner's VPS later. The Docker image
is still the unit of deployment, so that move (with the repo's
`docker-compose.yml` and `Caddyfile`) is a redeploy, not a rewrite.

## 2. How the plugin and the API talk

### 2.1 Registration and authentication

No user accounts. Each site gets one **site key**.

1. First time the admin opens the *Perfloom* menu, the plugin shows the opt-in
   screen listing exactly what will be sent (§4). Nothing leaves the site
   before the admin clicks *Agree and run first audit*.
2. Plugin stores a random `verify_token` (43 URL-safe characters, valid
   15 minutes) in `perfloom_settings` and calls `POST /v1/sites` with
   `{ site_url, verify_token }`. `site_url` is `home_url()`; the API keeps it
   as scheme, host, optional port and path, without a trailing slash.
3. API requests `GET {site_url}/?perfloom_verify=<challenge>` with a fresh
   random challenge and expects the body `HMAC-SHA256(challenge)` keyed with
   `verify_token`, in hex. This proves the plugin is really installed on that
   domain, so nobody can point our PageSpeed quota at arbitrary URLs. LLM
   quota is protected by the per-key and global limits instead: anyone can
   get a local-mode key for any address (10 per IP per hour), and local mode
   still gets recommendations (RISKS.md R-14). The site never serves the token itself, so someone who can
   read the site cannot register it in the owner's place; the random challenge
   also gets past page caches. Outcomes:
   - correct answer: verified (`verification = 'plugin'`);
   - redirect (3xx) or a wrong answer: `422 verification_failed` with a
     `reason` (`redirected` or `mismatch`; a body over 4 KB is the site's
     normal page, so a site without the plugin is a `mismatch`), no key;
   - unreachable, private or loopback address, timeout, any other status (a
     basic-auth staging site answers 401), or a port other than 80/443:
     **local mode** (`verification = 'none'`), where PSI is skipped. The
     response carries the `reason` so the plugin can explain it.
   The fetch goes through `safeGet` (§8): public addresses and ports 80/443
   only, no redirects followed, 10 s timeout, 4 KB body cap. After a
   successful registration the plugin clears the token.
4. API returns `{ site_id, site_key, local_mode }`. The plugin stores the key
   in `perfloom_settings` (same option, one array, as before). The API stores
   only `sha256(site_key)`. A verified address has one row: registering it
   again rotates the key, which is how a plugin that lost its key recovers.
   Local-mode registrations always get a row of their own, because many
   installs share addresses such as `http://localhost:8890`. Owner and
   plugin registrations share the verified row: whichever comes last rotates
   the key and sets `verification`.
5. Every later request carries `Authorization: Bearer <site_key>`.

The owner can also register a public site without the challenge through
`POST /v1/admin/sites` (HTTP Basic, `ADMIN_PASSWORD`; `verification =
'owner'`), for test runs and concierge audits on sites without the plugin.
It refuses addresses that could never be fetched: a port other than 80/443,
`localhost` and non-public IP literals.

Rate limiting is per site key (audits per day), per IP for registration (10
per hour) and global (provider quota, §6). Keys are revoked server-side with
`DELETE /v1/admin/sites/:id`, which also deletes the site's audits; the
plugin re-registers if it gets 401.

### 2.2 Audit lifecycle (asynchronous)

Audits take 15–60 s (PSI alone is often 10–30 s per strategy), longer than a
comfortable synchronous admin request, so the API is async and the plugin
polls.

```
Plugin                                      API
  │ POST /v1/audits {snapshot, fresh?}       │
  │ ─────────────────────────────────────▶   │  validate, enqueue job
  │ ◀─ 202 {audit_id, status:"queued",       │
  │        eta_seconds, served_from_cache?}  │
  │                                          │  worker: PSI (cached?) →
  │ GET /v1/audits/{id}   (every 3 s,        │  fingerprint → LLM cache? →
  │  via WP REST proxy, max ~90 s)           │  LLM call → validate → store
  │ ◀─ 200 {status:"done", result}           │
  │                                          │
  │ POST /v1/audits/{id}/feedback            │
  │   {recommendation_id, vote:"up"|"down"}  │
```

Built in week 4 (`api/src/routes/audits.ts`, `api/src/jobs/`):

- `POST /v1/audits` takes `{ snapshot }` with `Authorization: Bearer
  <site_key>`. The snapshot is checked against schema v3 (§3.2) strictly:
  an unknown key anywhere, `meta` included (a closed list of the keys the
  detectors emit), is a `400 invalid_snapshot`, and versions and
  `server_software` must look like versions, because whatever is stored may
  later reach the LLM. The audit row and its job are written in one
  transaction; the answer is `202 { audit_id, status: "queued", eta_seconds }`
  (45 s, or 5 s in local mode). `served_from_cache` arrives with the caches.
- `GET /v1/audits/:id` answers `{ audit_id, status, created_at, finished_at,
  result, error }` for the site's own audits; another site's audit is a 404,
  the same as a missing one. Polling is limited to 120 requests a minute per
  site. Every answer of both routes is `no-store`.
- `"fresh": true` on `POST /v1/audits` is the plugin's *Re-check after a
  fix* button: PageSpeed measures again instead of serving the 24-hour
  cache, while a retry of the same audit still reuses what that audit
  measured. It counts toward the daily limit like any audit. *Run audit*
  omits it.
- `POST /v1/audits/:id/feedback {recommendation_id, vote: "up"|"down"}`
  (week 6) stores one vote per recommendation of the site's own audit;
  voting again replaces it. Only ids in that audit's `recommendations` are
  accepted (`422 unknown_recommendation`, also while the audit has no
  result yet); another site's audit is a 404. 60 votes a minute per site.
- The worker runs inside the API process: 2 jobs at a time, polling the
  `jobs` table every second and woken at once when a job is queued. Each run
  has 7 minutes (PageSpeed up to about 4, advice up to 90 s); a failed or
  timed-out run is retried after 30 s, then 60 s (3 attempts). A permanent error (missing audit, bad payload, unknown job
  type) fails at once. While retrying, the audit shows `queued`; after the
  last attempt it is `failed` with a short code in `error`, never a message.
- Recovery: a running job renews its lease (`locked_at`) every 15 s. A job
  whose lease is more than a minute old belongs to a process that stopped
  without finishing it (a crash, or a deploy that ran past its grace period:
  on SIGTERM the worker waits up to 20 s for running jobs). Such jobs are
  found on start and every minute, and count as a failed attempt
  (`abandoned`), so a job that brings the process down every time fails
  after 3 tries instead of looping across restarts. A new container that
  starts while the old one still runs (zero-downtime deploy) leaves the old
  one's jobs alone, because their leases stay fresh.
- The processor that turns an audit into a result is pluggable and gets an
  abort signal for its outbound requests. It runs in two steps: metrics,
  then advice. Week 4 wires in PageSpeed
  (`api/src/psi/`): mobile, then desktop, one at a time, each from the 24 h
  cache when possible. A finished audit's `result` is `{ metrics: { mobile,
  desktop }, attribution: "Data from Google PageSpeed Insights",
  recommendations: [] }`; each strategy holds `field` (Chrome UX Report,
  `scope: page | origin`, or null for sites with little traffic), `lab`
  (Lighthouse score and metrics), `lab_error`, `opportunities` (failing
  audit ids with estimated savings, which the knowledge layer will match
  on), `cached` and `fetched_at`, or `{ strategy, error }` when Google could
  not load the page. Every metric carries a `rating`: good,
  needs_improvement or poor. Field metrics use web.dev's limits for every
  device; lab metrics use Lighthouse's own limits per strategy (desktop is
  much stricter), so a rating matches the colour PageSpeed shows. The lab has
  no TTFB: `server_ms` is Lighthouse's server response time for the main
  document, without network time. Nothing measurable at all makes the audit
  `degraded`. Local-mode sites skip PageSpeed (`psi_skipped: "local_mode"`),
  and without `PSI_API_KEY` audits finish `degraded` with
  `psi_skipped: "not_configured"`. The advice step (week 5) then adds
  `source` (`llm`, `cache` or `rules`), `kb_version`, `summary` (not for
  rules) and `recommendations` (§6.2, §7), and the audit row records the
  fingerprint, source, provider, model and tokens. A rules-only result with
  recommendations finishes `degraded`; when no rule fires there is nothing
  to rank and the model is not called.
- The snapshot schema is a contract with the plugin: the plugin writes its
  fixtures' snapshots to `plugin/tests/fixtures/snapshots/*.json` and fails
  if its output changes; the API validates the same files against its
  schema. A change on one side alone fails CI.
- Logs: error messages can quote input and span lines, so the API logs only
  the `at ...` lines of a stack (`api/src/http/stack-frames.ts`), never the
  message.

The browser never talks to `api.perfloom.com` directly. The admin page JS
calls the plugin's own REST namespace (`perfloom/v1/...`, nonce-protected,
`manage_options`), and the PHP side forwards to the API with
`wp_remote_post`. This keeps the site key server-side and avoids CORS.

### 2.3 API surface (MVP)

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/sites` | register site, verify, issue key (10 per IP per hour) |
| `POST` | `/v1/audits` | submit snapshot, get `audit_id` (site key; 3 per site per rolling 24 h) |
| `GET` | `/v1/audits/:id` | poll status / fetch result (site key; own audits only) |
| `POST` | `/v1/audits/:id/feedback` | thumbs up/down per recommendation (site key; own audits only) |
| `POST` | `/v1/waitlist` | landing page forms (no auth; honeypot, 5 per IP per 10 min; repeat signups get the same 202) |
| `POST` | `/v1/landing/events` | anonymous daily counters for page views and the two buttons (no IP, no cookie) |
| `POST` | `/v1/admin/sites` | owner-only registration without the challenge (HTTP Basic, `ADMIN_PASSWORD`) |
| `GET` | `/v1/admin/sites` | owner-only list of sites with audit counts, newest first (no key hashes) |
| `DELETE` | `/v1/admin/sites/:id` | owner-only revocation: the key stops working and the site is deleted with its audits |
| `GET` | `/v1/admin/waitlist.csv` | owner-only CSV of the waitlist (HTTP Basic, `ADMIN_PASSWORD`; 10 failed attempts per IP per 10 min) |
| `GET` | `/healthz` | uptime check |

**Release announcement to the waitlist.** `node dist/waitlist/announce-cli.js`
inside the running container is a dry run: it counts the recipients (each
address once, rows without an unsubscribe token left out) and prints the text,
never an address. `--send` sends one mail per recipient, 0.7 s apart, each with
the one-click unsubscribe link, and stops at the first failure;
`--offset=N` resumes from recipient N. There is no sent marker, so run `--send`
once.

All request/response schemas are defined once in TypeScript (zod) and
exported as JSON Schema into `docs/api/openapi.json` so the PHP side has
something exact to code against.

### 2.4 Plugin REST namespace

| Route | Purpose |
|---|---|
| `GET /wp-json/perfloom/v1/stack` | current snapshot (also handy for debugging detectors) |
| `GET /wp-json/perfloom/v1/audits` | opt-in and registration state, last 10 audits from the local history |
| `POST /wp-json/perfloom/v1/audits` | run: `{fresh?, consent?}`; `consent: true` records the opt-in, then builds the payload and forwards it |
| `GET /wp-json/perfloom/v1/audits/:id` | poll proxy |
| `POST /wp-json/perfloom/v1/audits/:id/feedback` | vote proxy |
| `GET /?perfloom_verify=<challenge>` | front-end verification responder on `parse_request` (no REST, works even if REST is disabled); answers only while a token is live |

Errors reach the page as WP REST errors whose `code` it recognises and
whose `message` it can show as is: `perfloom_consent_required` (409),
`perfloom_daily_limit` (429, with `retry_after` and `limit`),
`perfloom_rate_limited` (429), `perfloom_api_unreachable` (503: no answer
or a 5xx; the page keeps showing the last result from the history),
`perfloom_verification_failed` (with the API's `reason`),
`perfloom_not_found` (an audit not in the local history; never forwarded)
and `perfloom_api_error` for anything else. Registration runs on the first
call that needs a key and again once after a 401: `Verification::issue_token()`
before `POST /v1/sites`, `clear_token()` after it whatever the outcome; the
key, `site_id`, `local_mode` and its `reason` go into `perfloom_settings`
(not autoloaded). Polling a finished audit is answered from the history.

## 3. Plugin internals

```
perfloom/
├─ perfloom.php                 # header, constants, autoloader, bootstrap
├─ uninstall.php                 # deletes perfloom_settings + history table
├─ readme.txt                    # WP.org readme incl. external-service disclosure
├─ includes/
│  ├─ Plugin.php                 # singleton bootstrap, hooks
│  ├─ Settings.php               # get/set within perfloom_settings
│  ├─ Autoloader.php             # PSR-4-ish spl_autoload_register, no Composer
│  ├─ Admin/
│  │  ├─ Page.php                # Perfloom menu page and its tabs
│  │  ├─ RestController.php      # perfloom/v1 routes
│  │  └─ views/                  # PHP templates, core admin markup
│  ├─ Detector/
│  │  ├─ StackDetector.php       # orchestrates, returns Snapshot
│  │  ├─ Snapshot.php            # immutable value object → array → JSON (schema v1, §3.2)
│  │  ├─ Component.php, Family.php (enum), Environment.php
│  │  ├─ DetectorInterface.php   # detect( SiteState ): list<Component>
│  │  ├─ SiteState.php           # read-only view of WP; detectors never call WP directly
│  │  ├─ WordPressSiteState.php  # the real implementation (tests use a fixture one)
│  │  ├─ PluginInfo.php, ThemeInfo.php, PluginMatcher.php
│  │  └─ Detectors/              # one class per component family
│  │     ├─ ThemeDetector.php, PageBuilderDetector.php, CachePluginDetector.php
│  │     ├─ CdnDetector.php, ImageOptimizerDetector.php, KeyPluginsDetector.php   (week 3)
│  │     └─ CacheSettings/       # per-plugin whitelisted settings readers (week 3)
│  │        ├─ LiteSpeedCache.php, WpRocket.php, W3TotalCache.php ...
│  ├─ Api/
│  │  ├─ Client.php              # wp_remote_* wrapper, site key, registration, re-register on 401
│  │  ├─ Response.php            # status (0 = unreachable), body, Retry-After
│  │  ├─ Payload.php             # allow-list mapper + field list for the opt-in (§3.2, §4)
│  │  └─ Verification.php        # ?perfloom_verify challenge responder (week 4)
│  ├─ Audit/
│  │  ├─ Runner.php              # opt-in check → snapshot → client → store; API errors → WP_Error
│  │  └─ History.php             # last 10 audits in {prefix}perfloom_audits (result, votes)
│  └─ Privacy.php                # what-we-send text, privacy policy snippet
├─ assets/
│  ├─ admin.js                   # vanilla JS: run, poll, render, vote
│  └─ admin.css
├─ languages/                    # .pot generated by wp i18n make-pot
└─ tests/                        # PHPUnit via wp-env; detectors tested with fixtures
```

Conventions kept from the previous version: namespace `Perfloom\`, prefix
`perfloom_`, text domain `perfloom`, single option `perfloom_settings`,
WordPress Coding Standards, no Composer at runtime. Composer *is* used as a
dev-only dependency manager for PHPCS/PHPStan (see `CONTRIBUTING.md`).

### 3.1 StackDetector design

- Each detector returns a list of `Component { family, slug, name, version?,
  meta{} }`, empty when nothing is found. `name` is for display only and is
  not serialised (§3.2). Detectors read WordPress only
  through the `SiteState` interface, so each one is unit-tested against
  fixture stacks in `plugin/tests/fixtures/`. Detection prefers facts
  WordPress knows (active plugins by directory slug, `wp_get_theme`, option
  presence) over HTML sniffing. HTML/headers are used only for CDN detection
  on the front end.
- Plugins are matched by directory slug, not main-file name, and several
  directory slugs may map to one canonical slug (`bb-plugin` and
  `beaver-builder-lite-version` → `beaver-builder`). Canonical slugs are what
  the knowledge layer keys on.
- Theme-based builders (Divi, Extra, Bricks) are detected through the active
  or parent theme. When no builder is found, the editor in use is reported
  (`block-editor` or `classic-editor`, `meta.fallback: true`) so the snapshot
  always has a page-builder entry.
- Settings readers read a **whitelist** of keys from the target plugin's
  options and return booleans/enums, never raw option dumps. The whitelist is
  the full list of what can leave the site, and it is part of the opt-in text.
- Front-end metrics (external and inline script/style counts, element count,
  HTML size) come from a single server-side fetch of the home page via
  `wp_remote_get` (10 s timeout, `Cache-Control: no-cache`, body capped at
  3 MB, a result from another host after redirects is discarded, certificate
  check as for core's loopback requests), parsed with `DOMDocument`. Scripts
  whose `src` a cache or lazy-load plugin moved aside (`data-src`,
  `data-rocket-src`, `data-lazy-src`) count as external scripts and also as
  `delayed_scripts`. The fetch lives in `WordPressSiteState`, not in a detector,
  and its result (counts plus the few CDN-relevant response headers, never
  the HTML) is cached in a transient for 1 hour, 5 minutes after a failure.
  No asset is downloaded, so there are no byte totals; PSI is the real lab
  source.
- Deterministic: same site, same config → identical `Snapshot`, so the
  fingerprint cache (§6) works. The exceptions come from the live home-page
  fetch: the `home_page` counts, and `cdn` components found only through
  response headers (they vanish while a fetch fails) together with their
  `meta.via_headers`. Both are left out of the fingerprint.

### 3.2 Snapshot schema v3

Served by `GET /wp-json/perfloom/v1/stack` and, from week 6, sent to the API.
`schema_version` is bumped on any key or meaning change.

```json
{
  "schema_version": 3,
  "components": [
    { "family": "cdn", "slug": "cloudflare", "version": null,
      "meta": { "via_headers": true, "via_plugin": false }, "settings": null },
    { "family": "cache_plugin", "slug": "litespeed-cache", "version": "7.9.1", "meta": {},
      "settings": { "css_minify": true, "js_delay": false, "lazy_load_images": true, "page_cache": true } },
    { "family": "image_optimizer", "slug": "shortpixel", "version": "6.3.4", "meta": {}, "settings": null },
    { "family": "key_plugin", "slug": "woocommerce", "version": "11.2.0", "meta": {}, "settings": null },
    { "family": "page_builder", "slug": "elementor", "version": "4.3.4", "meta": { "pro": false }, "settings": null },
    { "family": "theme", "slug": "twentytwentyfive", "version": "1.5",
      "meta": { "block_theme": true, "child_theme": false }, "settings": null }
  ],
  "plugins": [ { "slug": "woocommerce", "version": "11.2.0" } ],
  "environment": {
    "php_version": "8.3.31", "wp_version": "7.1.3", "server_software": "Apache/2.4",
    "object_cache": false, "multisite": false, "active_plugin_count": 4
  },
  "home_page": { "fetched": true, "status": 200, "html_kb": 142, "dom_nodes": 1834,
                 "scripts": 23, "delayed_scripts": 4, "inline_scripts": 11,
                 "styles": 9, "inline_styles": 6 }
}
```

- `components` are sorted by `family`, then `slug`. `plugins` lists *every*
  active plugin (slug and version only, sorted by slug); the heavy ones from
  PRD §4.1 are also reported as `key_plugin` components. Elementor Pro is
  not a `key_plugin`: it is `meta.pro` on the `elementor` page builder.
- Families in v2: `theme`, `parent_theme`, `page_builder`, `cache_plugin`,
  `image_optimizer` (including LiteSpeed Cache's built-in optimisation,
  slug `litespeed-image-optimization`, when it is switched on), `key_plugin`,
  `cdn` (`cloudflare`, `bunnycdn`, `quic-cloud`, `jetpack-cdn`; `meta`
  says whether response headers, a plugin/setting, or both gave it away).
- `settings` is `null` unless a settings reader exists for the component
  (LiteSpeed Cache, WP Rocket, W3 Total Cache, WP Fastest Cache, WP Super Cache, Autoptimize, Speed Optimizer, WP-Optimize). Then it is an object of
  booleans whose keys come only from the whitelist in `CacheSettings::KEYS`:
  `page_cache`, `css_minify`, `css_combine`, `js_minify`, `js_combine`,
  `js_defer`, `js_delay`, `unused_css_removal`, `lazy_load_images`. A key
  the plugin has no answer for is absent, not `false`; that includes a
  premium-only switch when the premium add-on is not active (WP Fastest
  Cache), because the user could not act on advice about it. WP Super Cache keeps
  its settings in a PHP config file that defines globals, so `SiteState::wpsc_config()`
  reads one whitelisted name (`cache_enabled`) and nothing else; its reader reports
  only `page_cache`. Autoptimize saves one option per switch and uses its own
  default for an option never saved, so the reader applies those defaults; on a
  multisite network it reports nothing. Speed Optimizer saves 1 or 0 per switch;
  a switch whose option does not exist is left out, and `page_cache` is on when
  Dynamic or File-Based Caching is. WP-Optimize keeps two array options merged
  with the plugin's defaults; its file settings read as off while its Minify
  module is off, only "defer all" counts as `js_defer`, and on a multisite
  network it reports nothing. Values are what the
  plugin is *configured* to do: LiteSpeed's `page_cache: true` on a server
  that is not LiteSpeed (and without QUIC.cloud) caches nothing, so the
  knowledge layer reads it together with `environment.server_software`.
- `home_page` holds counts only. When the fetch fails it is
  `{ "fetched": false, "error": "<code>" }` with codes `timeout`,
  `http_error`, `http_<status>`, `not_html`, `empty_body`, `too_large`,
  `parse_error`, `redirected_off_site`, `no_dom_extension`; CDN detection then relies on plugins and settings
  (headers of a non-2xx response still count). Raw headers, HTML, URLs and
  asset hostnames never appear in the snapshot.
- `home_page` numbers drift slightly between fetches, and header-only `cdn`
  components depend on the fetch succeeding, so the API's fingerprint (§6)
  uses non-`cdn` components, versions, settings and metric buckets, plus
  `cdn` slugs found through a plugin or setting; never `home_page` or
  `meta.via_headers`.
- v1 → v2 (2026-10-09): added `settings` and the two new families.
- v2 → v3 (2026-10-09): added the `cdn` family and `home_page`.
- `meta` is always a JSON object (`{}` when empty) with scalar values only.
- `version` is `null` when the header has none.
- Theme and plugin header **names are never serialised**: a custom theme's
  name is often the client's name. Names are shown on the admin page only.
- Custom slugs can be just as identifying (`acme-dental-child`,
  `acme-site-functions`). Before anything leaves the site, the allow-list
  mapper (`Perfloom\Api\Payload`, week 6) sends only slugs known from
  wordpress.org or to Perfloom and replaces the rest with `{ "slug": null,
  "custom": true, "version": null }`. "Known from wordpress.org" is read
  from WordPress's own update transients (`update_plugins` entries with a
  `w.org/plugins/` id, `update_themes` entries whose URL is on
  wordpress.org), so no extra request is made; before the first update
  check every theme and unmatched plugin counts as custom. Known to
  Perfloom: the detectors' plugin lists, the builder themes and a short list
  of commercial plugins and themes in `Payload`. Non-theme components carry
  Perfloom's canonical slugs and are always sent. The mapper also makes the
  snapshot pass the API schema: slugs lower-cased, versions that are not
  plain version strings (`1.0 beta`) sent as `null` (`unknown` for PHP and
  WordPress), the server product capped at 61 characters. The local REST
  route keeps the full list. The contract fixtures in
  `plugin/tests/fixtures/snapshots/` are the mapper's output, including one
  with messy headers.
- `server_software` keeps only product and major.minor (`Apache/2.4`), or
  `unknown`; OS and build strings are dropped (ADR-011).

## 4. Data that leaves the customer's site

Three different recipients, three different payloads. This table is also the
basis of the opt-in screen and the `readme.txt` disclosure.

| Data | → Perfloom API | → PageSpeed Insights (via API) | → LLM provider (via API) |
|---|---|---|---|
| Site URL / domain | yes (needed for PSI, verification) | yes (Google fetches the page) | **never** |
| Site title, admin email, users, posts, content | never | n/a (Google renders public page) | never |
| Theme slug + version, plugin slugs + versions | yes | no | yes |
| Whitelisted cache/optimiser settings (booleans) | yes | no | yes |
| PHP / WP / server versions, object cache yes/no | yes | no | yes |
| Asset counts, DOM size | yes | no | yes |
| CWV field + lab metrics | produced by API | produced | yes (bucketed numbers) |
| License keys, API keys of other plugins, IPs | never | — | never |

Rules enforced in code, not just policy:

- The LLM payload is built from a `Snapshot` by an explicit *allow-list*
  mapper; adding a field to the prompt requires editing that mapper and the
  opt-in text together (one test asserts they match).
- The API stores the domain only in `sites` and never in `llm_cache` rows.
- The raw PageSpeed response is never stored: it lists asset URLs from the
  client's site. Only the extracted metrics and audit ids are kept (24 h
  cache, then in the audit's result).
- No third-party analytics on the API; logs do not contain request bodies.

Why this matters: agency customers will ask. A provider that trains on free
tier inputs would see "Elementor 3.25 + LiteSpeed Cache 6.5 + LCP 4.1 s",
which is not identifying. See `RISKS.md` for the residual risk statement.

## 5. Data model (SQLite, Drizzle migrations)

```
sites            id, site_url, key_hash (unique), verification(plugin|owner|none),
                 verified_at, local_mode, created_at, last_seen_at (at most
                 one write a minute); site_url unique where local_mode = 0.
                 The daily limit is a rolling query on audits, not a counter.
audits           id, site_id, status(queued|running|done|failed|degraded),
                 snapshot_json, psi_summary_json, result_json, error,
                 created_at, finished_at; week 5 adds fingerprint,
                 source(llm|cache|rules), provider, model, tokens_in, tokens_out;
                 week 6 adds fresh (re-check after a fix)
llm_cache        fingerprint (pk), result_json, provider, model,
                 prompt_version, kb_version, created_at, hits
psi_cache        url_hash (sha256 of the address) + strategy (pk), metrics_json, fetched_at
feedback         id, audit_id, recommendation_id, vote, created_at;
                 unique (audit_id, recommendation_id), a new vote replaces the old
provider_usage   provider, day, minute_bucket, requests, tokens_in, tokens_out
waitlist         id, email, interest (plugin|agency), sites_bucket, source, created_at; unique (email, interest)
landing_events   day + event (pk), count   — anonymous daily counters: view, cta_plugin, cta_agency
jobs             id, type, payload_json, status, attempts, run_after, locked_at
```

SQLite, one file, WAL mode, on a Railway volume. Backed up nightly at
03:00 UTC by the API itself (`src/backup/`): SQLite's online backup writes a
consistent copy next to the database, which is gzipped and uploaded with one
signed PUT to an S3-compatible bucket (Cloudflare R2, Backblaze B2, any
host) as `daily/perfloom-DD.db.gz`. One object per day of the month means the
last 31 nights rotate in place with no clean-up job, and data deleted on
request is gone from every copy within 31 days. A failed run is logged and
emailed to the owner; an optional heartbeat URL is pinged after each success,
so a backup that stops running at all also raises an alert. Off unless
`BACKUP_S3_ENDPOINT` is set. Railway's own volume backups come on top if the
plan offers them (ADR-018).

Restore: download the newest `daily/perfloom-DD.db.gz`, `gunzip` it, check
it with `sqlite3 perfloom.db 'pragma integrity_check'`, stop the service,
put the file at `DATABASE_PATH` on the volume (removing any `-wal`/`-shm`
files beside the old one) and start the service again; migrations newer
than the copy run on boot. Migration to Postgres is a Drizzle driver swap plus a
data copy; nothing in the code depends on SQLite specifics.

## 6. LLM provider layer, caching, quota control

This is the part that must survive provider churn, so it is the most
deliberately designed.

### 6.1 Interface

```ts
interface LlmProvider {
  readonly id: ProviderId;                      // 'gemini' | 'groq' | 'openrouter' | 'cloudflare' | 'ollama' | 'anthropic'
  readonly limits: { rpm: number; rpd: number; tpm?: number; tpd?: number };
  complete(req: CompletionRequest, signal?: AbortSignal): Promise<CompletionResult>;
}

interface CompletionRequest {
  system: string;
  user: string;                                 // the serialised, anonymised snapshot + metrics + KB excerpts
  schema: ZodSchema<AuditResult>;               // structured output; providers map to JSON mode / tool call / "respond with JSON"
  maxOutputTokens: number;
  temperature: number;
}

interface CompletionResult {
  json: unknown;                                // validated upstream against schema
  usage: { inputTokens: number; outputTokens: number };
  model: string;
  latencyMs: number;
}
```

- One file per provider under `api/src/llm/providers/`. Providers that speak
  the OpenAI-compatible protocol (Groq, OpenRouter, Ollama, Cloudflare's
  compat endpoint) share one base class; Gemini and Anthropic get their own.
- Selection by env (`api/src/llm/providers.ts`): `LLM_PROVIDER` (`none`,
  the default, serves rules only), `LLM_MODEL`, optional
  `LLM_FALLBACK_PROVIDER` and `LLM_FALLBACK_MODELS` (comma-separated, tried
  in turn). A configured provider without its credentials
  (`CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_AI_TOKEN`, `GROQ_API_KEY`) stops the
  API at boot. Production per ADR-006: `cloudflare` /
  `@cf/openai/gpt-oss-120b` primary, `groq` /
  `openai/gpt-oss-120b,openai/gpt-oss-20b,qwen/qwen3.8-27b` fallback (Groq's
  ids carry a vendor prefix). Switching to Claude later is a provider file,
  a config change and an API key.
- Both providers use one OpenAI-compatible client with structured output
  (`response_format: json_schema`). Per-model options, tested against each
  model on 2026-10-13: gpt-oss takes strict schemas and
  `reasoning_effort: low`; Qwen 3 takes the schema without strict mode and
  `reasoning_effort: none`.
- Published limits are config too (`LLM_LIMITS_JSON` over the defaults in
  `providers.ts`), because free tiers change them without notice.
- The *prompt* is versioned (`PROMPT_VERSION`) and lives in
  `api/src/llm/prompts/audit.v1.ts`, together with the allow-list mapper
  that builds the model's whole input: stack slugs with major.minor
  versions, settings and `meta` flags; PHP and WordPress major.minor, server
  product, object cache, a plugin-count bucket; each metric's rating and
  whether it comes from real users or the lab; and the candidate rules with
  their evidence as ratings and finding ids. No address, no raw metric
  values, no page counts.
- The model's job is narrow: return every candidate once, best first, with a
  one- or two-sentence reason for this site, plus a short summary. It cannot
  add fixes or change steps: the structured-output schema limits ids to the
  candidates, and the answer is validated again (each id exactly once). The
  steps and caveats always come from the knowledge base.

### 6.2 Three-layer result strategy

Recommendations are produced in this order; each layer only runs if the
previous one cannot answer.

1. **Fingerprint cache** (`llm_cache`): `fingerprint = sha256(prompt_version
   + kb_version + the model's whole anonymised input)` (§6.1). Two sites with
   the same stack (major.minor versions), the same settings and the same
   ratings get the same input, so the same fingerprint, which is exactly
   right because the LLM never saw anything site-specific. TTL 14 days; a
   hit increments `hits`. The cache stores the model's order, reasons and
   summary only; each audit's recommendations take their evidence values
   from that audit's own measurements.
2. **LLM call** with structured output, validated with zod. Invalid answer →
   one retry in the same conversation with the problem spelled out
   (`repairMessage`) → otherwise the next provider. 429, outage, timeout or
   an answer cut off at the token limit → the next provider. A provider over
   its quota margin is skipped without a call. A rejected key or request is
   logged as an error. All of it within 90 s; when nothing works, layer 3.
3. **Rules-only** (`source: "rules"`): the knowledge layer itself is a list of
   `{ when: <component/setting/metric predicate>, recommendation: {...} }`
   entries. Evaluated deterministically, they yield a correct but less
   tailored list, with generic wording. The plugin shows a banner: "AI
   prioritisation unavailable right now, showing rule-based results; rerun
   later for the full audit." The audit is marked `degraded`.

Layer 3 is what makes "free tier exhausted" a non-event rather than an
outage, and it is also the ground truth the LLM is told to stay within: the
prompt includes the matching KB entries and instructs the model to
prioritise, explain and adapt them, not to invent fixes for plugins it was
not given.

### 6.3 Quota control

- `provider_usage` tracks requests and tokens per minute bucket and per day.
  Before each LLM call the worker checks the provider's declared `limits`
  against usage with a safety margin (80 % of RPD, 70 % of RPM). Over the
  margin → fallback provider or layer 3. This mirrors the published limits
  so we never *hit* a 429 in normal operation; the 429 handler is a backstop.
- One worker process, concurrency 2, jobs taken from the `jobs` table with
  `run_after` for backoff. No Redis.
- Per-site limit: 3 audits per rolling day (`AUDITS_PER_SITE_PER_DAY`).
  Failed audits do not count, but at most three times the limit may be
  submitted a day in total, so a site whose audits always fail (it blocks
  PageSpeed) cannot cost a job and a PageSpeed call per request. Exceeding
  returns `429 daily_limit` with `retry_after` (seconds until the slot
  opens) and `limit`, and the plugin shows a plain message. Planned with the
  caches: audits served from cache count as 1/3.
- PSI: one call per URL per strategy per 24 h (cache; a re-check after a fix
  bypasses it), `category=performance`
  only, one strategy at a time per audit and 2 audits at once, so at most 2
  concurrent requests per process (up to 4 for the minute two containers
  overlap during a deploy; undocumented throttling appears around 4–5).
  Every request, retries included, is counted in `provider_usage`
  (`provider = 'psi'`). Timeout 60 s, covering the body as well; one retry
  on 5xx, network errors and timeouts. A 429 is not retried at once: quotas
  are per minute and per day, so the job's own backoff waits instead. A 400
  without a Lighthouse code is recorded as `psi_bad_request`, apart from
  page failures. Only usable lab runs are cached: a failed one (often a
  one-off `NO_FCP` or `PROTOCOL_TIMEOUT`) is measured again next time. A
  site whose lab run always fails therefore costs PageSpeed calls on every
  audit; `provider_usage` shows it. When Lighthouse cannot load the page (a Lighthouse error code
  such as `FAILED_DOCUMENT_REQUEST` in a 400 or 500 answer) that strategy
  records the code and the audit continues; when PageSpeed itself is
  unavailable (quota, outage, a rejected key, which Google answers with 400
  "API key not valid") the job is retried later, and strategies already
  measured come from the cache. A `lighthouseResult.runtimeError` counts as
  "no lab data" and the field data is kept. Google APIs ToS: we store derived
  metrics only, never the raw response, and show "Data from Google
  PageSpeed Insights" in the UI.

### 6.4 Observability for a solo operator

- Structured logs (pino) to stdout, kept by Railway's log viewer.
- A daily cron job inside the API writes a one-line summary (audits,
  cache hit rate, provider usage, failures) to the log and, optionally, to a
  Telegram bot. That is the "dashboard" in MVP.
- UptimeRobot (free) on `/healthz`.
- A heartbeat check (for example Healthchecks.io, free) that expects the
  nightly backup's ping once a day (§5).

## 7. Knowledge layer

`api/knowledge/**/*.yaml`, one file per component (or `generic/` for rules
about any site), loaded and checked at boot by `api/src/advice/knowledge.ts`.
Any problem in any file (an unknown key, a condition that does not exist, a
duplicate rule id, a `supersedes` pointing nowhere, a step that YAML reads as
a key and value because of a `": "`) stops the API with the full list, so a
broken rule never ships silently. `kb_version` is a hash of the parsed
content: comments and formatting do not change it, any rule change does.

```yaml
# cache-plugins/litespeed-cache.yaml
component: litespeed-cache      # every rule needs this component; omit for generic rules
rules:
  - id: lscache-js-delay-off    # stable: feedback votes refer to it
    when:                       # all must hold
      settings.js_delay: false
      metrics.mobile.tbt_ms: [poor]
    supersedes: [lscache-js-defer-off]
    recommendation:
      title: Delay JavaScript until the visitor interacts, in LiteSpeed Cache
      why: Scripts keep the browser busy during load ...
      impact: high              # high | medium | low
      effort: minutes           # minutes | hours
      steps:
        - LiteSpeed Cache › Page Optimization › JS Settings › Load JS Deferred › Delayed, then Save Changes.
      caveats:
        - Scripts that must run before interaction belong in ... Excludes.
```

Conditions (a closed list; anything else is refused at boot):

| Key | Holds when |
|---|---|
| `settings.<key>: bool` | the component's settings reader reported that value; an unreported key is unknown and never matches |
| `meta.<flag>: bool` | the component's `meta` flag (`pro`, `child_theme`, ...) has that value |
| `version_below: "x.y"` | the component's version is older; no version never matches |
| `metrics.<mobile\|desktop\|any>.<metric>: [ratings]` | the metric's rating is listed; real-user (field) data is used when Chrome has it, the lab run otherwise. Metrics: `lcp_ms`, `inp_ms`, `cls`, `fcp_ms`, `ttfb_ms`, `tbt_ms`, `si_ms`, `server_ms` |
| `opportunities: [ids]` | PageSpeed reports any of these Lighthouse audits as failing, on either strategy |
| `missing_families: [families]` | no component of any of these families |
| `with_any: [slugs]` / `without: [slugs]` | a component or active plugin with one of the slugs is / none is present |
| `environment.object_cache: bool` | a persistent object cache is / is not present |
| `environment.php_below: "x.y"` | PHP is older |
| `environment.server: [names]` / `server_not: [names]` | the server product (`litespeed`, `apache`, `nginx`, `unknown`, ...) is / is not listed |
| `environment.active_plugins_over: n` | more than n active plugins |
| `home_page.<count>_over: n` | the fetched home page has more than n `dom_nodes`, `scripts`, `styles`, ... |

The rules-only evaluator (`api/src/advice/evaluate.ts`) fires every rule
whose conditions hold, drops rules that a firing rule `supersedes` (a
plugin's exact setting over the generic advice), sorts by impact, then
effort, then knowledge-base order, and keeps 10. Each recommendation carries
its rule `id`, `component`, the text, and `evidence`: the metric values
(strategy, field or lab, value, rating) and PageSpeed findings (audit id,
estimated savings) its conditions matched, so the plugin can say why it is
listed. Without metrics (local mode, no PageSpeed key) only rules that need
none can fire.

v1 (2026-10-12) has 36 rules: generic Core Web Vitals and site rules
(page cache, object cache, image optimiser, PHP, plugin count, DOM size),
LiteSpeed Cache, WP Rocket, Elementor and WooCommerce. It is Slava's domain
expertise made executable and grows from concierge audits and thumbs-down
feedback. It is the moat; the model is replaceable.

Since v1, W3 Total Cache has its own file (`cache-plugins/w3-total-cache.yaml`)
and LiteSpeed Cache a rule for slow interactions when its JS delay is off.

## 8. Security

- Plugin: all admin actions behind `manage_options` + nonce; REST routes
  with `permission_callback`; everything escaped on output and sanitised on
  input per WPCS; `wp_remote_*` with explicit timeouts; no `eval`, no remote
  code, no file writes. Settings readers only *read*.
- API: Fastify with schema validation on every route, helmet-style headers,
  per-IP and per-key rate limits, site keys hashed at rest, no PII beyond
  the waitlist email and site URL, HTTPS only (TLS at the Railway edge),
  secrets in Railway service variables (`.env` locally), never in the repo,
  CORS only on the two landing routes and only for `LANDING_ORIGINS`. The
  app's error handler logs only an error code, never the message, because a
  JSON parse error quotes the start of the request body. The
  Docker image runs as a non-root user; on Railway it runs as root
  (`RAILWAY_RUN_UID=0`) because the volume is mounted root-owned.
- Outbound requests to addresses a client supplied (site verification now,
  any later fetch of a client URL) go through `safeGet`
  (`api/src/http/safe-get.ts`): http(s) on ports 80/443 only, a fresh
  connection each time (no pooled socket, no proxy from the environment),
  every resolved address checked
  against loopback, private, link-local, carrier-grade NAT, documentation,
  multicast and reserved ranges (IPv4 and IPv6, including IPv4-mapped,
  IPv4-compatible, NAT64, 6to4 and Teredo forms), the connection made to the address that was checked (no DNS
  rebinding), no redirects followed, hard timeout and body cap.
- Supply chain: `npm ci` with lockfile, Dependabot on, `composer audit` in
  CI for the dev tooling.

## 9. Future: one-click fixes (reserved, not built)

So that phase 2 does not require a rewrite, the MVP reserves:

- `recommendation.fix_id` (nullable) in the result schema. The MVP always
  returns `null`.
- A `Perfloom\Fix\FixInterface` with `id()`, `applicable(Snapshot)`,
  `preview(): Diff`, `apply(): Receipt`, `revert(Receipt)`. No
  implementations ship in MVP; the interface exists so the admin UI and the
  KB can reference fix ids from day one.

Phase 2 principles, recorded now so they are not negotiated away later:

1. Fixes only change *options* through the target plugin's public API or
   `update_option`; never edit files, never modify `.htaccess`, never touch
   the database schema.
2. **Dry-run by default**: `preview()` shows the exact option keys and
   before/after values; nothing is applied without a second explicit click.
3. **Receipt and rollback**: every `apply()` stores the previous values in a
   `perfloom_fix_receipts` table; a *Revert* button restores them. Receipts
   are kept 30 days.
4. **Scope**: a fix is allowed only when the detected plugin version is within
   the range the KB entry was tested on.
5. Fixes are never triggered server-side by the API; the API only suggests
   `fix_id`, the site admin triggers it.

## 10. Future: dashboard, accounts, billing (reserved)

- `sites.owner_id` nullable column reserved; when accounts arrive, a site is
  claimed by an owner via a code shown in the plugin. Auth provider is an
  open decision for phase 2 (Clerk vs Auth.js vs magic links); nothing in
  MVP depends on it.
- White-label PDF: generated server-side from `audits.result_json`; the
  result schema already includes everything a report needs (metrics, stack,
  recommendations with impact/effort), so the PDF is a renderer, not a new
  data path.
- Billing: Paddle remains the default candidate (merchant of record, handles
  VAT) once there is anything to sell.

## 11. Local development and deployment

Summarised here; exact commands in `CONTRIBUTING.md`.

- **Plugin**: `@wordpress/env` (wp-env) mounts `./plugin` directly into a
  dockerised WordPress; no ZIPs, no symlinks into Local WP, no MySQL socket
  problems. PHP and WP versions pinned in `.wp-env.json`; a second config
  runs the lowest supported PHP for compatibility checks. PHPUnit, WP-CLI
  and Plugin Check run inside wp-env.
- **API**: `npm run dev` on the host; wp-env containers reach it at
  `http://host.docker.internal:3100`, configured through the plugin's
  `PERFLOOM_API_URL` constant in `wp-config` for dev.
- **Deploy** (ADR-018): Railway builds `api/Dockerfile` and serves
  `api.perfloom.com` with its own TLS. The SQLite file sits on a Railway
  volume at `/app/data`. The landing page (`landing/`) is served by
  Cloudflare Pages for `perfloom.com`. Both deploy from CI (ADR-022): on a
  push to `main`, once every check has passed, `railway up` runs if `api/`
  changed and `wrangler pages deploy` if `landing/` changed; the same two
  commands run by hand are the fallback. `docker compose up` (api + Caddy) stays as the prod-like
  local run and the way back to a VPS.

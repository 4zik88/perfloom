# Perfloom — Decision Log (ADRs)

Append-only. Format: context → decision → alternatives → why → consequences.
A reversed decision gets a new entry; the old one is marked *Superseded by
ADR-NNN*. Facts about third-party limits were checked on the date given;
they rot, so re-check before relying on them.

---

## ADR-001 · Plan first, everything in the repo, remote from day one

**Date:** 2026-10-05 · **Status:** accepted

**Context.** The previous codebase was lost. Decisions lived in chat and in
heads.

**Decision.** No product code before the docs in `docs/` are approved. All
decisions, plans and validation notes are markdown in the repo. `git init`
and a GitHub remote are the first task of week 1; push at the end of every
working session.

**Alternatives.** Notion/Docs for planning (rejected: another place to lose
things); start coding and document later (rejected: that is how we got here).

**Consequences.** Slightly slower start; any tool or collaborator has full
context from files instead of chat history.

---

## ADR-002 · MVP is a plugin plus a thin API, nothing else

**Date:** 2026-10-05 · **Status:** accepted

**Context.** 6–8 h/week, $0, no designer, unvalidated customer hypothesis.

**Decision.** The first release is: free plugin (detector + audit UI in
wp-admin) and one API service (PSI, LLM, cache, knowledge layer). No web
dashboard, no accounts, no billing, no one-click fixes, no PDF, no monitoring.

**Alternatives.**
- *Full SaaS from day one* (previous plan): roughly 3× the surface area; at
  7 h/week that is 6+ months before anyone can give feedback.
- *Plugin only, calling the LLM directly with a user-supplied key*: zero
  infra, but no central cache, no quota control, no feedback data, no path
  to a paid product, and it pushes the privacy question onto every user.
- *SaaS-first URL scanner without a plugin*: HTML sniffing cannot read plugin
  settings; the detector is the differentiator and it only works inside WP.

**Why.** The agency hypothesis is tested with a waitlist and concierge
reports (`VALIDATION.md`), not with a dashboard. Every feature not needed
for that test is deferred.

**Consequences.** Nobody can pay in MVP. Phase 2 unlocks accounts/billing
only after the `VALIDATION.md` gate.

---

## ADR-003 · Stack: keep Node/TypeScript + Fastify; drop Next.js, Clerk, Paddle, Neon, Upstash for MVP; SQLite on own VPS

**Date:** 2026-10-05 · **Status:** accepted · Hosting superseded by ADR-018
(Railway + Cloudflare Pages); the rest of the stack stands

**Context.** Previous stack listed seven managed pieces for zero users.
Owner is comfortable debugging Node/TS; owns a VPS; budget is $0.

**Decision.**
- API: Node 24 LTS, TypeScript, Fastify 5, zod schemas, Drizzle + SQLite
  (WAL), in-process worker with a `jobs` table. One Docker image.
- Hosting: owner's VPS, Docker Compose with `api` + `caddy` (automatic TLS).
  Static landing page served by the same Caddy.
- Removed from MVP: Next.js (no dashboard), Clerk (no users), Paddle (no
  billing), Neon (SQLite is enough and zero-ops), Upstash (no Redis needed).

**Alternatives.**
- *Cloudflare Workers + D1 + Queues + Workers AI, all on the free tier*: a
  genuinely good $0 option with no server to maintain, and it co-locates
  with our chosen LLM provider (ADR-006). Rejected for MVP because of the
  Workers runtime constraints (no full Node API, CPU-time limits, different
  mental model) for a dev who is not a Node specialist; kept as the named
  fallback if the VPS cannot run Docker.
- *Postgres in Docker on the VPS*: fine, but adds a second container,
  backups and tuning for no MVP benefit. Drizzle makes the swap cheap later.
- *Fly.io / Koyeb free tiers*: fallback if the VPS is actually shared hosting.
- *PHP backend (Slim/Laravel)*: owner's strongest language, but weaker
  typed-schema story, and the plan is to share schemas with a TS dashboard
  later.
- *Hono instead of Fastify*: equally good; Fastify chosen for the larger
  plugin ecosystem and because an edge runtime is not planned.

**Why.** Fewest moving parts a solo operator can keep alive at 11 pm.

**Consequences.** Single VPS is a single point of failure; mitigated by
nightly SQLite backups off-box (`RISKS.md` R-09). Must confirm the VPS runs
Docker in week 1.

---

## ADR-004 · Plugin floors: PHP 8.1, WordPress 6.6

**Date:** 2026-10-05 · **Status:** accepted

**Context.** wordpress.org PHP stats (fetched 2026-10-05): 7.4 16.5 %,
8.0 4.0 %, 8.1 11.1 %, 8.2 24.5 %, 8.3 25.8 %, 8.4 8.9 %, 8.5 3.4 %. WordPress
core minimum is 7.4, recommended 8.3. Current WP is 7.1.x; WP 7.1 runs 60 %
of sites.

**Decision.** `Requires PHP: 8.1`, `Requires at least: 6.6`, `Tested up to:`
current stable (7.1). Use enums, readonly properties, `never`. Nothing from
8.2+. Enforced by PHPCompatibilityWP with `testVersion 8.1-` and a CI run on
PHP 8.1.

**Alternatives.** 7.4 (+16.5 % reach, loses modern PHP and PHPUnit 10, and
that cohort is unmaintained hosts, exactly the sites we cannot help anyway);
8.2 (loses 11 % for little gain).

**Why.** ~74 % of sites, and the previous version's PHP-syntax
incompatibilities came from not pinning a floor and not testing on it.

**Consequences.** Re-evaluate to 8.2 when 8.1 share drops below ~8 %.

---

## ADR-005 · Local dev with `@wordpress/env`, not Local WP, ZIPs or symlinks

**Date:** 2026-10-05 · **Status:** accepted

**Context.** Previous workflow: build ZIP → upload to Local WP. Local WP had
MySQL socket issues and symlinks are officially flaky on macOS.

**Decision.** `plugin/.wp-env.json` mounts the plugin directory directly
into a dockerised WordPress (ports 8890/8891 to dodge Docker Desktop's 8888
bug). Dev env on PHP 8.3 + latest WP, tests env on PHP 8.1 + WP 6.6. PHPUnit
(wp-phpunit + Yoast polyfills), WP-CLI and Plugin Check run inside wp-env.
The same config drives GitHub Actions with a PHP matrix.

**Alternatives.** DDEV (good runner-up, HTTPS + Xdebug out of the box);
plain docker-compose (own the test wiring); Studio by WordPress.com (fast,
SQLite, no core test suite, fine for manual QA only); Local WP (GUI-driven,
symlink problems).

**Why.** One JSON file, non-interactive commands that scripts and CI can run, CI
parity, and the WordPress core test harness for free.

**Consequences.** Docker Desktop or OrbStack required. Keep `vendor/` and
`node_modules/` out of hot paths for bind-mount performance.

---

## ADR-006 · LLM provider for MVP: Cloudflare Workers AI (gpt-oss-120b) primary, Groq fallback, rules-only safety net

**Date:** 2026-10-05 · **Status:** accepted · **Re-check limits:** monthly

**Context.** Requirements: free, anonymised inputs but still prefer
no-training, JSON output, ~2.5k tokens per audit, < 200 uncached audits/day
during validation. Facts verified 2026-10-05 against official docs
(citations in the research notes summarised here):

| Provider | Free limit | Trains on free inputs? | JSON | Verdict |
|---|---|---|---|---|
| **Cloudflare Workers AI** | 10,000 neurons/day ≈ ~85 gpt-oss-120b audits/day; 300 req/min | **No** ("does not use your Customer Content to train any AI models … or improve any Cloudflare or third-party services") | `response_format` with schema, not guaranteed; validate + retry | **Primary** |
| **Groq** | per model: 30 RPM, 1K RPD, 8K TPM, 200K TPD → ~80 audits/day/model; gpt-oss-120b, gpt-oss-20b, qwen3.8-27b | Not retained by default (30-day abuse log; ZDR toggle); no-training clause lives in a legal page that 404'd, so treat as "very likely no" | strict `json_schema` constrained decoding | **Fallback** (rotate models) |
| OpenRouter `:free` | 20 RPM, 50 RPD; 1000 RPD after a one-off $10 credit purchase | Depends per route; many free routes *do* train; opt-out shrinks routes | partial | Acceptable later with $10; not at $0 |
| Google Gemini free | per-model limits no longer published; 2.5 family gated | **Yes** ("Google uses the content you submit … to provide, improve, and develop Google products" and "human reviewers may read") | yes, good | Rejected on privacy |
| Mistral free | docs 404; unverified | **Yes** by default on the free tier | yes | Rejected |
| GitHub Models | retired 2026-07-30 | — | — | Gone |
| Cerebras / SambaNova | card required / 20 RPD | unclear | yes | Rejected |
| Ollama on the VPS | unlimited | No (local) | yes | 4 vCPU no-GPU ≈ 5 tok/s on a 4B model → minutes per audit, lower quality. Last resort only |

**Decision.**
1. `LLM_PROVIDER=cloudflare`, model `@cf/openai/gpt-oss-120b`.
2. `LLM_FALLBACK_PROVIDER=groq`, models rotated `gpt-oss-120b` →
   `gpt-oss-20b` → `qwen3.8-27b` as each hits its daily cap.
3. If both are exhausted, the audit is served from the fingerprint cache or
   from the rules-only knowledge layer, marked `degraded`.
4. Combined free capacity ≈ 85 + 3×80 ≈ 325 uncached audits/day, with a 20 %
   safety margin applied in `provider_usage`. More than enough for
   validation; the cache makes it stretch further.

**Alternatives considered and rejected.** Gemini (largest free quota, best
JSON, but trains and human-reviews free-tier inputs, which is exactly what
agency customers will ask about); Ollama local (quality and latency);
OpenRouter at $0 (50 RPD).

**Why.** Cloudflare is the only free tier with a written no-training clause
and published, stable pricing; the overflow path is a $5/month Workers Paid
plan at roughly a tenth of a cent per audit, which is the cheapest possible
first paid step. gpt-oss-120b is strong enough at structured reasoning over
a 1.5k-token JSON for this task, and the knowledge layer constrains it.

**Consequences.** Two API keys to provision in week 1. Groq model churn is
high (Llama 3.3 70B was removed with ~6 weeks' notice), so model ids are
config, not code, and the provider layer logs deprecation headers. JSON from
Cloudflare must be validated and repaired client-side.

---

## ADR-007 · Provider abstraction, fingerprint cache, quota mirroring, rules fallback

**Date:** 2026-10-05 · **Status:** accepted

**Decision.** As specified in `ARCHITECTURE.md` §6: one `LlmProvider`
interface; providers selected by env; results cached by a fingerprint of the
anonymised stack + CWV buckets + prompt version + KB version (TTL 14 days);
published limits mirrored in a `provider_usage` table so we stop *before*
429; deterministic rules-only output when no LLM is available.

**Alternatives.** Cache by exact snapshot (near-zero hit rate); no cache
(burns quota on identical stacks); LangChain-style framework (far more
surface than needed for one call type).

**Why.** Provider churn is the single most certain risk; the design makes
switching to Claude (or anything) a config change. The rules layer turns
"quota exhausted" into a degraded response instead of an error, and it is
also the grounding that keeps the LLM from inventing fixes.

**Consequences.** The knowledge layer must exist before the LLM is useful;
it is on the critical path (ROADMAP week 5).

---

## ADR-008 · Performance data from PageSpeed Insights, cached and stored as derived metrics only

**Date:** 2026-10-05 · **Status:** accepted

**Context (verified 2026-10-05).** PSI v5 is free, key recommended; the
commonly cited project quota is 25,000 queries/day and 400 per 100 s, but
Google no longer prints it in public docs (visible in Cloud Console).
Mobile and desktop need separate calls; 10–30 s each; failures surface as
HTTP 429/500 or `lighthouseResult.runtimeError`. Google APIs ToS forbid
building a PSI-equivalent for third parties, keeping cached copies longer
than permitted, and require attribution. The CrUX API is a separate free
endpoint (150 queries/min) returning only field data, fast.

**Decision.** One PSI call per strategy per URL per 24 h, `category=
performance` only, concurrency ≤ 2, async with retry. Store extracted
metrics and audit ids; keep raw JSON ≤ 24 h. Show "Data from Google
PageSpeed Insights" in the UI. Phase 2 may add the CrUX API for cheap daily
field-data monitoring.

**Alternatives.** Plugin-only data (weaker evidence); self-hosted
Lighthouse on the VPS (CPU-heavy, Chrome on a small VPS, maintenance);
user pastes PSI JSON (bad UX).

**Consequences.** Audits are ≥ 15 s; the plugin UI is built around polling.
Sites that block the Lighthouse user agent get "no lab data" and a
rules-adapted prompt.

---

## ADR-009 · Site-key authentication with domain verification, no user accounts

**Date:** 2026-10-05 · **Status:** accepted

**Decision.** One key per site, issued after the API verifies
`GET {site_url}/?perfloom_verify=1` returns the plugin's nonce. Key hashed
at rest. Per-key daily audit limit. Local/staging sites can run in "local
mode" without PSI.

**Alternatives.** No auth (anyone could burn our PSI and LLM quota on
arbitrary URLs); accounts + Clerk (ADR-002 says no users in MVP).

**Consequences.** When accounts arrive, sites are *claimed* by an owner via
a code shown in the plugin; the key model does not change.

**Update 2026-10-11.** Built as a challenge instead of an echoed nonce: the
API requests `?perfloom_verify=<random challenge>` and the plugin answers with
an HMAC of the challenge keyed with its token, so the token is never served
and a reader of the site cannot register it in the owner's place. Local mode
is granted when the API cannot reach the site; a reachable site that answers
wrongly or redirects is refused. The owner can register sites without the
challenge for test runs and concierge audits. Details in ARCHITECTURE.md §2.1.

---

## ADR-010 · Admin UI is PHP-rendered with vanilla JS, no React build step

**Date:** 2026-10-05 · **Status:** accepted

**Decision.** One admin page under *Tools*, PHP templates with core admin
markup, ~200 lines of vanilla JS for run/poll/render/vote. No
`@wordpress/scripts`, no bundler in the plugin. (The page moved out of
*Tools* into its own menu in ADR-021.)

**Alternatives.** React via `@wordpress/scripts` (nicer components, but a
build pipeline, larger ZIP and review surface, and a second JS toolchain
for a 1-page UI).

**Why.** Fastest path for a solo dev; Plugin Check and WPCS have less to
complain about. Revisit if phase 2 needs a richer UI.

---

## ADR-011 · Data minimisation: domain stops at our API, LLM gets stack + metrics only

**Date:** 2026-10-05 · **Status:** accepted

**Decision.** The table in `ARCHITECTURE.md` §4 is binding. The LLM payload
is produced by an allow-list mapper; a test asserts the mapper's fields
equal the opt-in text's list. No site title, content, users, emails, license
keys or IPs ever leave the site. Explicit opt-in before the first external
call (WP.org guideline #7).

**Why.** Agency customers' sites are not ours to leak, and the WordPress.org
review requires explicit consent plus a readme disclosure of every external
service.

---

## ADR-012 · One-click fixes deferred; interface and safety principles reserved

**Date:** 2026-10-05 · **Status:** accepted

**Decision.** MVP ships recommendations only. The result schema carries a
nullable `fix_id`; `Perfloom\Fix\FixInterface` (preview/apply/revert)
exists without implementations. Phase 2 fixes: options only via public
APIs, dry-run by default, receipts with 30-day rollback, version-range
gating, never triggered by the server.

**Why.** Fixes are the riskiest code in the product (they change client
sites) and the paying segment does the work themselves anyway. Deferring
removes ~⅓ of MVP effort and all "the plugin broke my site" support risk.

---

## ADR-013 · Distribute as ZIP during validation; submit to WordPress.org only after the gate

**Date:** 2026-10-05 · **Status:** superseded by ADR-023

**Context (verified 2026-10-05).** WP.org first review targets ≤ 1 week but
the end-to-end time depends on author response; Plugin Check "Plugin Repo"
errors block submission; 2FA required; every release gets a 6-hour automated
AI security review cooldown; guidelines #5 (no trialware/sandbox), #6
(SaaS allowed if the service is the real functionality), #7 (explicit
opt-in), #8 (no remote code) apply.

**Decision.** Weeks 1–10: ZIP from the landing page, hand-delivered to
testers. Submit to WP.org only after the validation gate, with `readme.txt`
"External services" section, opt-in screen, Plugin Check clean.

**Why.** A premature listing with a changing API and a thin knowledge layer
earns 1-star reviews that never go away; and the listing is not the
validation instrument for the *agency* hypothesis.

---

## ADR-014 · When we move to a paid LLM provider

**Date:** 2026-10-05 · **Status:** accepted

**Decision.** The first paid step is **not** Claude; it is Cloudflare
Workers Paid (~$5/month) which removes the daily neuron cap. Trigger for
that: uncached LLM demand exceeds 80 % of the combined free budget on 3 of
any 7 days, *or* a fallback-to-rules rate above 10 % of audits in a week.

Move the *primary* model to a paid frontier API (Claude via the Anthropic
API is the planned candidate; pricing to be checked at that time, not from
memory) when **any** of:
1. ≥ 3 paying customers or ≥ $50 MRR, so the model cost is covered by
   revenue rather than hope.
2. The validation gate passes and phase 2 (white-label reports) starts,
   because a report with the agency's logo on it needs the most reliable
   output quality we can buy.
3. Thumbs-down rate attributable to model quality (not KB gaps) stays
   above 20 % for two weeks on the free model.

**Why.** Cost should follow revenue, and the abstraction makes the switch a
config change (ADR-007). Prompt caching and per-audit cost estimates are
evaluated when the switch is made.

---

## ADR-015 · Keep the previous plugin conventions

**Date:** 2026-10-05 · **Status:** accepted

**Decision.** Namespace `Perfloom\`, prefix `perfloom_`, text domain
`perfloom`, single option `perfloom_settings`, WPCS, no runtime Composer.
Composer is used *as a dev dependency manager only* (WPCS 3.4, PHPStan 2 +
phpstan-wordpress, PHPCompatibilityWP, wp-phpunit), never shipped.

**Why.** These were correct and match WP.org review expectations; there was
nothing to gain from changing them. The one change: the old codebase had no
pinned PHP floor or compatibility tooling, which ADR-004/005 fix.

---

## ADR-016 · Assessment of the "agencies will pay" hypothesis

**Date:** 2026-10-05 · **Status:** accepted as a *hypothesis*, not a fact ·
superseded by ADR-023 (no paid plan)

**Assessment.** Plausible but unproven, and the weakest link is
*acquisition*, not willingness to pay. Agencies demonstrably pay for
multi-site tooling and client reporting (care-plan reporting is a known
category). But: (a) PSI is free and already gives recommendations, so the
product must be clearly more actionable per stack; (b) a free WP.org
plugin mostly attracts site owners, not agencies, so WP.org is a slow
channel for the paying segment; (c) with 0–2 warm contacts, reaching
agencies requires public concierge work and community presence, which costs
the owner's scarcest resource, time.

**Decision.** Treat it as H1–H4 in `VALIDATION.md` with explicit numeric
thresholds and a stop/pivot condition at week 10. Budget 2 h/week for
validation as scheduled roadmap items. If the gate fails, the fallback
outcome (free plugin as a lead magnet for the owner's own consulting) is
still worth the ~70 hours.

---

## ADR-017 · Rename the product from Stackbeam to Perfloom

**Date:** 2026-10-09 · **Status:** accepted

**Context.** A Swedish MarTech company already trades as "Stackbeam" and
`stackbeam.com` is a parked for-sale listing. The owner may sell the product
later, so the name must be one nobody else uses.

**Decision.** The product is **Perfloom**. Namespace `Perfloom\`, prefix
`perfloom_`, text domain and plugin slug `perfloom`, option
`perfloom_settings`, REST namespace `perfloom/v1`. ADR-015's conventions are
unchanged apart from the name.

**Checks on 2026-10-09.** `perfloom.com`, `.dev` and `.io` unregistered
(RDAP); no wordpress.org plugin, GitHub account or npm package by that
name; no company or product found by web search. A formal trademark search
(TMview, classes 9 and 42) is an owner task before registering the domains.

**Why now.** Nothing is released, so the rename is a mechanical find and
replace with no migration for users. The cost only grows from week 3.

---

## ADR-018 · Host the API on Railway Hobby, the landing page on Cloudflare Pages

**Date:** 2026-10-09 · **Status:** accepted · Supersedes the hosting part of
ADR-003

**Context.** ADR-003 put the API and the landing page on the owner's VPS
behind Caddy, pending a week-1 check that the VPS runs Docker. That check
never happened. The owner already pays for Railway's Hobby plan for other
work, so hosting there adds no new spend and removes a server to maintain.

**Decision.**
- API: one Railway service built from `api/Dockerfile`, unchanged. Railway
  terminates TLS for `api.perfloom.dev` (CNAME + TXT records), so Caddy is
  not used in production.
- Database: the SQLite file lives on a Railway volume mounted at
  `/app/data` (`DATABASE_PATH` unchanged).
- Deploy: manual `railway up` from the repo in week 3; from week 7 Railway
  builds from GitHub on every push to `main`. This replaces the planned
  GitHub Actions → GHCR → SSH pipeline.
- Landing page: static files from `landing/` on Cloudflare Pages (free),
  serving `perfloom.dev`. The waitlist form posts to the API.
- `docker-compose.yml` and `Caddyfile` stay in the repo for prod-like local
  runs and as the ready-made way back to a VPS.

**Facts checked on 2026-10-09** (Railway docs). Hobby is $5/month and
includes $5 of usage; RAM $10/GB/month, CPU $20/vCPU/month, volume storage
$0.15/GB/month. One volume per service, 5 GB max on Hobby. A service with a
volume has a short downtime on every redeploy, even with a health check.
Images that run as a non-root user hit permission errors on the volume
unless `RAILWAY_RUN_UID=0` is set. Volume backups exist (daily kept 6 days,
weekly 27 days, monthly 89 days); the docs do not say which plans get them.

**Alternatives.**
- *Owner's VPS (ADR-003)*: $0, but the owner patches and monitors the
  server, and Docker support is still unconfirmed.
- *Fly.io / Koyeb free tiers*: free, but a new account, and free tiers move.
- *Cloudflare Workers + D1*: rejected in ADR-003 for the runtime
  constraints; still true.
- *Landing page on Railway too*: possible behind the API, but Pages is free,
  global and keeps the landing page up when the API is redeploying.

**Why.** No new cost, no server to maintain, and the Docker image stays the
unit of deployment, so moving to a VPS later is about an hour of work.

**Consequences.**
- The "$0 infrastructure" constraint becomes "no new spend": the $5/month
  is already paid. One idle Node container is expected to stay inside the
  included $5; check usage on the Railway dashboard after week 3.
- The runtime image runs as `node`, so the week-3 deploy either sets
  `RAILWAY_RUN_UID=0` or fixes the volume's ownership at start-up.
- The landing page and the API are on different origins, so
  `POST /v1/waitlist` needs CORS for `perfloom.dev` (that route only).
- Redeploys cause seconds of downtime; the plugin already handles an
  unreachable API (R-09).
- Backups: turn on Railway's daily volume backup if Hobby offers it, and
  keep the nightly `sqlite3 .backup` + off-box copy from week 7, so one
  vendor is never the only copy of the data.
- The week-1 "confirm the VPS runs Docker" task and risk R-10 are closed.

**Update 2026-10-09.** Railway is the *interim* host. The owner intends to
move the API to their own VPS later; no date or trigger is set yet. Until
then, keep `docker-compose.yml` and `Caddyfile` working (the `docker compose
up` run in `CONTRIBUTING.md` exercises them) so the move stays a
redeploy, and avoid Railway-only features the VPS could not replace. When
the move happens, it gets its own ADR.

---

## ADR-019 · Business documents live outside git

**Date:** 2026-10-09 · **Status:** accepted · Narrows ADR-001

**Context.** ADR-001 put every plan and validation note in the repo. The repo
now holds pricing hypotheses, go/stop thresholds, business risks and soon
interview notes with real people and concierge reports on client sites. The
owner may sell the product or open-source the plugin later, and does not want
that material in git history. A second private repository was considered
and declined by the owner.

**Decision.**
- Technical documents stay in git: `ARCHITECTURE.md`, `DECISIONS.md`,
  `CONTRIBUTING.md`, `ROADMAP.md`, the product scope in `PRD.md`, the
  technical and operational risks in `RISKS.md`, and the concierge report
  template (format only).
- Business material lives in `private/` at the repo root, listed in
  `.git/info/exclude`: `VALIDATION.md`, `MARKET.md` (paying-user hypothesis,
  weak spots, go-to-market, validation gate and business signal, split out
  of `PRD.md`), `RISKS-BUSINESS.md` (R-01, R-07, R-08 and later business
  risks), `research/`, `interviews/`, `reports/`, `log.md`.
- Tracked docs may point to `private/` files but never copy their content.
  Mentions of `VALIDATION.md` in earlier ADRs now mean `private/VALIDATION.md`.

**Alternatives.**
- *Everything in git (ADR-001 as is)*: rejected by the owner (privacy, sale).
- *Second private repository*: versioned and backed up, but declined by the
  owner as one more thing to manage.
- *The whole `docs/` folder out of git*: rejected; the code and tests rely on
  the technical docs, and they are part of what a buyer gets.

**Consequences.**
- `private/` has no version history and no remote backup. ADR-001's lesson
  (the previous codebase was lost) applies to it: the owner keeps a backup
  copy outside the laptop (cloud drive or Time Machine).
- Earlier versions of `VALIDATION.md` and the moved `PRD.md` sections remain
  in git history. That is acceptable while the repo is private; rewrite the
  history before the repo is ever made public.
- A fresh clone has no `private/` folder; add `private/` to
  `.git/info/exclude` before restoring it from the backup.

---

## ADR-020 · One domain: perfloom.com

**Date:** 2026-10-09 · **Status:** accepted · Replaces `perfloom.dev` in
ADR-017 and ADR-018

**Context.** ADR-017 planned to register `perfloom.com` and `perfloom.dev`,
and ADR-018 put the landing page on `perfloom.dev` and the API on
`api.perfloom.dev`. The owner wants a single domain.

**Decision.** Register only `perfloom.com`, at Cloudflare Registrar (the
landing page and email routing are on Cloudflare anyway). The landing page is
`perfloom.com`, the API `api.perfloom.com`, the contact address
`hello@perfloom.com`. Mentions of `perfloom.dev` in earlier ADRs now mean
`perfloom.com`.

**Why `.com`.** Agency owners and site owners type and trust `.com` by
default, and the `.com` carries most of the name's value if the product is
sold. `.dev`'s built-in HTTPS adds nothing, since Cloudflare and Railway serve
HTTPS anyway.

**Consequences.** Someone else could register `perfloom.dev`; low risk, as
people rarely type it, and buying it later stays an option. The
`api.perfloom.com` DNS record must be DNS-only (not proxied by Cloudflare),
or the API sits behind two proxies and `TRUST_PROXY_HOPS=1` picks the wrong
client IP.

---

## ADR-021 · Admin page gets its own menu and tabs

**Date:** 2026-10-17 · **Status:** accepted · Replaces "under *Tools*" in
ADR-010 and PRD §4.1

**Context.** On the first public test site the owner could not find the page
under *Tools → Perfloom*, and once an audit had run the page was one long
scroll: opt-in, buttons, scores, ten recommendation cards, history and the
detected stack.

**Decision.** A top-level *Perfloom* menu item (`add_menu_page`, the
`dashicons-performance` icon, WordPress's default position) and an *Open*
link on the Plugins screen. The page is split into core `nav-tab` tabs:
*Audit* (opt-in, buttons, latest result), *History*, *Site stack* and
*Data & privacy* (who receives what and the field list, also after the
opt-in). All tabs are rendered at once and the script switches them without a
reload, so a running audit keeps polling; `?tab=` in the address keeps a
reload or a shared link on the same tab. The old `tools.php?page=perfloom`
address redirects to the new one.

**Alternatives.** Keep *Tools* and add a dashboard widget (still hidden, and
one more surface). Separate admin pages per section (a reload per click stops
the polling, and more menu entries for a one-screen tool).

**Consequences.** One more top-level menu item in a crowded menu; acceptable
for a tool the admin opens after every fix. Still no build step (ADR-010).

## ADR-022 · Deploys run from CI, not from the hosts' Git integrations

**Date:** 2026-10-31 · **Status:** accepted · Refines the week-7 deploy plan
in ADR-018

**Context.** Both halves were deployed by hand (`railway up`, `wrangler pages
deploy`), so a merged fix could sit undeployed: the privacy-page update of
2026-10-20 went live eleven days after its merge. The Pages project was
created by direct upload, and Cloudflare does not let such a project switch
to its Git integration later.

**Decision.** Deploy jobs at the end of `ci.yml`, on pushes to `main` only.
They wait for every check (plugin lint, analysis and tests, API tests, the
Docker build), then deploy only the folder that changed since the previous
push: the API with the Railway CLI and a project token for the production
environment, the landing page with Wrangler and a Pages-only API token. The
CLIs are pinned to exact versions. Without its secret a deploy step prints a
notice and succeeds, so `main` never turns red over a missing secret. On
`main`, CI runs queue instead of cancelling each other, so a deploy is never
stopped halfway.

**Alternatives.** Railway's GitHub integration with "wait for CI" (works, but
it is a Railway-only feature, against the ADR-018 note to avoid those, and
it cannot tell an API change from a plugin-only change, so every merge would
redeploy and cost seconds of downtime). A new Pages project connected to Git
(a second project and a domain move for the same result).

**Why.** One place decides what is fit to ship (the same checks that gate a
pull request), deploys follow the code that changed, and the commands are
the ones already used by hand, so nothing new ties us to either host.

**Consequences.** Two secrets in GitHub (`RAILWAY_TOKEN`,
`CLOUDFLARE_API_TOKEN`) and one variable (`CLOUDFLARE_ACCOUNT_ID`), in the
`production` environment. A merge that touches only the plugin or the docs
deploys nothing. Moving the API to a VPS later replaces one job.

---

## ADR-023 · No paid plan: the plugin stays free and takes donations; submit to WordPress.org now

**Date:** 2026-12-07 · **Status:** accepted; the donation channel (Ko-fi)
was replaced by ADR-024 · Supersedes ADR-013 and ADR-016;
changes the consequences of ADR-002 and step 2 of ADR-014

**Context.** The build runs behind plan (see the 2026-11-16 note in
`ROADMAP.md`). A paid agency plan needs accounts, billing, monitoring and
reports, which is months of work at 6–8 h/week, and the validation it
depended on has not started. Meanwhile the free plugin is close to done.

**Decision.** There will be no subscription or paid plan. Every feature is
free for every site. Perfloom accepts donations through Ko-fi
(`https://ko-fi.com/perfloom`): the `Donate link` in `readme.txt`, a
*Donate* link in the plugin's row on the Plugins screen, and one line at the
bottom of the Perfloom admin page. No notices, no pop-ups, no prompts after
an audit, nothing that nags. The agency waitlist on perfloom.com closes; the
early-access list becomes "tell me when it is on WordPress.org". The plugin
goes to WordPress.org as soon as the release checklist in `ROADMAP.md` is
done, without a separate tester beta.

**Alternatives.** Keep the paid-plan path behind the validation gate (keeps
months of unbuilt scope on the plan for an unproven hypothesis). Freemium
with a Pro add-on (the same billing work, and WP.org guideline #5 forbids
locking features in the free plugin). GitHub Sponsors (donors need a GitHub
account and the repository is private). Buy Me a Coffee (takes a fee that
Ko-fi does not on one-off donations).

**Why.** Shipping the free plugin is the part that is almost done and the
part users can judge. Donations need no code beyond a link, keep the plugin
inside the WordPress.org rules on upselling, and match what the product is:
advice, not a service with tiers.

**Consequences.**
- `CONTRIBUTING.md`'s "no billing" stays true; donations are an outside
  link, never code that takes payments.
- Running costs (Railway Hobby, later Cloudflare Workers Paid) are paid by
  the owner and, if they come, by donations. ADR-014 step 2's "paying
  customers / MRR" trigger reads as "donations cover the paid model's cost".
- Existing agency-waitlist signups stay until they unsubscribe; the API
  still accepts the `agency` interest so old data keeps its meaning, but no
  page sends it.
- The validation-gate week in `ROADMAP.md` is dropped; feedback after
  release comes from WordPress.org reviews, support threads and thumbs-down
  votes.
- The owner creates the Ko-fi page; until it exists the links point to a
  page that does not resolve, so the landing page is deployed only after it
  does.

---

## ADR-024 · Donations go to a monobank jar, not Ko-fi

**Date:** 2026-12-09 · **Status:** accepted · Replaces the channel named in
ADR-023

**Context.** ADR-023 chose Ko-fi. Stripe does not pay out in the owner's
country, and PayPal would not link the owner's bank card.

**Decision.** The single donation link, `Perfloom\DONATE_URL` in the plugin,
points to a hryvnia monobank jar. The same link is used for the
`Donate link` in `readme.txt`, the Plugins screen, the admin page card and
perfloom.com. The jar is named "Perfloom hosting" and its payout is protected
with a Diia signature. Nothing else in ADR-023 changes.

**Alternatives.** Ko-fi with PayPal (card linking failed); Ko-fi with Stripe
(not available); a dollar jar (monobank gives no shareable link for it);
Patreon (a membership product, and a payout through Payoneer).

**Consequences.**
- Foreign supporters pay by card in hryvnia and their bank converts; the page
  is Ukrainian-first.
- The privacy page names the jar and what the bank statement shows.
- No supporter list or messages like Ko-fi had. If the volume grows, or the
  owner registers a business, the channel is a one-constant change.
- Tax treatment of donations is the owner's to settle with an accountant.


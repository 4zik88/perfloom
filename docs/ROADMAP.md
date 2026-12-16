# Perfloom — Roadmap (MVP, weeks 1–12)

Status: draft for approval · Last updated: 2026-12-07

Budget: 6–8 h/week, call it 7. Of those, ~5 h build and ~2 h validation
from week 2 on. Total through week 10 ≈ 70 h. Weeks are calendar weeks
starting Monday 2026-10-06; if a week is lost, everything shifts, nothing
gets squeezed.

**Schedule change, 2026-11-16.** Week 7 runs longer, through December 20,
because the build hours fell behind plan. December 21 to January 10 is a
holiday pause. Release 0.1.0 to testers moves to January 2027, and every
week after it shifts by the same amount. The scope does not change.

**Plan change, 2026-12-07 (ADR-023).** No paid plan: the plugin stays free
and takes donations through a monobank jar. The tester beta, the pricing emails and
the validation gate are dropped. Week 7 now ends with the WordPress.org
submission; the knowledge-base work and prompt tuning continue while the
review runs and after the holiday pause.

Each week has a **Done when** line that can be checked by someone else. If
Friday arrives and it is not done, the next week starts with finishing it,
not with the next item. Week 10 is a deliberate buffer.

What comes after week 10 is a list of ideas, not a plan; there is no paid
phase (ADR-023).

---

## Phase 0 — Foundations

### Week 1 (Oct 6–12) · Repo, environments, accounts

Build (~5 h):
- [x] `git init`, GitHub repo (private), `.gitignore`, commit all `docs/`.
      Branch protection is not available for private repos on the free
      GitHub plan; rule instead: `main` changes only through green PRs.
- [x] Repo layout from `docs/CONTRIBUTING.md`; `plugin/` with `perfloom.php` header,
      autoloader, empty *Tools → Perfloom* page.
- [x] `plugin/.wp-env.json` (ports 8890/8891, dev PHP 8.3, tests PHP 8.1 +
      WP 6.6); `composer.json` dev tooling; `phpcs.xml.dist`,
      `phpstan.neon.dist`; `composer lint` and `composer analyze` pass on the
      skeleton.
- [x] `api/` skeleton: Fastify + TS + zod config, `GET /healthz`, Drizzle +
      SQLite with first migration (`sites`, `jobs`), Dockerfile,
      `docker-compose.yml` with Caddy, `.env.example`.
- [x] `.github/workflows/ci.yml`: plugin lint + analyze on PHP 8.1/8.3; API
      lint + typecheck + test.

Accounts and checks (~2 h, start early, approvals take time):
- [x] ~~Confirm the VPS runs Docker~~: no longer needed, the API goes to
      Railway Hobby (ADR-018).
- [x] Register `perfloom.com` at Cloudflare Registrar, with `hello@perfloom.com` forwarding
      (one domain only, ADR-020). Done 2026-10-10.
- [ ] Cloudflare account → Workers AI API token; Groq API key; Google Cloud
      project → PSI API key. Store in a password manager, never in the repo.
- [ ] Enable 2FA on GitHub and wordpress.org accounts.

**Done when:** `git push` triggers a green CI; `npx wp-env start` shows a
WordPress site with *Tools → Perfloom* rendering "Perfloom 0.0.1"; `curl
localhost:3100/healthz` returns `{"ok":true}`; the four API keys exist.

---

## Phase 1 — Detector (the part that only works inside WordPress)

### Week 2 (Oct 13–19) · StackDetector core

- [x] `Snapshot` value object + JSON serialisation; `DetectorInterface`.
- [x] Detectors: `Theme` (+parent), `PageBuilder`, `CachePlugin`,
      `Environment` (PHP/WP/server, object cache, active plugin count).
- [x] `GET /wp-json/perfloom/v1/stack` (manage_options) returning the
      snapshot; a debug table on the admin page.
- [x] Fixture-based PHPUnit tests for each detector via wp-env tests env.

Validation (~2 h):
- [x] Concierge report template (format identical to the future plugin
      output): `docs/validation/concierge-report-template.md`.
- [ ] Pick the first 2 target sites (own clients). *(owner)*

**Done when:** on the wp-env site with Elementor, LiteSpeed Cache and
WooCommerce installed, the snapshot JSON names all three with versions;
tests pass on PHP 8.1 and 8.3 in CI.

### Week 3 (Oct 20–26) · Detector completeness + landing page

- [x] Detectors: `ImageOptimizer`, `KeyPlugins`.
- [x] Detector: `Cdn` (headers + plugins), together with the home-page fetch
      below.
- [x] `CacheSettings` readers (whitelisted booleans) for LiteSpeed Cache,
      WP Rocket, W3 Total Cache; others return `null` settings gracefully.
- [x] Home-page asset counts via one server-side fetch (non-fatal on failure).
- [x] Landing page (`landing/`): plain HTML, two CTAs, qualifying waitlist
      question; `POST /v1/waitlist` on the API with honeypot + IP limit.
- [x] Deploy the API to Railway (`railway up`, volume at `/app/data`,
      custom domain `api.perfloom.com`) and the landing page to Cloudflare
      Pages (`perfloom.com`); CORS on `POST /v1/waitlist` for the landing
      origin (ADR-018). Manual deploy this week; deploy on push in week 7.
      Railway variables: `TRUST_PROXY_HOPS=1`, `LANDING_ORIGINS`,
      `RESEND_API_KEY`, `ADMIN_PASSWORD`, and `RAILWAY_RUN_UID=0` so the
      process can write to the root-owned volume; `api.perfloom.com`
      DNS-only. The Pages project is a classic Pages project (created with
      `wrangler pages project create --force`, which skips the move to
      Workers). Done 2026-10-10.
- [x] Owner notifications: one email per signup, daily digest with the list
      as CSV (also the off-site backup until week 7), password-protected CSV
      export. Resend domain verified (DKIM, `send.` subdomain, DMARC
      `p=none`). Done 2026-10-10.
- [x] Welcome email to each new signup from `hello@perfloom.com` (replies
      reach the owner), with a one-click unsubscribe link and RFC 8058
      headers; unsubscribing deletes every signup of the address and tells
      the owner to remove it from the digest copies. Done 2026-10-15.

Validation: deliver concierge report #1 and #2; log notes.

**Done when:** landing page is live over HTTPS and a test signup lands in
the `waitlist` table; snapshot for the Elementor + LiteSpeed test site
includes the three LiteSpeed settings booleans.

---

## Phase 2 — The API that turns a snapshot into advice

### Week 4 (Oct 27–Nov 2) · Sites, audits, jobs, PageSpeed Insights

- [x] `POST /v1/sites` with domain verification (`?perfloom_verify`
      challenge responder in the plugin), key issuance (hashed), local mode,
      owner-only `POST /v1/admin/sites` for sites without the plugin.
- [x] `POST /v1/audits` → job; `GET /v1/audits/:id`; worker loop with
      backoff; per-site daily limit. Snapshot schema shared with the plugin
      as a contract test.
- [x] PSI client: mobile + desktop, `category=performance`, timeout, retry,
      `runtimeError` handling, 24 h cache, metrics extraction + CWV buckets,
      usage tracking in `provider_usage`.
- [x] vitest coverage for the job state machine and PSI parsing (recorded
      fixtures, `api/scripts/record-psi-fixture.ts`).

Validation: post the first concierge finding as content (LinkedIn/X);
identify 3 public targets (Reddit/FB threads) for free audits.

**Done when:** a curl sequence (register → submit snapshot → poll) returns
`status: done` with mobile and desktop LCP/INP/CLS for a public site, and a
second submit within 24 h is served from the PSI cache.

### Week 5 (Nov 3–9) · Knowledge layer v1 + LLM layer

- [x] `knowledge/*.yaml` schema + loader + validation at boot.
- [x] Rules v1: generic CWV rules, LiteSpeed Cache, WP Rocket, Elementor,
      WooCommerce, image-optimiser-missing, no-object-cache, PHP < 8.2
      (3–8 rules each). Source: the owner's own checklists + concierge
      findings.
- [ ] Owner review of rules v1 before the beta: wording, thresholds and every
      menu path checked against the current LiteSpeed Cache, WP Rocket,
      Elementor and WooCommerce versions.
- [x] Rules-only evaluator producing a valid `AuditResult`.
- [x] `LlmProvider` interface; `cloudflare` and `groq` providers (shared
      OpenAI-compatible base); prompt v1; zod result schema; repair retry.
- [x] Fingerprint cache; quota mirroring with 20 % margin; fallback chain
      cloudflare → groq (model rotation) → rules.

**Done when:** the week-4 snapshot yields a schema-valid LLM result citing
only KB entries; with `LLM_PROVIDER=none` the same request returns a
`degraded` rules-only result; an identical snapshot hits the cache (DB
`hits` increments, no provider call in logs).

### Week 6 (Nov 10–16) · Plugin ↔ API, the full loop in wp-admin

- [x] Opt-in screen with the exact data list (generated from the allow-list
      mapper's field list; test asserts equality): `Payload::fields()`
      rendered on Tools › Perfloom, with who receives what.
- [x] Make real-world snapshots pass the API's strict schema before the
      plugin sends any: lower-case plugin and theme slugs, `null` for a
      version header that is not a plain version (`1.0 beta`), product name
      in `server_software` capped at 61 characters; a contract fixture with
      such messy headers.
- [x] `Perfloom\Api\Client`; registration flow (`Verification::issue_token()`
      before `POST /v1/sites`, `clear_token()` after it); error states (unverifiable
      site → local mode; API down → message + last result).
- [x] Decide how a re-audit after a fix gets fresh PageSpeed data: two
      buttons, each with a line on when to use it. *Run audit* may serve
      the 24-hour cache; *Re-check after a fix* sends `fresh: true` and
      PageSpeed measures again.
- [x] API: `POST /v1/audits/:id/feedback` and the `feedback` table.
- [x] *Run audit* → REST proxy → poll every 3 s → render: CWV summary,
      recommendations with impact/effort/steps/caveats, degraded banner,
      cache notice, PSI attribution.
- [x] Thumbs up/down → feedback endpoint. Local history (last 10).
- [x] Before the beta: a section on audit data in perfloom.com/privacy
      (it covers the waitlist only); `readme.txt` links to it.

Validation: send pricing-question emails to any qualifying signups so far.

**Done when:** on wp-env against the local API, clicking *Run audit* shows
recommendations in under 60 s, a vote is stored in `feedback`, and
switching the API off produces a readable error, not a white screen.

---

## Phase 3 — Make it real

### Week 7 (Nov 17–Dec 20) · Production and the WordPress.org release

Production:
- [x] Deploy on push: the CI jobs (ADR-022) have the `production` secrets
      and variable; a merge touching `api/` or `landing/` deploys by itself
      (checked 2026-12-11).
- [x] Nightly SQLite backup + off-box copy (Cloudflare R2, 31 nights).
- [ ] UptimeRobot on `api.perfloom.com/healthz`.
- [x] A real site runs a production audit from its wp-admin against
      `api.perfloom.com`: plugin 0.1.0 on a live Elementor / LiteSpeed
      site, advice text free of code identifiers.

Donations (ADR-023):
- [x] *Donate* link on the Plugins screen and one line on the admin page;
      `Donate link` in `readme.txt`; agency plan removed from perfloom.com.
- [x] Donation jar created (owner); links switched to it (ADR-024); the
      landing page is deployed.

Release 0.1.0:
- [x] `readme.txt` complete: description, installation, FAQ, changelog,
      *External services*; `Stable tag`, the plugin header and `VERSION`
      at 0.1.0. (The screenshots list needs the images below.)
- [x] `languages/perfloom.pot` generated with `wp i18n make-pot`.
- [x] `scripts/build-plugin-zip.sh`: production ZIP without tests, dev
      tooling or `vendor`; fails if the three version numbers disagree.
- [x] Plugin Check reports zero errors on the ZIP (WordPress 7.2); PHPUnit
      passes on WP 6.6 / PHP 8.1 in CI.
- [x] Directory assets in `directory-assets/`: icon (256 and 128 px),
      banner (1544×500 and 772×250), four screenshots of the admin page.
- [x] `readme.txt` checked with the WordPress.org readme parser and the
      code with the WordPress Coding Standards (PHPCS, ESLint, Stylelint):
      no errors.
- [x] Tags `plugin-v0.1.0` and `api-v0.1.0`.
- [x] Submitted at wordpress.org/plugins/developers/add on 2026-12-09; the
      automated scan passed, status *Awaiting Review* (slug `perfloom`).

**Done when:** the plugin is submitted to WordPress.org, Plugin Check is
clean, and one real site has run a production audit. (Met on 2026-12-09.)

Holiday pause Dec 21–Jan 10. If the review team writes during the pause,
answer within a day; fixes go out as 0.1.x.

### Week 8 (Jan 11–17, 2027) · Live on WordPress.org

- [x] Plugin approved 2026-12-11 (ownership verified by a DNS record);
      first release and assets committed to the WordPress.org SVN, tag
      0.1.0; the public page and *Plugins › Add New* show it.
- [x] Email the early-access list once, with the directory link (sent
      2026-12-11 to the 3 addresses on it, `announce-cli`).
- [x] Community post #1 in r/WordPressPlugins with the directory link
      (2026-12-12).
- [ ] r/Wordpress allows one post about a free plugin, titled `[PROMO]`:
      keep it for when a real site has given feedback.

**Done when:** the plugin installs from *Plugins › Add New* and the
early-access email is sent.

### Week 9 (Jan 18–24) · KB expansion

- [x] KB: W3 Total Cache rules (its settings reader already existed).
- [x] KB: WP Fastest Cache settings reader and rules.
- [x] KB: WP Super Cache settings reader (caching on or off) and rules.
- [x] Plugin 0.1.1 released 2026-12-13: trunk and tag in SVN, the directory ZIP
      is identical to the built one, tag `plugin-v0.1.1`.
- [x] KB: Autoptimize settings reader and rules.
- [x] KB: Speed Optimizer (SiteGround) settings reader and rules.
- [x] KB: WP-Optimize settings reader and rules.
- [x] Plugin 0.1.2: readers for Autoptimize, Speed Optimizer and WP-Optimize.
- [ ] KB: remaining cache plugins (Breeze, Cache Enabler, Hummingbird,
      Perfmatters, FlyingPress, NitroPack), image optimisers,
      Divi/Bricks/WPBakery basics.
- [x] LiteSpeed Cache rule that names the JS delay setting for slow
      interactions; the advice wording no longer reads "INP is needs
      improvement" (prompt audit.v1.2).
- [ ] Rules from the first thumbs-down votes and support threads.

**Done when:** every cache plugin the detector recognises has at least one
KB rule with steps.

### Week 10 (Jan 25–31) · Prompt tuning and buffer

- [ ] Prompt tuning against the concierge reports as golden fixtures (does
      the LLM reach the same top-3 as the human?); the comparison recorded
      in `private/`.
- [ ] Whatever slipped, plus stability fixes. Community post #2 (Facebook
      speed group). No new features.

**Done when:** all boxes above are ticked or moved, with a reason, to the
list below.

---

## After week 10

Ideas, not commitments, in the order users ask for them: more stacks in
the knowledge base, auditing pages other than the home page, a printable
report. None of them becomes paid (ADR-023).

---

## Transition to a paid AI provider (from ADR-014)

| Step | Trigger | Action | Cost |
|---|---|---|---|
| 1 | Uncached LLM demand > 80 % of free budget on 3 of 7 days, or rules-fallback > 10 % of audits in a week | Enable Cloudflare Workers Paid; raise `limits` in config | ~$5/month + fractions of a cent per audit |
| 2 | Donations cover the paid model's monthly cost, **or** model-quality thumbs-down > 20 % for 2 weeks (ADR-023) | Add the `anthropic` provider, set as primary, keep Cloudflare as fallback; check current pricing and prompt caching at that time | covered by donations |

Monthly chore, every first Monday: re-check the free limits and training
policies of Cloudflare, Groq and whatever else is in config; update
ADR-006 if anything moved.

## Weekly rhythm

- One 3 h block for build, one 2 h block for build, one 2 h block for
  validation and admin. Put them in the calendar.
- Friday: tick the boxes here, push, write one line in `private/log.md`
  with the week's numbers (audits, signups, thumbs).

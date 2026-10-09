# Perfloom — Product Requirements (MVP)

Status: draft for approval · Owner: Slava · Last updated: 2026-10-09

This document is the source of truth for *what* we build first and, just as
important, what we refuse to build until there is evidence someone will pay.
Architecture lives in `ARCHITECTURE.md`, the reasoning behind each choice in
`DECISIONS.md`, the schedule in `ROADMAP.md`.

## 1. Problem

WordPress performance work is stack-specific. The same Lighthouse warning
("Reduce unused JavaScript", "Serve images in next-gen formats") means a
different concrete action on an Elementor + LiteSpeed Cache site than on a
Gutenberg + WP Rocket + Cloudflare site. Today the people who own or maintain
WordPress sites get one of three things:

1. **Generic tool output** (PageSpeed Insights, GTmetrix): correct, but it
   does not know the site runs LiteSpeed Cache and that the fix is a checkbox
   in *Page Optimization → CSS Settings*.
2. **A performance plugin's own dashboard** (WP Rocket, NitroPack, Perfmatters):
   knows its own settings, blind to everything else on the stack and biased
   toward its own upsell.
3. **A human expert** (people like Slava): accurate and stack-aware, expensive,
   not scalable, and the advice lives in a one-off email or Google Doc.

The gap: *stack-aware, plain-language, prioritised recommendations that live
where the work happens (wp-admin), with evidence (real field and lab data) and
a repeatable report the maintainer can hand to whoever pays the invoice.*

## 2. Target users

### Primary (the ones we believe will pay)

**Freelancers and small agencies (1–10 people) maintaining 5–100 WordPress
sites for clients.** They sell "care plans" and performance work. They need
(a) fast triage of a new client site, (b) something to show the client that
justifies the invoice, (c) early warning when a site regresses.

Hypothesis to validate: they will pay for white-label PDF reports and
multi-site CWV monitoring. *This is unproven.* See `VALIDATION.md` for how we
test it and what number means "proceed".

### Secondary (free users, acquisition channel)

**Site owners / in-house marketers** who install a free plugin because their
PageSpeed score is red. They almost never pay for tooling, but they generate
installs, reviews, and word of mouth on WordPress.org. We serve them with the
free tier and do not design paid features for them in MVP.

### Explicitly not targeted in MVP

- Enterprise / WordPress VIP.
- Non-WordPress sites.
- Hosting companies wanting an embedded tool (interesting later, not now).

## 3. Value proposition

> Install one plugin, click *Run audit*, and in under a minute get a
> prioritised, plain-English list of what to change **in the plugins and theme
> you actually have**, backed by real Core Web Vitals data.

What makes it defensible is not the LLM call — anyone can do that. It is the
combination of:

- **StackDetector**: reliable fingerprinting of theme, page builder, cache
  plugin, CDN, image optimiser, key plugins *and their relevant settings*
  from inside WordPress (where the data is exact, not guessed from HTML).
- **A curated knowledge layer** of known fixes per stack component that the
  LLM is grounded in, so recommendations are correct and specific, not
  hallucinated.
- **Evidence**: field data (CrUX) and lab data (Lighthouse) from the
  PageSpeed Insights API attached to each recommendation.

Honest assessment of weak spots (see also `RISKS.md`):

- The recommendation quality ceiling is set by the knowledge layer, not the
  model. Building and maintaining that is Slava's domain expertise and is the
  real product work. If it is thin, the product is a worse PageSpeed
  Insights.
- PageSpeed Insights already gives free recommendations. The product must be
  noticeably *more actionable* for the stack, or nobody switches.
- Without one-click fixes the plugin is "advice only". That is acceptable for
  the paying segment (they do the work anyway) but weaker for site owners.
  Fixes are deferred, not cancelled.

## 4. MVP scope

Constraints that shaped this scope (from the 2026-10-05 interview):
6–8 h/week, $0 infrastructure, no designer, plugin + thin API only, no
one-click fixes, free LLM tier, anonymised data, English UI, global market.
(Since ADR-018, "$0" means no new spend: the API runs on the Railway Hobby
plan the owner already pays for.)

### 4.1 In scope

**Plugin (`perfloom`, free, GPL-2.0-or-later)**

- One admin page under *Tools → Perfloom* (no custom top-level menu in MVP).
- **StackDetector**: detects and reports
  - active theme (+ parent), page builder (Elementor, Divi, Beaver Builder,
    Bricks, WPBakery, Gutenberg-only, Oxygen),
  - cache / optimisation plugin (LiteSpeed Cache, WP Rocket, W3 Total Cache,
    WP Super Cache, WP Fastest Cache, Autoptimize, Perfmatters, FlyingPress,
    NitroPack, Breeze, Hummingbird, SiteGround Optimizer),
  - CDN signal (Cloudflare via headers/plugin, BunnyCDN, QUIC.cloud,
    Jetpack CDN),
  - image optimiser (ShortPixel, Imagify, Smush, EWWW, Optimole, LiteSpeed
    built-in, WebP Express),
  - key heavy plugins (WooCommerce, Yoast/RankMath, Jetpack, Elementor Pro,
    Contact Form 7, WPML, Slider Revolution, Wordfence); Elementor Pro is
    reported on the Elementor page-builder entry (`meta.pro`), not twice,
  - environment: PHP version, WP version, server software, object cache
    present, active plugin count, total enqueued scripts/styles on home page,
  - a small, whitelisted set of *relevant settings* from the detected cache
    plugin (e.g. is CSS/JS minification on, is lazy-load on, is page cache on).
- **Audit flow**: user clicks *Run audit* → plugin collects the stack snapshot
  → calls the Perfloom API → API fetches PageSpeed Insights (mobile +
  desktop) for the home page → API asks the LLM for recommendations grounded
  in the snapshot + metrics + knowledge layer → plugin renders the result.
- **Result UI**: CWV summary (LCP, INP, CLS, field + lab), 5–10 prioritised
  recommendations, each with: title, why it matters for *this* site, exact
  steps for the detected plugin, expected impact (high/med/low), effort
  (minutes/hours). Thumbs up / down on each recommendation (this is our
  primary quality signal).
- **Privacy by design**: the plugin shows exactly what will be sent before the
  first audit and requires an explicit opt-in. The domain is sent only to the
  Perfloom API (needed for PageSpeed Insights); it is *never* forwarded to
  the LLM. See `ARCHITECTURE.md` §Data sent off-site.
- **Site key**: one API key per site, issued by the API on first opt-in, stored
  in `perfloom_settings`. No user accounts in MVP.
- **Free-tier limits**: N audits per site per day (N decided by provider
  quota, see `ARCHITECTURE.md`), with a clear message when the limit is hit
  and when the audit is served from cache.
- Audit history: last 10 audits stored locally in the site (one option / small
  custom table), so a maintainer can see "before / after".

**API (`api.perfloom.dev`, Node + TypeScript, single container on Railway)**

- `POST /v1/audits` and `GET /v1/audits/:id` (async, polled by the plugin).
- PageSpeed Insights client with per-URL daily cache.
- LLM provider abstraction with config-selected provider, response cache keyed
  by normalised stack fingerprint + metrics bucket, queue, and graceful
  quota-exhausted behaviour.
- Knowledge layer v1: a versioned YAML/JSON file of fix patterns per stack
  component, maintained in the repo.
- Feedback endpoint for thumbs up/down.
- Minimal ops: health endpoint, structured logs, daily backup of the DB.

**Go-to-market minimum**

- Landing page on `perfloom.dev` with a waitlist form for the *agency plan*
  (white-label reports + monitoring) — this is the validation instrument.
- Plugin distributed as a ZIP from the landing page during validation;
  WordPress.org submission after validation criteria are met.

### 4.2 Explicitly out of scope for MVP

These are not "later if time permits". They are not built until
`VALIDATION.md` thresholds are met.

- Web dashboard, user accounts, login (no Next.js, no Clerk).
- Billing of any kind (no Paddle). Nobody can pay in MVP; we collect intent.
- One-click fixes, dry-run, rollback. The *architecture* reserves a place for
  them (see `ARCHITECTURE.md` §Future: fixes) but no code.
- White-label PDF reports (we validate demand with the waitlist first).
- Scheduled monitoring / alerts / email digests.
- Multi-site management from one place.
- Auditing pages other than the home page.
- Paid LLM providers (trigger conditions in `ROADMAP.md`).
- Translations. Strings are i18n-ready only.
- Any REST/webhook integration for third parties.
- Self-hosted / white-label API for agencies.

### 4.3 Deliberately thin

- Design: WordPress admin components only (`wp.components` or plain
  core-styled markup), no custom design system.
- Tests: StackDetector and the API's provider layer get unit tests. Admin UI
  gets a smoke test only.

## 5. Success metrics

### Validation gate (decides whether we build beyond MVP)

Defined precisely in `VALIDATION.md`. Summary: a stated number of agency
waitlist signups with a *qualifying* answer to "how many sites do you
maintain", plus a recommendation thumbs-up rate above a threshold.

### Product health (tracked from day one, anonymised, opt-in)

| Metric | Why it matters | Target at week 10 |
|---|---|---|
| Activation: installs that run ≥1 audit | Does the opt-in screen scare people off? | ≥ 60 % |
| Audit success rate (completed / started) | PSI timeouts, LLM failures, quota hits | ≥ 90 % |
| Median time to result | Patience threshold in wp-admin is low | ≤ 60 s |
| Recommendation thumbs-up rate | Core quality signal | ≥ 65 % up, ≤ 15 % down |
| Second audit on same site within 14 days | Did they act on advice and come back to check? | ≥ 30 % of activated sites |
| Cache hit rate on LLM calls | Keeps us inside free tier | ≥ 40 % after 100 distinct sites |

### Business signal

| Metric | Target to move to phase 2 |
|---|---|
| Agency waitlist signups (qualifying: ≥ 5 sites maintained) | see `VALIDATION.md` |
| Replies to "would you pay $X/month for Y" | see `VALIDATION.md` |

## 6. Open questions

- Is `perfloom.dev` still registered to Slava? (Interview answer: nothing
  survived.) Confirm or re-register in week 1.
- Home page only, or let the user pick one extra URL (e.g. a product page for
  WooCommerce)? Default: home page only; revisit after first 20 audits.

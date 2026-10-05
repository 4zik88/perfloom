# Stackbeam — Demand Validation Plan

Status: draft for approval · Last updated: 2026-10-05

Purpose: find out, before spending more than ~60 hours of development, whether
freelancers and small agencies will pay for stack-aware WordPress performance
audits, white-label reports and CWV monitoring. The MVP itself is part of the
validation instrument, but it is not the only one, and several checks below
cost zero code.

Starting conditions: 0–2 warm agency contacts, no audience, no budget. That
rules out "interview 20 agencies" as the main method. The plan therefore
leans on things that scale without a network: a landing page with a
qualifying waitlist, concierge audits offered publicly, and community posts.

## 1. The hypotheses, written down so we can be wrong

| # | Hypothesis | If false, what changes |
|---|---|---|
| H1 | Freelancers/agencies maintaining ≥ 5 sites want a repeatable, stack-aware audit they can hand to clients. | Product becomes a tool for Slava's own freelance work, or stops. |
| H2 | They will pay a monthly fee (working range: $19–49 / month) for white-label PDF reports and monitoring across their sites. | Drop subscription; consider one-off paid reports, or a free tool as lead-gen for consulting. |
| H3 | A free WordPress.org plugin brings enough of those people in to matter (not just site owners). | Acquisition must be direct (communities, partnerships with hosts/theme vendors), WP.org becomes secondary. |
| H4 | LLM-generated recommendations grounded in a knowledge layer are judged *more useful than PageSpeed Insights* by practitioners. | Core value proposition fails; the product is a thin wrapper. Stop or rethink. |

H4 is the one to test first, because if it fails nothing else matters, and it
can be tested with zero code (see §2.1).

## 2. Methods, cheapest first

### 2.1 Concierge audits (week 1–4, zero code)

Slava manually produces 5–8 "Stackbeam-style" reports for real sites: stack
listed, CWV numbers, 5–10 prioritised, stack-specific recommendations in the
exact format the plugin will use. Targets:

- 2 current or former clients (ask: "would you want this monthly, and would
  you want your logo on it?").
- 3–6 agencies/freelancers found in public places: people asking for help in
  r/Wordpress, WordPress Facebook groups ("WordPress Speed Up", "WP Speed
  Matters"), Post Status Slack, Reddit r/webdev "site is slow" threads, or
  agencies listed on Codeable / Clutch with a visible portfolio. Offer: "I'll
  audit one of your client sites for free, 15 minutes of feedback in return".

What we learn: whether practitioners find the format and recommendations
useful (H4), what they would pay for (H2), and what the knowledge layer is
missing. Each report also becomes a test fixture for the LLM prompt later.

Record each conversation in `docs/validation/interviews/YYYY-MM-DD-slug.md`
(template in §5).

### 2.2 Landing page with qualifying waitlist (week 1–2, ~4 h)

`stackbeam.dev`, one page, no framework (plain HTML on the VPS or a static
host). Content: problem, the three value points, a sample recommendation
screenshot (from a concierge report), and two calls to action:

1. **"Get the free plugin"** → email capture (plugin ZIP is sent by hand
   during validation, later WP.org link).
2. **"Agency plan — join waitlist"** with a visible, not-yet-purchasable
   price (anchor at $29/month for 10 sites) and a *required* question:
   "How many WordPress sites do you maintain?" (0–4 / 5–20 / 21–100 / 100+).

The second CTA is a fake-door test. Counting clicks on it versus the first
tells us whether visitors self-identify as agency buyers (H1, H3). The site
count question separates qualifying signups from curious site owners.

Tooling at $0: a static form posting to a tiny endpoint on the API (we need
the API anyway), or Tally/Formspree free tier. Analytics: Plausible is paid;
use Umami self-hosted on the VPS or simply count form submissions and
server-side page hits. No cookie banners needed if there is no tracking.

### 2.3 Community distribution (week 3–8, ~1 h/week)

Where the target users actually read, in order of expected yield:

1. **r/Wordpress and r/WordPressPlugins** — launch post framed as "I built a
   free plugin that explains PageSpeed results for *your* stack; looking for
   feedback". Reddit tolerates this if it is honest and free.
2. **WordPress Facebook groups** focused on speed (large, performance-obsessed,
   many freelancers).
3. **Post Status** (paid membership for posting; the Slack has free channels),
   **WP Builds**, **The WP Minute** — community newsletters that cover new
   tools.
4. **X/Twitter and LinkedIn** with #WordPress — low yield but free; post the
   concierge "before/after" findings as content.
5. **Elementor and LiteSpeed community groups** — stack-specific communities
   where "this tool knows LiteSpeed settings" resonates.

Not used: WordPress.org support forums (promotion forbidden), paid ads.

### 2.4 The MVP plugin itself (week 4–10)

Each audit captures, anonymised and opt-in: stack fingerprint, thumbs
up/down per recommendation, whether a second audit was run within 14 days.
The thumbs-up rate is our H4 metric at scale; the second-audit rate is a
proxy for "they acted on it".

Inside the plugin, after the second audit, one non-nagging prompt: "Maintain
sites for clients? Tell us about the agency plan" → links to the waitlist.

### 2.5 Pricing conversation (from week 6)

Everyone who qualifies on the waitlist (≥ 5 sites) gets a personal email with
three questions (Van Westendorp-lite): at what monthly price is it a
no-brainer, at what price would you hesitate, at what price is it too
expensive. Plus: "which of these would you pay for *first*: white-label PDF,
monitoring alerts, multi-site dashboard, one-click fixes?"

## 3. Thresholds — what "go" means

Measured at the end of week 10 (see `ROADMAP.md`). All of the first group,
and at least two of the second.

**Must all be true (otherwise do not build phase 2 as planned):**

| Signal | Threshold | Tests |
|---|---|---|
| Concierge reports delivered | ≥ 5, with written feedback from ≥ 4 | H4 |
| Practitioners who say the report is more useful than PSI alone | ≥ 3 of those 4 | H4 |
| Thumbs-up rate across all plugin recommendations | ≥ 65 % up, ≤ 15 % down (n ≥ 50 ratings) | H4 |
| Qualifying agency waitlist signups (≥ 5 sites) | ≥ 15 | H1 |

**At least two of these:**

| Signal | Threshold | Tests |
|---|---|---|
| Of qualifying signups, replied to the pricing email | ≥ 5 | H2 |
| Of those, stated a "no-brainer" price ≥ $19/month | ≥ 3 | H2 |
| Someone offers to pay now / asks for an invoice | ≥ 1 | H2 |
| Plugin installs from community posts (not WP.org) | ≥ 40 activated sites | H3 |

**Explicit "stop or pivot" condition:** fewer than 5 qualifying agency
signups after 6 weeks of the landing page being live and at least 3
community posts, *or* thumbs-down rate above 30 %. Then choose between:
(a) keep the free plugin as a portfolio piece and lead magnet for Slava's own
consulting, zero further SaaS investment; (b) pivot to one-off paid reports
for site owners; (c) stop.

## 4. What we are *not* going to do to validate

- No pre-selling a lifetime deal on AppSumo-style sites: it attracts
  non-target users and creates support debt.
- No "survey 100 people" via Google Forms broadcast: low signal, and we have
  no audience to broadcast to.
- No building the dashboard "so agencies can see the vision". The waitlist
  question plus the concierge report *is* the vision.

## 5. Interview / feedback note template

```markdown
# <date> — <role>, <sites maintained>, <stack of audited site>
Source: (client / reddit / fb group / codeable / other)
What they do today for performance reporting:
Reaction to the report (quote them):
Which 3 recommendations did they find most useful / useless:
Would they pay? For what first? Price points (no-brainer / hesitate / too much):
Missing from the report:
Follow-up agreed:
```

## 6. Calendar fit

At 6–8 h/week, validation work should take ~2 h/week and is scheduled as
explicit tasks in `ROADMAP.md`, not "in spare time", because otherwise it
will not happen and we will have built in the dark again.

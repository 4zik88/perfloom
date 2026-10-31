# Perfloom — Risks and Mitigations

Status: draft for approval · Last updated: 2026-10-11

Ordered by (likelihood × impact) as judged today. Each risk names an owner
action and, where useful, a tripwire: the observable signal that means the
risk is happening. Review this file at the end of every roadmap phase.

| ID | Risk | L | I | Mitigation | Tripwire |
|---|---|---|---|---|---|
| R-02 | **Recommendations are not better than PageSpeed Insights**, product is a thin LLM wrapper | M | H | Knowledge layer is the product (ADR-007); concierge audits produce fixtures and KB rules before the LLM is wired; thumbs up/down from day one; prompt forbids fixes outside provided KB entries | Thumbs-up < 50 % after 50 ratings; testers say "same as PSI" |
| R-03 | **Free LLM tier changes or disappears** (Groq removed Llama 3.3 70B with ~6 weeks' notice; Gemini stopped publishing free limits; GitHub Models retired) | H | M | Provider abstraction + fallback chain + rules-only output (ADR-006/007); limits in config; monthly re-check of limits (calendar reminder); first paid step is $5/month (ADR-014) | Fallback-to-rules > 10 % of audits in a week; 429s in logs |
| R-04 | **Privacy of client sites**: agency asks "where does my client's data go" and the honest answer is unacceptable | M | H | Domain never reaches the LLM; allow-list mapper with a test; no-training provider (Cloudflare) as primary; opt-in screen lists every field; readme discloses every external service | A prospect declines on privacy grounds |
| R-05 | **WordPress.org review rejection or delay**: guideline #7 consent, #6 SaaS, #5 trialware, #8 remote code; Plugin Check errors; 6-hour AI security cooldown per release | M | M | Explicit opt-in before any call; all non-remote functionality works offline; no paywalled features in the free plugin; Plugin Check + WPCS in CI; submit only after validation (ADR-013); 2FA enabled early | Review reply asking for changes to the external-service section |
| R-06 | **PSI quota, throttling or ToS**: undocumented 500s under concurrency; ToS forbids reselling a PSI-equivalent or long-lived raw caching | M | M | Per-URL 24 h cache; concurrency ≤ 2; derived metrics only, raw ≤ 24 h; attribution in UI; CrUX API as cheaper field-data source later | PSI error rate > 10 %/day |
| R-09 | **Single host = single point of failure; data loss repeats** (one Railway service, SQLite on its volume) | M | M | Nightly online backup gzipped to an S3-compatible bucket, 31 nights rotating, failure emailed and a heartbeat ping on success (ARCHITECTURE §5), plus Railway volume backups if available (ADR-018); the Docker image and Compose file in the repo make a rebuild on any host one command; UptimeRobot on `/healthz`; the plugin degrades gracefully when the API is down (shows last audit, explains) | Backup job silent for 2 days |
| R-10 | ~~**VPS cannot actually run Docker**~~ Closed 2026-10-09: the API moved to Railway (ADR-018). Replaced by: **Railway usage outgrows the included $5 or pricing changes** | L | L | One small container; check usage on the Railway dashboard monthly; the Docker image runs unchanged on a VPS or another container host | Railway bill above $5 for a month |
| R-11 | **Model output is wrong in a harmful way** (tells a user to disable something critical) | L | H | KB grounding; prompt bans actions outside KB; every recommendation is advice, not an action (no fixes in MVP); "caveats" field per recommendation; thumbs-down triggers manual review of that fingerprint | Any thumbs-down with the comment "broke my site" |
| R-12 | **Detector false positives/negatives** on unusual stacks (multisite, Bedrock, must-use plugins, custom builders) | M | M | Fixture-based detector tests; `GET perfloom/v1/stack` for users to report what was detected; "Was this detected correctly?" link in the UI; multisite unsupported in MVP and said so | Detector-related thumbs-down or support emails |
| R-13 | **Plugin's own home-page fetch** (asset counting) is blocked, slow, or counted as traffic | M | L | 10 s timeout, cache-bypass header, 3 MB body cap, failure is non-fatal (asset counts become "unknown"); one page only: if redirects end on another host (not just http→https or www), the result is discarded as `redirected_off_site`; result cached 1 h | Snapshot missing asset counts on > 20 % of sites |
| R-14 | **Site key abuse / quota burn** by someone scripting our API | L | M | Challenge verification at registration (ADR-009) keeps PageSpeed for verified sites; local-mode keys can be had for any address (10 per IP per hour), so LLM quota rests on per-key and global limits plus the fingerprint cache; keys revocable; waitlist endpoint honeypot | Local-mode registrations per day well above plugin installs; LLM fallback-to-rules rising |
| R-15 | **GDPR/data-protection questions** on the API side (site URL, waitlist email are personal data in the EU sense) | L | M | Minimal data; privacy page on the landing site; deletion on request via email; no third-party analytics; logs without bodies | A deletion request we cannot fulfil in a day |
| R-16 | ~~**Domain perfloom.com not yet registered**~~ Closed 2026-10-10: registered at Cloudflare Registrar, `hello@perfloom.com` forwards to the owner (ADR-020) | — | — | Auto-renew on | Renewal email from Cloudflare |
| R-17 | **PHP/WP version drift** causes syntax errors on customer sites (happened before) | M | M | PHP 8.1 floor enforced by PHPCompatibilityWP; CI matrix on 8.1/8.3/8.4; tests env pinned to the floor (ADR-004/005) | Fatal error report from a tester |
| R-18 | **Groq legal pages 404**, so the no-training claim for the fallback provider is unverified | M | L | Treat Groq as "very likely no training" and keep it as fallback, not primary; re-check the Services Agreement before phase 2 | Legal page reappears with a different clause |
| R-19 | **Scope creep from the owner's own expertise** (wanting to add every optimisation nuance before shipping) | H | M | `PRD.md` §4.2 is the contract; `CONTRIBUTING.md` rule 6 blocks phase-2 features; KB grows by rules from real feedback, not by exhaustiveness | A week spent on KB rules for a stack no tester has |

Business risks (R-01 owner hours, R-07 demand, R-08 competition and later ones)
are tracked outside git in `private/RISKS-BUSINESS.md` (ADR-019); IDs stay
unique across both files.

## Residual risk statement (for honest conversations with agencies)

Even with everything above: the Perfloom API receives the site URL and an
exact list of installed theme/plugins with versions. That list is
operationally sensitive (it reveals attack surface). We hash nothing about
it; we store it to produce audit history. The LLM provider receives the
same list without the URL. If an agency cannot accept that, the honest
answer in MVP is "then don't install it yet"; a self-hosted or
no-persistence mode is a phase-2+ idea, not a promise.

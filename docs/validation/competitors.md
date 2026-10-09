# Competitor scan

Checked on 2026-10-09. Installs, prices and features change quickly; re-check
before relying on any row, and at every validation gate. Items marked
*unverified* come from search results or third-party reviews only.

## The question

Does a product already give **vendor-neutral, setting-level advice for the
stack a site actually runs**, the thing Perfloom is built around? That means
all four of:

1. reading the real settings of *other vendors'* plugins from inside WordPress,
2. real-user (CrUX) and lab data from PageSpeed Insights,
3. an LLM grounded in a curated knowledge base of fixes and conflicts,
4. step-by-step instructions per plugin ("LiteSpeed Cache → Page Optimization →
   CSS Minify: ON; with Elementor, check the layout after enabling Combine").

**Answer: no product found does all four.** Several cover parts of it, and
the gap narrowed in 2025–2026.

## Closest products

| Product | What it does | Overlap with Perfloom | Gap vs Perfloom | Traction |
|---|---|---|---|---|
| **BoltAudit** (BetterDots), free plugin + paid AI credits | Read-only speed audit of plugins, database, assets and server; ranks issues by impact with remediation steps. Optional AI audit sends site URL, versions, theme and plugin list to `app.boltaudit.com`. Paid plans add AI credits, scheduled audits and multi-site switching | Closest overall: in-WP detection (detects WP Rocket, LiteSpeed, W3TC, WPSC, WPFC, Autoptimize), AI audit, multi-site plans | No PageSpeed Insights or CrUX data mentioned; no sign it reads cache-plugin *settings* or gives setting-level steps. Sends the site URL to its AI service (Perfloom never sends the domain to the LLM) | 90+ installs, 4.6★ from 9 reviews, v1.0.2, first released 2025-07-03 |
| **WP Rocket 3.23 MCP + Rocket Insights** | Claude connector: check speed scores, pull recommendations, apply changes after approval, and report across a portfolio of sites | AI grounded in real settings plus performance data; multi-site reporting for agencies; the closest threat to the paid tier | WP Rocket only, blind to LiteSpeed, Elementor and the rest; data from Rocket Insights, not CrUX; needs WP Rocket plus a Claude account (Pro or Max for several sites); recommends its own features | WP Rocket is installed on millions of sites (vendor claim) |
| **xSpeed Cache** (WPDeveloper), free + Pro | Cache/optimisation plugin with AI providers and MCP; imports settings from WP Rocket, W3TC, WPSC and LiteSpeed | Same "my score is red, help me with AI" buyer | Replaces the existing stack instead of advising on it | 10k+ installs, 5★ from 20 reviews *(unverified)* |
| **Hostinger AI optimisations / Kodee** | Applies LiteSpeed settings automatically for Hostinger customers | AI plus LiteSpeed settings | Host-locked; no advice for other stacks *(unverified)* | Hostinger customers only |
| **10Web Booster**, NitroPack, FlyingPress, Perfmatters, Jetpack Boost, Hummingbird | Optimise automatically, some marketed as "AI" | Same buyer | Own settings only; no advice about other plugins | Large (10Web 100k+ installs) |
| **WP Umbrella**, ManageWP, MainWP | Agency site management with PSI/CWV trends and white-label reports | The agency reporting layer of the phase-2 plan | No stack-aware advice | Established, paid per site |
| **Cirv Pulse**, WPSpeed, WP Multitool | PSI in wp-admin, self-configuring optimisation, or back-end profiling with AI explanations | Small slices | Rule-based or generic advice | Small (under 2k installs) *(unverified)* |

Not researched this time: host advisors (Kinsta APM, WP Engine, SiteGround,
Cloudways) and profilers or monitors (Query Monitor, Code Profiler,
DebugBear, GTmetrix). From general knowledge, these are host-locked or
measure from outside, with no setting-level advice.

## What this means for Perfloom

- **Taken:** "AI explains why my WordPress site is slow", "PSI in wp-admin",
  and "agency speed monitoring with white-label reports". None of these can
  be the pitch on its own.
- **Open:** vendor-neutral, setting-level advice for a *mixed* stack
  (LiteSpeed + Elementor + ShortPixel + Cloudflare), grounded in real-user
  data, including conflicts between plugins. Nobody found does this across
  vendors.
- **The moat is the knowledge base and the settings readers**, not the LLM
  call or the dashboard. Every week-3+ decision should widen that lead:
  more settings readers, more cross-plugin caveats.
- **Demand signal:** BoltAudit's low install count after 15 months is a
  warning, not proof. It may reflect its positioning or distribution rather
  than demand. Track it in `VALIDATION.md` §3 alongside our own numbers.
- **Positioning lines to test on the landing page:** "advice for the stack
  you already have, not another cache plugin"; "works with LiteSpeed, WP
  Rocket, W3TC, Elementor, Divi…, no vendor upsell"; "your domain never
  reaches the AI".

## Next actions

- Head-to-head on 2 concierge sites: run BoltAudit's free audit and a
  Perfloom concierge report on the same site and compare the top 3
  recommendations (specific? correct? actionable?). Record the result here.
- Re-check this page at the week-10 validation gate.
- Tripwires live in `RISKS.md` (R-08, R-20, R-21).

## Sources

- BoltAudit: https://wordpress.org/plugins/boltaudit/ · https://boltaudit.com/pricing
- WP Rocket MCP: https://wp-rocket.me/mcp-wordpress/oauth-claude/ · https://wp-rocket.me/rocket-insights/
- xSpeed Cache: https://wordpress.org/plugins/xspeed/ · https://wpdeveloper.com/xspeed-cache-wordpress-caching-plugin/
- Hostinger: https://www.hostinger.com/support/11316005-how-to-use-ai-website-optimizations-in-hostinger-hpanel/
- 10Web Booster: https://wordpress.org/plugins/tenweb-speed-optimizer/
- WP Umbrella: https://wp-umbrella.com/features/wordpress-uptime-performance/
- Cirv Pulse: https://wordpress.org/plugins/cirv-pulse/ · WPSpeed: https://wordpress.org/plugins/wpspeed/ · WP Multitool: https://makewpfast.com/plugins/wp-multitool/

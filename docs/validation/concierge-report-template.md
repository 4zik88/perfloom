# Concierge report template

Use this for the hand-made audits in `private/VALIDATION.md` §2.1. The structure is
deliberately identical to what the plugin will render (`PRD.md` §4.1), so that:

- recipients react to the real product format, not to a consultant's essay;
- every finished report becomes a **golden fixture** for prompt evaluation in
  week 7: same input stack and metrics, did the model reach the same top 3?

How to fill it:

1. Run the plugin on the site (or ask the owner for the JSON from
   `/wp-json/perfloom/v1/stack`), and paste the detected stack into §1.
2. Run PageSpeed Insights for the home page, mobile and desktop, and copy the
   numbers into §2. Use field data (CrUX) when present, otherwise say "no field
   data".
3. Write 5–10 recommendations in §3, ordered by impact ÷ effort. Each one must
   name the exact plugin, setting path or theme option *for this stack*.
   Anything you could have written without knowing the stack does not belong.
4. Send it with the questions in §4, and log the reply in
   `private/interviews/YYYY-MM-DD-<slug>.md`.
5. Save the filled report (anonymised: no domain) as
   `private/reports/YYYY-MM-DD-<stack-slug>.md` and the snapshot JSON next to
   it. Filled reports never go into git (ADR-019). When week 7 turns them into
   golden fixtures, only the anonymised stack JSON, metrics and expected
   top 3 are copied into the API's test fixtures.

---

# Perfloom performance audit: <site name, or "Client site A">

Date: <YYYY-MM-DD> · Page audited: home page · Prepared by: Perfloom (concierge beta)

## 1. Detected stack

| Family | Detected | Version | Notes |
|---|---|---|---|
| Theme | <Hello Elementor> | <3.4.4> | <child theme? block theme?> |
| Page builder / editor | <Elementor (no Pro)> | <4.3.4> | |
| Cache / optimisation | <LiteSpeed Cache> | <7.9.1> | <several at once? say so> |
| CDN | <Cloudflare / QUIC.cloud / none detected> | | |
| Image optimiser | <ShortPixel / none> | | |
| Key plugins | <WooCommerce 11.2, Yoast SEO 26.1, …> | | |
| Hosting / server | <LiteSpeed, PHP 8.2, object cache: yes/no> | | |

Active plugins: <n>

## 2. Core Web Vitals

| Metric | Mobile field (p75) | Mobile lab | Desktop field (p75) | Desktop lab | Status |
|---|---|---|---|---|---|
| LCP | <3.8 s> | <4.6 s> | <1.9 s> | <1.2 s> | <poor / needs improvement / good> |
| INP | <240 ms> | n/a (lab has TBT) | <90 ms> | n/a | |
| CLS | <0.04> | <0.02> | <0.01> | <0.00> | |
| TBT (lab only) | | <620 ms> | | <80 ms> | |

Field data source: <page-level CrUX / origin-level CrUX / none>. Lab: Lighthouse via PageSpeed Insights.

**In one sentence:** <e.g. "Mobile LCP is the problem; it is driven by an
unoptimised hero image and render-blocking Elementor CSS, both fixable in
plugins you already have.">

## 3. Recommendations

Ordered by expected impact relative to effort. Impact: high / medium / low.
Effort: minutes / hours / days.

### 3.1 <Title phrased as an action, e.g. "Preload the hero image and exclude it from lazy-load">

- **Impact:** <high> · **Effort:** <minutes> · **Metric:** <LCP (mobile)>
- **Why on this site:** <one or two sentences tying the metric to this stack,
  e.g. "The LCP element is the Elementor hero background image, which
  LiteSpeed Cache lazy-loads, so the browser discovers it late.">
- **Steps (for your stack):**
  1. <LiteSpeed Cache → Page Optimization → Media Settings → Lazy Load Images Excludes → add the hero image file name>
  2. <Elementor → edit the hero section → Style → Background → switch to an `<img>` element via …>
  3. <Purge all caches and re-test in PageSpeed Insights.>
- **Caveats:** <what could break, and how to check it>

### 3.2 <…>

<repeat; 5–10 in total>

## 4. Questions for you (2 minutes)

1. Which **three** recommendations are most useful, and which are useless or wrong?
2. Is this more useful than the PageSpeed Insights report alone? Why or why not?
3. What do you do today to report performance work to clients?
4. Would you want this for your client sites every month? With your logo on it?
5. At what monthly price would this be a no-brainer, at what price would you
   hesitate, and at what price is it too expensive? (for 10 sites)
6. What is missing that would make you forward this to a client as-is?

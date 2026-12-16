=== Perfloom ===
Contributors: 4zik
Donate link: https://send.monobank.ua/jar/6TzE22DVW1
Tags: performance, core web vitals, pagespeed, audit, speed
Requires at least: 6.6
Tested up to: 7.2
Requires PHP: 8.1
Stable tag: 0.1.2
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Stack-aware performance audits for WordPress: recommendations for the theme, page builder and cache plugins you actually use.

== Description ==

PageSpeed tells you what is slow. Perfloom tells you which setting to change on your stack.

Perfloom reads how your site is built: the theme, the page builder, your cache and optimisation plugins and their current settings, the CDN and the image optimiser. Press **Run audit** in the Perfloom menu and, in about two minutes, you get Core Web Vitals for mobile and desktop and a ranked list of recommendations written for the exact plugins you run, for example *LiteSpeed Cache › Page Optimization › CSS Settings › Generate UCSS: On*, instead of generic advice.

**What you get**

* Mobile and desktop scores and Core Web Vitals (LCP, INP, CLS) from Google PageSpeed Insights, with real-visitor data when Google has it.
* Recommendations ranked by expected impact, each with the effort it takes, step-by-step instructions, and what to watch out for.
* A "Where to start" summary.
* A *Re-check after a fix* button, and a history of your last audits.
* A thumbs up or down on every recommendation, so the advice keeps improving.
* A *Site stack* tab that shows exactly what the plugin detected.

**Advice only.** Perfloom never changes your site. It does not install, switch on or remove anything: you make the changes, in the plugins you already have.

**Privacy.** Nothing is sent until an administrator reads the list of what an audit sends and clicks "Agree and run first audit". The site address goes only to the Perfloom service and to Google PageSpeed Insights, never to the AI model that ranks the advice. Posts, pages, users, e-mail addresses, the site title and visitor data are never sent. See "External services" below.

**Free, with no paid version.** There are no locked features and no upsells. If Perfloom saves you time, you can chip in for the server costs with the Donate link.

Detected today: Elementor, Divi, Beaver Builder, Bricks, WPBakery, Oxygen and the block editor; LiteSpeed Cache, WP Rocket, W3 Total Cache, WP Super Cache, WP Fastest Cache, Autoptimize, Perfmatters, FlyingPress, NitroPack, Breeze, Hummingbird, Speed Optimizer (SiteGround), WP-Optimize and Cache Enabler; Cloudflare, BunnyCDN, QUIC.cloud and Jetpack CDN; ShortPixel, Imagify, Smush, EWWW, Optimole and WebP Express. Step-by-step advice currently covers the most common of them, and more are added over time.

Each site can run 3 audits in 24 hours, re-checks included.

== Installation ==

1. Upload the `perfloom` folder to `/wp-content/plugins/`, or install the plugin from *Plugins › Add New*.
2. Activate it in *Plugins*.
3. Open **Perfloom** in the admin menu.
4. Read what an audit sends and click **Agree and run first audit**.

The plugin needs PHP 8.1 or newer, WordPress 6.6 or newer, and a site that can make outgoing HTTPS requests to api.perfloom.com.

== Frequently Asked Questions ==

= Does it change anything on my site? =

No. It only reads settings and shows advice. Nothing is switched on, installed or removed.

= Who can see the Perfloom page? =

Administrators only (users who can manage options).

= Is my site address sent to an AI? =

No. The address goes to the Perfloom service and to Google PageSpeed Insights, which has to load your public home page to measure it. The AI model that ranks the advice receives only the technical description of the stack and speed ratings, without the address.

= The audit says the site could not connect to the Perfloom service. =

Your server cannot make an outgoing HTTPS request to api.perfloom.com. The message names the likely cause. The usual ones are a firewall that blocks outgoing connections, a `WP_HTTP_BLOCK_EXTERNAL` setting without `api.perfloom.com` in `WP_ACCESSIBLE_HOSTS`, or outdated SSL certificates on the server. Ask your host to allow outgoing HTTPS to that address.

= Why only the home page? =

The first versions measure the public home page. Other pages are on the wish list.

= How do I delete my data? =

Deleting the plugin removes its settings and audit history from your WordPress site. To also delete the copy kept by the Perfloom service, e-mail hello@perfloom.com with the site address. See the privacy policy.

= Is there a paid version? =

No. Perfloom is free for every site.

= My cache plugin is not in the advice. =

The plugin detects many more tools than it has step-by-step advice for. Rate the recommendations you get with the thumbs: that is what decides which tools are covered next.

== External services ==

Nothing is sent until an administrator clicks "Agree and run first audit" on the Perfloom page, which first shows the full list below, field by field.

= Perfloom API (api.perfloom.com) =

Used to run audits. Sent when an administrator runs an audit, re-checks after a fix, or rates a recommendation:

* the site address (to register the site and to have it measured);
* the public slugs and versions of the active theme and plugins, with custom theme and plugin names replaced by "custom";
* yes/no settings of supported cache and optimisation plugins (page cache, minify, combine, defer, delay, unused CSS removal, lazy loading);
* PHP, WordPress and web server versions, whether a persistent object cache and multisite are in use, and the number of active plugins;
* counts from the public home page (HTML size, number of elements, scripts and stylesheets);
* votes on recommendations.

On first use the service also requests a one-time verification URL on this site, to confirm the plugin is installed there. Never sent: posts, pages, users, e-mail addresses, the site title, passwords, licence keys or visitor data.

Privacy policy: https://perfloom.com/privacy

= Google PageSpeed Insights (via the Perfloom API) =

The Perfloom service asks Google PageSpeed Insights to measure the site's public home page, so Google receives the site address and loads that page. The plugin does not contact Google itself. Google's terms: https://developers.google.com/terms and privacy policy: https://policies.google.com/privacy

= AI model providers (via the Perfloom API) =

To rank the recommendations, the Perfloom service sends the technical list above without the site address, with versions shortened to major.minor and speed numbers as ratings (good, needs improvement, poor), to Cloudflare Workers AI or Groq. The plugin does not contact them itself.

== Screenshots ==

1. The Audit tab: scores, Core Web Vitals and "Where to start".
2. Recommendations with steps for the plugins on the site.
3. The Site stack tab: what the plugin detected.
4. The consent screen, with everything an audit sends.

== Changelog ==

= 0.1.2 =
* Reads the settings of Autoptimize, Speed Optimizer (SiteGround) and WP-Optimize, so the advice for them names the switch to change and skips what is already on.

= 0.1.1 =
* Reads the settings of WP Fastest Cache and WP Super Cache, so the advice for them says what is already switched on or off.

= 0.1.0 =
* First public release: stack detection, audits with Google PageSpeed Insights data, ranked recommendations with steps, re-check after a fix, audit history, thumbs up or down on each recommendation, and a data and privacy tab.

== Upgrade Notice ==

= 0.1.0 =
First public release.

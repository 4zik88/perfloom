=== Perfloom ===
Contributors: 4zik88
Donate link: https://send.monobank.ua/jar/6TzE22DVW1
Tags: performance, core web vitals, pagespeed, audit, speed
Requires at least: 6.6
Tested up to: 7.1
Requires PHP: 8.1
Stable tag: 0.0.1
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Stack-aware performance audits for WordPress: recommendations for the theme, page builder and cache plugins you actually use.

== Description ==

Perfloom detects your theme, page builder, cache and optimisation plugins, CDN and image optimiser, and explains what to change in those exact tools to improve Core Web Vitals.

This is an early development version. Audits run from the Perfloom menu in wp-admin: the plugin measures the site with Google PageSpeed Insights through the Perfloom service and lists what to change, step by step, ranked by expected impact. Each recommendation can be rated as helpful or not.

Perfloom is free for every site, with no paid version and no locked features. If it saves you time, you can chip in for the server costs: https://send.monobank.ua/jar/6TzE22DVW1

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

== Changelog ==

= 0.0.1 =
* Plugin skeleton and admin page.

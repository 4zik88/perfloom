import { z } from 'zod';

/** Keys a settings reader may report (plugin `CacheSettings::KEYS`, ARCHITECTURE.md §3.2). */
export const SETTINGS_KEYS = [
  'page_cache',
  'css_minify',
  'css_combine',
  'js_minify',
  'js_combine',
  'js_defer',
  'js_delay',
  'unused_css_removal',
  'lazy_load_images',
] as const;

const FAMILIES = [
  'theme',
  'parent_theme',
  'page_builder',
  'cache_plugin',
  'image_optimizer',
  'key_plugin',
  'cdn',
] as const;

const HOME_PAGE_ERRORS =
  /^(timeout|http_error|http_\d{3}|not_html|empty_body|too_large|parse_error|redirected_off_site|no_dom_extension)$/;

/** Slugs as WordPress builds them; null once the week-6 mapper hides a custom one. */
const slug = z
  .string()
  .max(100)
  .regex(/^[a-z0-9][a-z0-9._-]*$/);
const version = z.string().max(40).nullable();
const count = z.number().int().min(0).max(10_000_000);

const Component = z.strictObject({
  family: z.enum(FAMILIES),
  slug: slug.nullable(),
  version,
  meta: z
    .record(z.string().max(40), z.union([z.string().max(100), z.number(), z.boolean(), z.null()]))
    .refine((meta) => Object.keys(meta).length <= 20, 'too many meta keys'),
  settings: z.partialRecord(z.enum(SETTINGS_KEYS), z.boolean()).nullable(),
  custom: z.boolean().optional(),
});

const Plugin = z.strictObject({
  slug: slug.nullable(),
  version,
  custom: z.boolean().optional(),
});

const HomePage = z.union([
  z.strictObject({
    fetched: z.literal(true),
    status: z.number().int().min(100).max(599),
    html_kb: count,
    dom_nodes: count,
    scripts: count,
    delayed_scripts: count,
    inline_scripts: count,
    styles: count,
    inline_styles: count,
  }),
  z.strictObject({ fetched: z.literal(false), error: z.string().regex(HOME_PAGE_ERRORS) }),
]);

/**
 * Snapshot schema v3 as the plugin sends it (ARCHITECTURE.md §3.2). Strict:
 * an unknown key is rejected rather than stored, because anything stored here
 * may later reach the LLM, and the list of what leaves a site is a promise.
 */
export const Snapshot = z.strictObject({
  schema_version: z.literal(3),
  components: z.array(Component).max(50),
  plugins: z.array(Plugin).max(300),
  environment: z.strictObject({
    php_version: z.string().max(20),
    wp_version: z.string().max(20),
    server_software: z.string().max(40),
    object_cache: z.boolean(),
    multisite: z.boolean(),
    active_plugin_count: count,
  }),
  home_page: HomePage,
});

export type Snapshot = z.infer<typeof Snapshot>;

<?php
/**
 * Read-only view of the WordPress state the detectors need.
 *
 * @package Perfloom
 */

namespace Perfloom\Detector;

defined( 'ABSPATH' ) || exit;

/**
 * Detectors depend on this interface instead of calling WordPress directly,
 * so each detector can be tested against a fixture.
 */
interface SiteState {

	/**
	 * Active plugins, including network-activated ones on multisite.
	 *
	 * @return list<PluginInfo>
	 */
	public function active_plugins(): array;

	/**
	 * The active theme (the child theme when one is used).
	 */
	public function theme(): ThemeInfo;

	/**
	 * The parent theme, or null when the active theme is not a child theme.
	 */
	public function parent_theme(): ?ThemeInfo;

	/**
	 * PHP version as major.minor.patch.
	 */
	public function php_version(): string;

	/**
	 * WordPress version.
	 */
	public function wp_version(): string;

	/**
	 * Raw SERVER_SOFTWARE value ('' when unknown).
	 */
	public function server_software(): string;

	/**
	 * Whether a persistent object cache drop-in is in use.
	 */
	public function object_cache(): bool;

	/**
	 * Whether this is a multisite install.
	 */
	public function multisite(): bool;

	/**
	 * A WordPress option, or null when it does not exist. Settings readers call
	 * this only with option names from their own whitelist.
	 *
	 * @param string $name Option name.
	 */
	public function option( string $name ): mixed;

	/**
	 * A W3 Total Cache setting, or null when W3TC is not loaded. W3TC keeps its
	 * settings in a config file, not in wp_options, so it needs its own accessor.
	 *
	 * @param string $key W3TC config key, e.g. "pgcache.enabled".
	 */
	public function w3tc_config( string $key ): mixed;

	/**
	 * One WP Super Cache setting, or null when it is not loaded. WP Super Cache
	 * keeps its settings in a PHP config file that defines globals, not in
	 * wp_options. Only the names its reader asks for are exposed.
	 *
	 * @param string $name Config variable name without the dollar sign, e.g. "cache_enabled".
	 */
	public function wpsc_config( string $name ): mixed;

	/**
	 * The result of one server-side fetch of the home page. Never throws: a
	 * failed fetch is a HomePage with fetched = false.
	 */
	public function home_page(): HomePage;

	/**
	 * Plugin and theme slugs that WordPress's own update check found on
	 * wordpress.org, read from the update transients (no request of ours).
	 * Empty when the check has not run or is disabled.
	 *
	 * @return array{plugins: list<string>, themes: list<string>}
	 */
	public function directory_slugs(): array;
}

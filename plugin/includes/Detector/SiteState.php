<?php
/**
 * Read-only view of the WordPress state the detectors need.
 *
 * @package Stackbeam
 */

namespace Stackbeam\Detector;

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
}

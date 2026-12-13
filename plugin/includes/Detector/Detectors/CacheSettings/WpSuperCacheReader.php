<?php
/**
 * Settings reader for WP Super Cache.
 *
 * @package Perfloom
 */

namespace Perfloom\Detector\Detectors\CacheSettings;

use Perfloom\Detector\SiteState;

defined( 'ABSPATH' ) || exit;

/**
 * WP Super Cache only caches pages (no minify, defer or lazy loading), so the
 * one setting that matters is whether caching is switched on. A fresh install
 * has it off until the user enables it on the plugin's Easy tab.
 */
final class WpSuperCacheReader implements SettingsReader {

	/**
	 * Reads the plugin's settings.
	 *
	 * @param SiteState $state Read-only site facts.
	 * @return array<string, bool>
	 */
	public function read( SiteState $state ): array {
		$enabled = $state->wpsc_config( 'cache_enabled' );
		if ( null === $enabled || ! is_scalar( $enabled ) ) {
			return array();
		}
		return array( 'page_cache' => (bool) $enabled );
	}
}

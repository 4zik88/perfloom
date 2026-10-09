<?php
/**
 * Settings reader for LiteSpeed Cache.
 *
 * @package Perfloom
 */

namespace Perfloom\Detector\Detectors\CacheSettings;

use Perfloom\Detector\SiteState;

defined( 'ABSPATH' ) || exit;

/**
 * LiteSpeed Cache 3+ stores each setting as its own option, "litespeed.conf.<key>".
 * Booleans are stored as '' or '1'.
 */
final class LiteSpeedCacheReader implements SettingsReader {

	/**
	 * Settings key => option name, for plain on/off settings.
	 */
	private const FLAGS = array(
		'page_cache'         => 'litespeed.conf.cache',
		'css_minify'         => 'litespeed.conf.optm-css_min',
		'css_combine'        => 'litespeed.conf.optm-css_comb',
		'js_minify'          => 'litespeed.conf.optm-js_min',
		'js_combine'         => 'litespeed.conf.optm-js_comb',
		'unused_css_removal' => 'litespeed.conf.optm-ucss',
		'lazy_load_images'   => 'litespeed.conf.media-lazy',
	);

	/**
	 * Load JS: 0 = normal, 1 = deferred, 2 = delayed until user interaction.
	 */
	private const JS_DEFER_OPTION = 'litespeed.conf.optm-js_defer';

	/**
	 * Reads the plugin's settings.
	 *
	 * @param SiteState $state Read-only site facts.
	 * @return array<string, bool>
	 */
	public function read( SiteState $state ): array {
		$settings = array();
		foreach ( self::FLAGS as $key => $option ) {
			$value = $state->option( $option );
			if ( null !== $value ) {
				$settings[ $key ] = (bool) $value;
			}
		}

		$defer = $state->option( self::JS_DEFER_OPTION );
		if ( is_scalar( $defer ) ) {
			$settings['js_defer'] = 1 === (int) $defer;
			$settings['js_delay'] = 2 === (int) $defer;
		}

		return $settings;
	}
}

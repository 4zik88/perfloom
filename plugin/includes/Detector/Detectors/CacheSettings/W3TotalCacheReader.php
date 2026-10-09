<?php
/**
 * Settings reader for W3 Total Cache.
 *
 * @package Perfloom
 */

namespace Perfloom\Detector\Detectors\CacheSettings;

use Perfloom\Detector\SiteState;

defined( 'ABSPATH' ) || exit;

/**
 * W3TC keeps its settings in a config file; SiteState reads them through
 * W3TC's own config API. CSS/JS minify flags only take effect when the
 * minify module itself is enabled (minify.css.enable defaults to true).
 */
final class W3TotalCacheReader implements SettingsReader {

	/**
	 * Settings key => W3TC config key, for plain on/off settings.
	 */
	private const FLAGS = array(
		'page_cache'       => 'pgcache.enabled',
		'lazy_load_images' => 'lazyload.enabled',
	);

	/**
	 * Settings key => W3TC config key, effective only with minify.enabled.
	 */
	private const MINIFY_FLAGS = array(
		'css_minify' => 'minify.css.enable',
		'js_minify'  => 'minify.js.enable',
	);

	/**
	 * Reads the plugin's settings.
	 *
	 * @param SiteState $state Read-only site facts.
	 * @return array<string, bool>
	 */
	public function read( SiteState $state ): array {
		$settings = array();
		foreach ( self::FLAGS as $key => $config_key ) {
			$value = $state->w3tc_config( $config_key );
			if ( null !== $value ) {
				$settings[ $key ] = (bool) $value;
			}
		}

		$minify = $state->w3tc_config( 'minify.enabled' );
		if ( null === $minify ) {
			return $settings;
		}
		foreach ( self::MINIFY_FLAGS as $key => $config_key ) {
			$value = $state->w3tc_config( $config_key );
			if ( null !== $value ) {
				$settings[ $key ] = (bool) $minify && (bool) $value;
			}
		}

		return $settings;
	}
}

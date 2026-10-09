<?php
/**
 * Settings reader for WP Rocket.
 *
 * @package Perfloom
 */

namespace Perfloom\Detector\Detectors\CacheSettings;

use Perfloom\Detector\SiteState;

defined( 'ABSPATH' ) || exit;

/**
 * WP Rocket stores all settings in one array option. Only whitelisted keys
 * are read; the option also holds licence keys and CDN hostnames.
 */
final class WpRocketReader implements SettingsReader {

	/**
	 * WP Rocket's settings option.
	 */
	private const OPTION = 'wp_rocket_settings';

	/**
	 * Settings key => key inside the WP Rocket option.
	 */
	private const FLAGS = array(
		'css_minify'         => 'minify_css',
		'js_minify'          => 'minify_js',
		'js_combine'         => 'minify_concatenate_js',
		'js_defer'           => 'defer_all_js',
		'js_delay'           => 'delay_js',
		'unused_css_removal' => 'remove_unused_css',
		'lazy_load_images'   => 'lazyload',
	);

	/**
	 * Reads the plugin's settings.
	 *
	 * @param SiteState $state Read-only site facts.
	 * @return array<string, bool>
	 */
	public function read( SiteState $state ): array {
		$options = $state->option( self::OPTION );
		if ( ! is_array( $options ) ) {
			return array();
		}

		$settings = array();
		foreach ( self::FLAGS as $key => $option_key ) {
			if ( array_key_exists( $option_key, $options ) ) {
				$settings[ $key ] = (bool) $options[ $option_key ];
			}
		}
		return $settings;
	}
}

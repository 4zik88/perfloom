<?php
/**
 * Settings reader for WP Fastest Cache.
 *
 * @package Perfloom
 */

namespace Perfloom\Detector\Detectors\CacheSettings;

use Perfloom\Detector\SiteState;

defined( 'ABSPATH' ) || exit;

/**
 * WP Fastest Cache keeps its settings as a JSON string in one option and
 * stores only the switches that are ticked, so a missing key means "off".
 * Some switches exist only in the premium add-on; without it they are left
 * out, because the user could not act on advice to turn them on.
 */
final class WpFastestCacheReader implements SettingsReader {

	/**
	 * The settings option, a JSON object.
	 */
	private const OPTION = 'WpFastestCache';

	/**
	 * Plugin directory of the premium add-on.
	 */
	private const PREMIUM_SLUG = 'wp-fastest-cache-premium';

	/**
	 * Settings key => array( key inside the option, premium only ).
	 */
	private const FLAGS = array(
		'page_cache'       => array( 'wpFastestCacheStatus', false ),
		'css_minify'       => array( 'wpFastestCacheMinifyCss', false ),
		'css_combine'      => array( 'wpFastestCacheCombineCss', false ),
		'js_minify'        => array( 'wpFastestCacheMinifyJs', true ),
		'js_combine'       => array( 'wpFastestCacheCombineJs', false ),
		'js_delay'         => array( 'wpFastestCacheDelayJS', true ),
		'lazy_load_images' => array( 'wpFastestCacheLazyLoad', true ),
	);

	/**
	 * Reads the plugin's settings.
	 *
	 * @param SiteState $state Read-only site facts.
	 * @return array<string, bool>
	 */
	public function read( SiteState $state ): array {
		$stored = $state->option( self::OPTION );
		if ( ! is_string( $stored ) ) {
			return array();
		}
		$options = json_decode( $stored, true );
		if ( ! is_array( $options ) || array() === $options ) {
			return array();
		}

		$premium  = $this->premium_active( $state );
		$settings = array();
		foreach ( self::FLAGS as $key => list( $option_key, $premium_only ) ) {
			if ( $premium_only && ! $premium ) {
				continue;
			}
			$settings[ $key ] = array_key_exists( $option_key, $options );
		}
		return $settings;
	}

	/**
	 * Whether the premium add-on is active.
	 *
	 * @param SiteState $state Read-only site facts.
	 */
	private function premium_active( SiteState $state ): bool {
		foreach ( $state->active_plugins() as $plugin ) {
			if ( self::PREMIUM_SLUG === $plugin->slug ) {
				return true;
			}
		}
		return false;
	}
}

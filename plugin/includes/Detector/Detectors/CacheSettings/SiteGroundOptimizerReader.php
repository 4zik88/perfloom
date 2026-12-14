<?php
/**
 * Settings reader for Speed Optimizer (SiteGround).
 *
 * @package Perfloom
 */

namespace Perfloom\Detector\Detectors\CacheSettings;

use Perfloom\Detector\SiteState;

defined( 'ABSPATH' ) || exit;

/**
 * Speed Optimizer keeps one option per switch, set to 1 when on and 0 when
 * off. An option that does not exist says nothing, so its key is left out.
 * Page caching is either Dynamic Caching (SiteGround servers) or File-Based
 * Caching (any host); it counts as on when either is.
 */
final class SiteGroundOptimizerReader implements SettingsReader {

	/**
	 * Settings key => option name.
	 */
	private const FLAGS = array(
		'css_minify'       => 'siteground_optimizer_optimize_css',
		'css_combine'      => 'siteground_optimizer_combine_css',
		'js_minify'        => 'siteground_optimizer_optimize_javascript',
		'js_combine'       => 'siteground_optimizer_combine_javascript',
		'js_defer'         => 'siteground_optimizer_optimize_javascript_async',
		'lazy_load_images' => 'siteground_optimizer_lazyload_images',
	);

	/**
	 * The two page-cache switches.
	 */
	private const PAGE_CACHE = array(
		'siteground_optimizer_enable_cache',
		'siteground_optimizer_file_caching',
	);

	/**
	 * Reads the plugin's settings.
	 *
	 * @param SiteState $state Read-only site facts.
	 * @return array<string, bool>
	 */
	public function read( SiteState $state ): array {
		$settings = array();

		$cache = array_filter(
			array_map( fn( string $name ): ?bool => $this->flag( $state, $name ), self::PAGE_CACHE ),
			static fn( ?bool $value ): bool => null !== $value
		);
		if ( array() !== $cache ) {
			$settings['page_cache'] = in_array( true, $cache, true );
		}

		foreach ( self::FLAGS as $key => $name ) {
			$value = $this->flag( $state, $name );
			if ( null !== $value ) {
				$settings[ $key ] = $value;
			}
		}
		return $settings;
	}

	/**
	 * Value of one switch, or null when the option does not exist or is not a scalar.
	 *
	 * @param SiteState $state Read-only site facts.
	 * @param string    $name  Option name.
	 */
	private function flag( SiteState $state, string $name ): ?bool {
		$value = $state->option( $name );
		return is_scalar( $value ) ? 1 === (int) $value : null;
	}
}

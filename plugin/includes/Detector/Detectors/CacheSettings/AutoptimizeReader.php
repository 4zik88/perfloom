<?php
/**
 * Settings reader for Autoptimize.
 *
 * @package Perfloom
 */

namespace Perfloom\Detector\Detectors\CacheSettings;

use Perfloom\Detector\SiteState;

defined( 'ABSPATH' ) || exit;

/**
 * Autoptimize keeps one option per switch and falls back to its own default
 * when an option was never saved, so a missing option is not "off": the
 * default applies. JavaScript and CSS switches only count while the main
 * JavaScript or CSS optimisation is on. Autoptimize is not a page cache and
 * has no delay or unused-CSS switch, so those keys are never reported.
 *
 * On a multisite network the plugin may take its settings from the network,
 * which this reader does not follow, so it reports nothing there.
 */
final class AutoptimizeReader implements SettingsReader {

	/**
	 * Option holding the image settings, an array.
	 */
	private const IMAGE_OPTION = 'autoptimize_imgopt_settings';

	/**
	 * Key inside the image settings that switches lazy-loading on.
	 */
	private const LAZY_LOAD_KEY = 'autoptimize_imgopt_checkbox_field_3';

	/**
	 * Option name => value used by the plugin when the option was never saved.
	 */
	private const DEFAULTS = array(
		'autoptimize_css'                    => true,
		'autoptimize_css_aggregate'          => false,
		'autoptimize_js'                     => true,
		'autoptimize_js_aggregate'           => false,
		'autoptimize_js_defer_not_aggregate' => true,
		'autoptimize_js_forcehead'           => false,
	);

	/**
	 * Reads the plugin's settings.
	 *
	 * @param SiteState $state Read-only site facts.
	 * @return array<string, bool>
	 */
	public function read( SiteState $state ): array {
		if ( $state->multisite() ) {
			return array();
		}

		$css       = $this->flag( $state, 'autoptimize_css' );
		$js        = $this->flag( $state, 'autoptimize_js' );
		$css_merge = $this->flag( $state, 'autoptimize_css_aggregate' );
		$js_merge  = $this->flag( $state, 'autoptimize_js_aggregate' );

		// Merged scripts are deferred by leaving them out of the head; separate ones by their own switch.
		$js_defer = $js_merge
			? ! $this->flag( $state, 'autoptimize_js_forcehead' )
			: $this->flag( $state, 'autoptimize_js_defer_not_aggregate' );

		return array(
			'css_minify'       => $css,
			'css_combine'      => $css && $css_merge,
			'js_minify'        => $js,
			'js_combine'       => $js && $js_merge,
			'js_defer'         => $js && $js_defer,
			'lazy_load_images' => $this->lazy_load( $state ),
		);
	}

	/**
	 * Value of one switch, the plugin default when it was never saved or is not a scalar.
	 *
	 * @param SiteState $state Read-only site facts.
	 * @param string    $name  Option name.
	 */
	private function flag( SiteState $state, string $name ): bool {
		$value = $state->option( $name );
		return is_scalar( $value ) ? (bool) $value : self::DEFAULTS[ $name ];
	}

	/**
	 * Whether image lazy-loading is on; off by default.
	 *
	 * @param SiteState $state Read-only site facts.
	 */
	private function lazy_load( SiteState $state ): bool {
		$images = $state->option( self::IMAGE_OPTION );
		if ( ! is_array( $images ) || ! isset( $images[ self::LAZY_LOAD_KEY ] ) || ! is_scalar( $images[ self::LAZY_LOAD_KEY ] ) ) {
			return false;
		}
		return (bool) $images[ self::LAZY_LOAD_KEY ];
	}
}

<?php
/**
 * Settings reader for WP-Optimize.
 *
 * @package Perfloom
 */

namespace Perfloom\Detector\Detectors\CacheSettings;

use Perfloom\Detector\SiteState;

defined( 'ABSPATH' ) || exit;

/**
 * WP-Optimize keeps its page-cache and minify settings in two array options
 * and merges them with its own defaults, so a missing option means the
 * defaults apply. The minify module does nothing until its master switch is
 * on, which is why every file setting is reported as off while it is.
 *
 * On a multisite network the settings can live at network level, which this
 * reader does not follow, so it reports nothing there. Image lazy-loading is
 * not read: it is a premium feature whose setting is not read here.
 */
final class WpOptimizeReader implements SettingsReader {

	/**
	 * Page-cache settings option.
	 */
	private const CACHE_OPTION = 'wpo_cache_config';

	/**
	 * Minify settings option.
	 */
	private const MINIFY_OPTION = 'wpo_minify_config';

	/**
	 * Minify defaults of the plugin, for the keys read here.
	 */
	private const MINIFY_DEFAULTS = array(
		'enabled'                 => false,
		'enable_css'              => true,
		'enable_css_minification' => true,
		'enable_merging_of_css'   => false,
		'enable_js'               => true,
		'enable_js_minification'  => true,
		'enable_merging_of_js'    => false,
		'enable_defer_js'         => 'individual',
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

		$settings = array();

		$cache = $this->stored_array( $state, self::CACHE_OPTION );
		if ( null !== $cache ) {
			$settings['page_cache'] = ! empty( $cache['enable_page_caching'] );
		}

		$minify = $this->stored_array( $state, self::MINIFY_OPTION );
		if ( null !== $minify ) {
			$minify = array_merge( self::MINIFY_DEFAULTS, array_intersect_key( $minify, self::MINIFY_DEFAULTS ) );
			$on     = (bool) $minify['enabled'];
			$css    = $on && $minify['enable_css'];
			$js     = $on && $minify['enable_js'];

			$settings['css_minify']  = (bool) ( $css && $minify['enable_css_minification'] );
			$settings['css_combine'] = (bool) ( $css && $minify['enable_merging_of_css'] );
			$settings['js_minify']   = (bool) ( $js && $minify['enable_js_minification'] );
			$settings['js_combine']  = (bool) ( $js && $minify['enable_merging_of_js'] );
			// "individual" defers only a hand-picked list of files; only "all" defers every script.
			$settings['js_defer'] = $js && 'all' === $minify['enable_defer_js'];
		}

		return $settings;
	}

	/**
	 * A stored option as an array: empty when it was never saved (defaults
	 * apply), null when it holds something else (unknown).
	 *
	 * @param SiteState $state Read-only site facts.
	 * @param string    $name  Option name.
	 * @return array<string, mixed>|null
	 */
	private function stored_array( SiteState $state, string $name ): ?array {
		$value = $state->option( $name );
		if ( null === $value || false === $value ) {
			return array();
		}
		return is_array( $value ) ? $value : null;
	}
}

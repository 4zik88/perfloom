<?php
/**
 * Registry and whitelist of cache-plugin settings.
 *
 * @package Perfloom
 */

namespace Perfloom\Detector\Detectors\CacheSettings;

use Perfloom\Detector\SiteState;

defined( 'ABSPATH' ) || exit;

/**
 * The whitelist is the complete list of settings that can leave the site
 * (ARCHITECTURE §3.1); the opt-in text is built from it in week 6.
 */
final class CacheSettings {

	/**
	 * Every settings key a reader may report.
	 */
	public const KEYS = array(
		'page_cache',
		'css_minify',
		'css_combine',
		'js_minify',
		'js_combine',
		'js_defer',
		'js_delay',
		'unused_css_removal',
		'lazy_load_images',
	);

	/**
	 * Canonical cache-plugin slug => reader class.
	 *
	 * @var array<string, class-string<SettingsReader>>
	 */
	private const READERS = array(
		'litespeed-cache'      => LiteSpeedCacheReader::class,
		'wp-rocket'            => WpRocketReader::class,
		'w3-total-cache'       => W3TotalCacheReader::class,
		'wp-fastest-cache'     => WpFastestCacheReader::class,
		'wp-super-cache'       => WpSuperCacheReader::class,
		'autoptimize'          => AutoptimizeReader::class,
		'siteground-optimizer' => SiteGroundOptimizerReader::class,
		'wp-optimize'          => WpOptimizeReader::class,
	);

	/**
	 * Settings for a cache plugin, or null when Perfloom has no reader for it.
	 *
	 * @param string    $slug  Canonical cache-plugin slug.
	 * @param SiteState $state Read-only site facts.
	 * @return array<string, bool>|null
	 */
	public static function read( string $slug, SiteState $state ): ?array {
		if ( ! isset( self::READERS[ $slug ] ) ) {
			return null;
		}
		$class    = self::READERS[ $slug ];
		$settings = ( new $class() )->read( $state );
		return array_intersect_key( $settings, array_flip( self::KEYS ) );
	}
}

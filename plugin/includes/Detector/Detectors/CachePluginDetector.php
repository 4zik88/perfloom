<?php
/**
 * Detects cache and front-end optimisation plugins.
 *
 * @package Perfloom
 */

namespace Perfloom\Detector\Detectors;

use Perfloom\Detector\Component;
use Perfloom\Detector\Detectors\CacheSettings\CacheSettings;
use Perfloom\Detector\DetectorInterface;
use Perfloom\Detector\Family;
use Perfloom\Detector\PluginMatcher;
use Perfloom\Detector\SiteState;

defined( 'ABSPATH' ) || exit;

/**
 * Reports every active cache / optimisation plugin. Several at once is common
 * (e.g. a page cache plus Autoptimize) and is itself worth flagging later.
 * Plugins with a settings reader also carry their whitelisted settings
 * (see CacheSettings); the others carry null.
 */
final class CachePluginDetector implements DetectorInterface {

	/**
	 * Plugin directory slug => canonical slug.
	 */
	private const PLUGINS = array(
		'litespeed-cache'         => 'litespeed-cache',
		'wp-rocket'               => 'wp-rocket',
		'w3-total-cache'          => 'w3-total-cache',
		'wp-super-cache'          => 'wp-super-cache',
		'wp-fastest-cache'        => 'wp-fastest-cache',
		'autoptimize'             => 'autoptimize',
		'perfmatters'             => 'perfmatters',
		'flying-press'            => 'flying-press',
		'nitropack'               => 'nitropack',
		'breeze'                  => 'breeze',
		'hummingbird-performance' => 'hummingbird',
		'wp-hummingbird'          => 'hummingbird',
		'sg-cachepress'           => 'siteground-optimizer',
		'cache-enabler'           => 'cache-enabler',
		'wp-optimize'             => 'wp-optimize',
	);

	/**
	 * Detects components of this detector's family.
	 *
	 * @param SiteState $state Read-only site facts.
	 * @return list<Component>
	 */
	public function detect( SiteState $state ): array {
		return array_map(
			static fn( Component $component ): Component => $component->with_settings( CacheSettings::read( $component->slug, $state ) ),
			PluginMatcher::match( $state, Family::CachePlugin, self::PLUGINS )
		);
	}
}

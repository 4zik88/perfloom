<?php
/**
 * Detects cache and front-end optimisation plugins.
 *
 * @package Stackbeam
 */

namespace Stackbeam\Detector\Detectors;

use Stackbeam\Detector\Component;
use Stackbeam\Detector\DetectorInterface;
use Stackbeam\Detector\Family;
use Stackbeam\Detector\PluginMatcher;
use Stackbeam\Detector\SiteState;

defined( 'ABSPATH' ) || exit;

/**
 * Reports every active cache / optimisation plugin. Several at once is common
 * (e.g. a page cache plus Autoptimize) and is itself worth flagging later.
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
		return PluginMatcher::match( $state, Family::CachePlugin, self::PLUGINS );
	}
}

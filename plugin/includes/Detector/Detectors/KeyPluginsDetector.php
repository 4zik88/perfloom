<?php
/**
 * Detects heavy, performance-relevant plugins.
 *
 * @package Perfloom
 */

namespace Perfloom\Detector\Detectors;

use Perfloom\Detector\Component;
use Perfloom\Detector\DetectorInterface;
use Perfloom\Detector\Family;
use Perfloom\Detector\PluginMatcher;
use Perfloom\Detector\SiteState;

defined( 'ABSPATH' ) || exit;

/**
 * Reports plugins the knowledge layer has rules for because they shape
 * front-end performance (PRD §4.1). Every active plugin is still listed in the
 * snapshot's "plugins" array; this only adds the classification. Elementor Pro
 * is reported by PageBuilderDetector as meta.pro, so it is not repeated here.
 */
final class KeyPluginsDetector implements DetectorInterface {

	/**
	 * Plugin directory slug => canonical slug.
	 */
	private const PLUGINS = array(
		'woocommerce'                => 'woocommerce',
		'wordpress-seo'              => 'yoast-seo',
		'wordpress-seo-premium'      => 'yoast-seo',
		'seo-by-rank-math'           => 'rank-math',
		'jetpack'                    => 'jetpack',
		'contact-form-7'             => 'contact-form-7',
		'sitepress-multilingual-cms' => 'wpml',
		'revslider'                  => 'slider-revolution',
		'wordfence'                  => 'wordfence',
	);

	/**
	 * Detects components of this detector's family.
	 *
	 * @param SiteState $state Read-only site facts.
	 * @return list<Component>
	 */
	public function detect( SiteState $state ): array {
		return PluginMatcher::match( $state, Family::KeyPlugin, self::PLUGINS );
	}
}

<?php
/**
 * Detects image optimisation plugins.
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
 * Reports every active image optimiser, including LiteSpeed Cache's built-in
 * image optimisation when it is switched on.
 */
final class ImageOptimizerDetector implements DetectorInterface {

	/**
	 * Plugin directory slug => canonical slug.
	 */
	private const PLUGINS = array(
		'shortpixel-image-optimiser' => 'shortpixel',
		'imagify'                    => 'imagify',
		'wp-smushit'                 => 'smush',
		'wp-smush-pro'               => 'smush',
		'ewww-image-optimizer'       => 'ewww',
		'ewww-image-optimizer-cloud' => 'ewww',
		'optimole-wp'                => 'optimole',
		'webp-express'               => 'webp-express',
	);

	/**
	 * Detects components of this detector's family.
	 *
	 * @param SiteState $state Read-only site facts.
	 * @return list<Component>
	 */
	public function detect( SiteState $state ): array {
		$found = PluginMatcher::match( $state, Family::ImageOptimizer, self::PLUGINS );

		$litespeed = PluginMatcher::find( $state, 'litespeed-cache' );
		if ( null === $litespeed ) {
			return $found;
		}

		$auto = (bool) $state->option( 'litespeed.conf.img_optm-auto' );
		$webp = (bool) $state->option( 'litespeed.conf.img_optm-webp' );
		if ( $auto || $webp ) {
			$found[] = new Component(
				Family::ImageOptimizer,
				'litespeed-image-optimization',
				__( 'LiteSpeed Cache image optimisation', 'perfloom' ),
				'' === $litespeed->version ? null : $litespeed->version,
				array( 'webp' => $webp )
			);
		}

		return $found;
	}
}

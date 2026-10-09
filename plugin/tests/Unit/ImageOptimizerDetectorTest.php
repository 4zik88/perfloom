<?php
/**
 * Tests for ImageOptimizerDetector.
 *
 * @package Perfloom
 */

namespace Perfloom\Tests\Unit;

use PHPUnit\Framework\TestCase;
use Perfloom\Detector\Component;
use Perfloom\Detector\Detectors\ImageOptimizerDetector;
use Perfloom\Tests\Support\FixtureSiteState;

/**
 * Image optimisation plugin detection.
 */
final class ImageOptimizerDetectorTest extends TestCase {

	/**
	 * Slugs of the detected components.
	 *
	 * @param FixtureSiteState $state Fixture.
	 * @return list<string>
	 */
	private static function slugs( FixtureSiteState $state ): array {
		return array_map( static fn( Component $c ): string => $c->slug, ( new ImageOptimizerDetector() )->detect( $state ) );
	}

	/**
	 * A plugin-based optimiser is reported with its version and family.
	 */
	public function test_detects_shortpixel(): void {
		$components = ( new ImageOptimizerDetector() )->detect( FixtureSiteState::load( 'bricks-flyingpress' ) );

		$this->assertSame(
			array( 'shortpixel@6.3.4' ),
			array_map( static fn( Component $c ): string => $c->slug . '@' . $c->version, $components )
		);
		$this->assertSame( 'image_optimizer', $components[0]->family->value );
	}

	/**
	 * Free and pro editions map to one slug.
	 */
	public function test_aliases(): void {
		$state = FixtureSiteState::load( 'block-theme-vanilla' )->with(
			array(
				'plugins' => array(
					array( 'wp-smush-pro/wp-smush.php', 'Smush Pro', '3.20.0' ),
					array( 'ewww-image-optimizer-cloud/ewww-image-optimizer-cloud.php', 'EWWW IO Cloud', '8.2.0' ),
				),
			)
		);

		$this->assertSame( array( 'smush', 'ewww' ), self::slugs( $state ) );
	}

	/**
	 * LiteSpeed's built-in optimisation counts only when it is switched on.
	 */
	public function test_litespeed_builtin_only_when_enabled(): void {
		$off = FixtureSiteState::load( 'elementor-litespeed-woo' );
		$on  = $off->with(
			array(
				'options' => array(
					'litespeed.conf.img_optm-auto' => '1',
					'litespeed.conf.img_optm-webp' => 1,
				),
			)
		);

		$this->assertSame( array(), self::slugs( $off ) );

		$components = ( new ImageOptimizerDetector() )->detect( $on );
		$this->assertSame( 'litespeed-image-optimization', $components[0]->slug );
		$this->assertSame( '7.5.0.1', $components[0]->version );
		$this->assertSame( array( 'webp' => true ), $components[0]->meta );
	}

	/**
	 * LiteSpeed options left behind without the active plugin are ignored.
	 */
	public function test_litespeed_options_without_plugin_are_ignored(): void {
		$state = FixtureSiteState::load( 'block-theme-vanilla' )->with(
			array( 'options' => array( 'litespeed.conf.img_optm-auto' => '1' ) )
		);

		$this->assertSame( array(), self::slugs( $state ) );
	}
}

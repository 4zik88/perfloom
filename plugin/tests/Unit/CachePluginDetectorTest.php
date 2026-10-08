<?php
/**
 * Tests for CachePluginDetector.
 *
 * @package Stackbeam
 */

namespace Stackbeam\Tests\Unit;

use PHPUnit\Framework\TestCase;
use Stackbeam\Detector\Component;
use Stackbeam\Detector\Detectors\CachePluginDetector;
use Stackbeam\Tests\Support\FixtureSiteState;

/**
 * Cache and optimisation plugin detection.
 */
final class CachePluginDetectorTest extends TestCase {

	/**
	 * Fixture => expected "slug@version" list, in plugin order.
	 *
	 * @return array<string, array{string, list<string>}>
	 */
	public static function fixtures(): array {
		return array(
			'LiteSpeed only'            => array( 'elementor-litespeed-woo', array( 'litespeed-cache@7.5.0.1' ) ),
			'WP Rocket + Autoptimize'   => array( 'divi-child-rocket', array( 'wp-rocket@3.19.4', 'autoptimize@3.1.13' ) ),
			'FlyingPress + Perfmatters' => array( 'bricks-flyingpress', array( 'flying-press@5.1.2', 'perfmatters@2.4.9' ) ),
			'two page caches'           => array( 'classic-editor-astra', array( 'w3-total-cache@2.8.13', 'wp-super-cache@3.0.1' ) ),
			'none'                      => array( 'block-theme-vanilla', array() ),
		);
	}

	/**
	 * Detects every known cache plugin with its version.
	 *
	 * @dataProvider fixtures
	 *
	 * @param string   $fixture  Fixture name.
	 * @param string[] $expected Expected "slug@version" values.
	 */
	public function test_detects_cache_plugins( string $fixture, array $expected ): void {
		$components = ( new CachePluginDetector() )->detect( FixtureSiteState::load( $fixture ) );

		$this->assertSame(
			$expected,
			array_map( static fn( Component $c ): string => $c->slug . '@' . $c->version, $components )
		);
		foreach ( $components as $component ) {
			$this->assertSame( 'cache_plugin', $component->family->value );
		}
	}

	/**
	 * Hummingbird's two directory names map to one canonical slug.
	 */
	public function test_hummingbird_alias(): void {
		$state = FixtureSiteState::load( 'block-theme-vanilla' )->with(
			array( 'plugins' => array( array( 'hummingbird-performance/wp-hummingbird.php', 'Hummingbird', '3.15.0' ) ) )
		);

		$components = ( new CachePluginDetector() )->detect( $state );

		$this->assertSame( 'hummingbird', $components[0]->slug );
	}
}

<?php
/**
 * Tests for KeyPluginsDetector.
 *
 * @package Perfloom
 */

namespace Perfloom\Tests\Unit;

use PHPUnit\Framework\TestCase;
use Perfloom\Detector\Component;
use Perfloom\Detector\Detectors\KeyPluginsDetector;
use Perfloom\Tests\Support\FixtureSiteState;

/**
 * Heavy, performance-relevant plugin detection.
 */
final class KeyPluginsDetectorTest extends TestCase {

	/**
	 * Fixture => expected "slug@version" list, in plugin order.
	 *
	 * @return array<string, array{string, list<string>}>
	 */
	public static function fixtures(): array {
		return array(
			'shop with Yoast' => array( 'elementor-litespeed-woo', array( 'woocommerce@10.2.1', 'yoast-seo@26.1' ) ),
			'Contact Form 7'  => array( 'divi-child-rocket', array( 'contact-form-7@6.1.1' ) ),
			'none'            => array( 'block-theme-vanilla', array() ),
		);
	}

	/**
	 * Detects key plugins with versions; Elementor Pro is not one of them.
	 *
	 * @dataProvider fixtures
	 *
	 * @param string   $fixture  Fixture name.
	 * @param string[] $expected Expected "slug@version" values.
	 */
	public function test_detects_key_plugins( string $fixture, array $expected ): void {
		$components = ( new KeyPluginsDetector() )->detect( FixtureSiteState::load( $fixture ) );

		$this->assertSame(
			$expected,
			array_map( static fn( Component $c ): string => $c->slug . '@' . $c->version, $components )
		);
		foreach ( $components as $component ) {
			$this->assertSame( 'key_plugin', $component->family->value );
		}
	}

	/**
	 * Directory names map to readable canonical slugs.
	 */
	public function test_canonical_slugs(): void {
		$state = FixtureSiteState::load( 'block-theme-vanilla' )->with(
			array(
				'plugins' => array(
					array( 'seo-by-rank-math/rank-math.php', 'Rank Math SEO', '1.0.250' ),
					array( 'sitepress-multilingual-cms/sitepress.php', 'WPML Multilingual CMS', '4.7.6' ),
					array( 'revslider/revslider.php', 'Slider Revolution', '6.7.35' ),
					array( 'wordfence/wordfence.php', 'Wordfence Security', '8.1.0' ),
					array( 'jetpack/jetpack.php', 'Jetpack', '15.1' ),
					array( 'wordpress-seo-premium/wp-seo-premium.php', 'Yoast SEO Premium', '26.1' ),
				),
			)
		);

		$this->assertSame(
			array( 'rank-math', 'wpml', 'slider-revolution', 'wordfence', 'jetpack', 'yoast-seo' ),
			array_map( static fn( Component $c ): string => $c->slug, ( new KeyPluginsDetector() )->detect( $state ) )
		);
	}
}

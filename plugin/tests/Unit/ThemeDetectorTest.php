<?php
/**
 * Tests for ThemeDetector.
 *
 * @package Stackbeam
 */

namespace Stackbeam\Tests\Unit;

use PHPUnit\Framework\TestCase;
use Stackbeam\Detector\Component;
use Stackbeam\Detector\Detectors\ThemeDetector;
use Stackbeam\Tests\Support\FixtureSiteState;

/**
 * Theme and parent theme detection.
 */
final class ThemeDetectorTest extends TestCase {

	/**
	 * A standalone theme is reported once, not as a child theme.
	 */
	public function test_standalone_theme(): void {
		$components = ( new ThemeDetector() )->detect( FixtureSiteState::load( 'elementor-litespeed-woo' ) );

		$this->assertEquals(
			array(
				array(
					'family'  => 'theme',
					'slug'    => 'hello-elementor',
					'name'    => 'Hello Elementor',
					'version' => '3.4.4',
					'meta'    => (object) array(
						'block_theme' => false,
						'child_theme' => false,
					),
				),
			),
			array_map( static fn( Component $c ): array => $c->to_array(), $components )
		);
	}

	/**
	 * A child theme is reported with its parent; slugs are lowercased.
	 */
	public function test_child_theme_reports_parent(): void {
		$components = ( new ThemeDetector() )->detect( FixtureSiteState::load( 'divi-child-rocket' ) );

		$this->assertCount( 2, $components );
		$this->assertSame( 'divi-child', $components[0]->slug );
		$this->assertTrue( $components[0]->meta['child_theme'] );
		$this->assertSame( 'parent_theme', $components[1]->family->value );
		$this->assertSame( 'divi', $components[1]->slug );
		$this->assertSame( '4.27.4', $components[1]->version );
	}

	/**
	 * Block themes are flagged.
	 */
	public function test_block_theme_flag(): void {
		$components = ( new ThemeDetector() )->detect( FixtureSiteState::load( 'block-theme-vanilla' ) );

		$this->assertTrue( $components[0]->meta['block_theme'] );
	}

	/**
	 * A missing version header becomes null, not an empty string.
	 */
	public function test_missing_version_is_null(): void {
		$state      = FixtureSiteState::load( 'block-theme-vanilla' )->with(
			array(
				'theme' => array(
					'slug'    => 'custom',
					'name'    => 'Custom',
					'version' => '',
				),
			)
		);
		$components = ( new ThemeDetector() )->detect( $state );

		$this->assertNull( $components[0]->version );
	}
}

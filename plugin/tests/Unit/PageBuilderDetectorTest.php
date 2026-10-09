<?php
/**
 * Tests for PageBuilderDetector.
 *
 * @package Stackbeam
 */

namespace Stackbeam\Tests\Unit;

use PHPUnit\Framework\TestCase;
use Stackbeam\Detector\Component;
use Stackbeam\Detector\Detectors\PageBuilderDetector;
use Stackbeam\Tests\Support\FixtureSiteState;

/**
 * Page builder detection, including theme-based builders and the editor fallback.
 */
final class PageBuilderDetectorTest extends TestCase {

	/**
	 * Slugs of detected builders for a fixture.
	 *
	 * @param string $fixture Fixture name.
	 * @return list<string>
	 */
	private static function slugs( string $fixture ): array {
		return array_map(
			static fn( Component $c ): string => $c->slug,
			( new PageBuilderDetector() )->detect( FixtureSiteState::load( $fixture ) )
		);
	}

	/**
	 * Elementor is detected with its version and the Pro add-on in meta.
	 */
	public function test_elementor_with_pro(): void {
		$components = ( new PageBuilderDetector() )->detect( FixtureSiteState::load( 'elementor-litespeed-woo' ) );

		$this->assertCount( 1, $components );
		$this->assertSame( 'elementor', $components[0]->slug );
		$this->assertSame( '3.32.2', $components[0]->version );
		$this->assertSame(
			array(
				'pro'         => true,
				'pro_version' => '3.32.1',
			),
			$components[0]->meta
		);
	}

	/**
	 * Elementor without Pro says so.
	 */
	public function test_elementor_without_pro(): void {
		$state      = FixtureSiteState::load( 'elementor-litespeed-woo' )->with(
			array( 'plugins' => array( array( 'elementor/elementor.php', 'Elementor', '3.32.2' ) ) )
		);
		$components = ( new PageBuilderDetector() )->detect( $state );

		$this->assertSame( array( 'pro' => false ), $components[0]->meta );
	}

	/**
	 * Divi as a parent theme is detected through the theme.
	 */
	public function test_divi_via_parent_theme(): void {
		$components = ( new PageBuilderDetector() )->detect( FixtureSiteState::load( 'divi-child-rocket' ) );

		$this->assertSame( 'divi', $components[0]->slug );
		$this->assertSame( '4.27.4', $components[0]->version );
		$this->assertTrue( $components[0]->meta['via_theme'] );
	}

	/**
	 * Bricks as the active theme is detected.
	 */
	public function test_bricks_via_theme(): void {
		$this->assertSame( array( 'bricks' ), self::slugs( 'bricks-flyingpress' ) );
	}

	/**
	 * Divi Builder plugin and Divi theme together produce one Divi entry.
	 */
	public function test_divi_plugin_and_theme_not_duplicated(): void {
		$state      = FixtureSiteState::load( 'divi-child-rocket' )->with(
			array( 'plugins' => array( array( 'divi-builder/divi-builder.php', 'Divi Builder', '4.27.4' ) ) )
		);
		$components = ( new PageBuilderDetector() )->detect( $state );

		$this->assertCount( 1, $components );
		$this->assertSame( 'divi', $components[0]->slug );
	}

	/**
	 * With no builder, the block editor is reported as a fallback.
	 */
	public function test_block_editor_fallback(): void {
		$components = ( new PageBuilderDetector() )->detect( FixtureSiteState::load( 'block-theme-vanilla' ) );

		$this->assertSame( 'block-editor', $components[0]->slug );
		$this->assertTrue( $components[0]->meta['fallback'] );
	}

	/**
	 * With the Classic Editor plugin and no builder, the classic editor is reported.
	 */
	public function test_classic_editor_fallback(): void {
		$this->assertSame( array( 'classic-editor' ), self::slugs( 'classic-editor-astra' ) );
	}

	/**
	 * Lite and Pro Beaver Builder map to one canonical slug.
	 */
	public function test_beaver_builder_variants_collapse(): void {
		$state = FixtureSiteState::load( 'block-theme-vanilla' )->with(
			array(
				'plugins' => array(
					array( 'bb-plugin/fl-builder.php', 'Beaver Builder Plugin (Pro Version)', '2.9.3' ),
					array( 'beaver-builder-lite-version/fl-builder.php', 'Beaver Builder Plugin (Lite Version)', '2.9.3' ),
				),
			)
		);

		$components = ( new PageBuilderDetector() )->detect( $state );

		$this->assertCount( 1, $components );
		$this->assertSame( 'beaver-builder', $components[0]->slug );
		$this->assertSame( 'Beaver Builder Plugin (Pro Version)', $components[0]->name );
	}
}

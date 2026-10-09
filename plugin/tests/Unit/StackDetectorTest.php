<?php
/**
 * Tests for StackDetector and Snapshot.
 *
 * @package Perfloom
 */

namespace Perfloom\Tests\Unit;

use PHPUnit\Framework\TestCase;
use Perfloom\Detector\Family;
use Perfloom\Detector\HomePage;
use Perfloom\Detector\Snapshot;
use Perfloom\Detector\StackDetector;
use Perfloom\Tests\Support\FixtureSiteState;

/**
 * Full snapshot shape and determinism.
 */
final class StackDetectorTest extends TestCase {

	/**
	 * The week-2 target stack: Elementor, LiteSpeed Cache and WooCommerce all appear with versions.
	 */
	public function test_target_stack_snapshot(): void {
		$snapshot = ( new StackDetector( FixtureSiteState::load( 'elementor-litespeed-woo' ) ) )->snapshot()->to_array();

		$this->assertSame( Snapshot::SCHEMA_VERSION, $snapshot['schema_version'] );
		$this->assertSame( array( 'schema_version', 'components', 'plugins', 'environment', 'home_page' ), array_keys( $snapshot ) );
		$this->assertSame(
			array(
				'fetched' => false,
				'error'   => 'http_error',
			),
			$snapshot['home_page']
		);

		$components = array();
		foreach ( $snapshot['components'] as $c ) {
			$components[ $c['family'] . ':' . $c['slug'] ] = $c['version'];
		}
		$this->assertSame(
			array(
				'cache_plugin:litespeed-cache' => '7.5.0.1',
				'key_plugin:woocommerce'       => '10.2.1',
				'key_plugin:yoast-seo'         => '26.1',
				'page_builder:elementor'       => '3.32.2',
				'theme:hello-elementor'        => '3.4.4',
			),
			$components
		);

		$litespeed = $snapshot['components'][0];
		$this->assertSame( 'litespeed-cache', $litespeed['slug'] );
		$this->assertInstanceOf( \stdClass::class, $litespeed['settings'] );
		$this->assertTrue( $litespeed['settings']->page_cache );
		$this->assertTrue( $litespeed['settings']->css_minify );
		$this->assertTrue( $litespeed['settings']->lazy_load_images );

		$plugins = array_column( $snapshot['plugins'], 'version', 'slug' );
		$this->assertSame( '10.2.1', $plugins['woocommerce'] );
		$this->assertSame(
			array( 'elementor', 'elementor-pro', 'litespeed-cache', 'woocommerce', 'wordpress-seo' ),
			array_keys( $plugins ),
			'plugins are sorted by slug'
		);
	}

	/**
	 * Plugin order in the database does not change the snapshot (the API caches by fingerprint).
	 */
	public function test_snapshot_is_deterministic(): void {
		$state    = FixtureSiteState::load( 'divi-child-rocket' );
		$data     = require dirname( __DIR__ ) . '/fixtures/divi-child-rocket.php';
		$reversed = $state->with( array( 'plugins' => array_reverse( $data['plugins'] ) ) );

		$this->assertSame(
			wp_json_encode( ( new StackDetector( $state ) )->snapshot()->to_array() ),
			wp_json_encode( ( new StackDetector( $reversed ) )->snapshot()->to_array() )
		);
	}

	/**
	 * Single-file plugins get a slug without ".php".
	 */
	public function test_single_file_plugin_slug(): void {
		$snapshot = ( new StackDetector( FixtureSiteState::load( 'classic-editor-astra' ) ) )->snapshot();

		$this->assertContains( 'hello', array_column( $snapshot->to_array()['plugins'], 'slug' ) );
	}

	/**
	 * Snapshot::of() filters by family.
	 */
	public function test_of_filters_by_family(): void {
		$snapshot = ( new StackDetector( FixtureSiteState::load( 'divi-child-rocket' ) ) )->snapshot();

		$this->assertCount( 2, $snapshot->of( Family::CachePlugin ) );
		$this->assertCount( 1, $snapshot->of( Family::ParentTheme ) );
	}

	/**
	 * Nothing outside the documented keys leaks into the snapshot.
	 */
	public function test_plugin_entries_only_carry_slug_and_version(): void {
		$snapshot = ( new StackDetector( FixtureSiteState::load( 'elementor-litespeed-woo' ) ) )->snapshot()->to_array();

		foreach ( $snapshot['plugins'] as $plugin ) {
			$this->assertSame( array( 'slug', 'version' ), array_keys( $plugin ) );
		}
	}

	/**
	 * Component meta always encodes as a JSON object, even when empty.
	 */
	public function test_meta_encodes_as_json_object(): void {
		$snapshot = ( new StackDetector( FixtureSiteState::load( 'elementor-litespeed-woo' ) ) )->snapshot()->to_array();
		$json     = (string) wp_json_encode( $snapshot );

		$this->assertStringNotContainsString( '"meta":[]', $json );
		$this->assertStringContainsString( '"slug":"litespeed-cache","version":"7.5.0.1","meta":{}', $json );
	}

	/**
	 * Header names (often the client's name for custom themes) never appear in the snapshot.
	 */
	public function test_header_names_are_not_serialised(): void {
		$state = FixtureSiteState::load( 'divi-child-rocket' )->with(
			array(
				'theme' => array(
					'slug'    => 'acme-dental-child',
					'name'    => 'Acme Dental Child',
					'version' => '1.0.0',
				),
			)
		);

		$json = (string) wp_json_encode( ( new StackDetector( $state ) )->snapshot()->to_array() );

		$this->assertStringNotContainsString( 'Acme Dental', $json );
		$this->assertStringNotContainsString( '"name"', $json );
	}

	/**
	 * A fetched home page adds counts and, from its headers, a CDN component.
	 */
	public function test_home_page_and_cdn_in_snapshot(): void {
		$page  = new HomePage( true, null, 200, 142, 1834, 23, 4, 11, 9, 6, array( 'cf-ray' => 'abc' ) );
		$state = FixtureSiteState::load( 'elementor-litespeed-woo' )->with( array( 'home_page' => $page ) );

		$snapshot = ( new StackDetector( $state ) )->snapshot()->to_array();

		$this->assertSame(
			array(
				'fetched'         => true,
				'status'          => 200,
				'html_kb'         => 142,
				'dom_nodes'       => 1834,
				'scripts'         => 23,
				'delayed_scripts' => 4,
				'inline_scripts'  => 11,
				'styles'          => 9,
				'inline_styles'   => 6,
			),
			$snapshot['home_page']
		);
		$this->assertContains( 'cdn:cloudflare', array_map( static fn( array $c ): string => $c['family'] . ':' . $c['slug'], $snapshot['components'] ) );
		$this->assertStringNotContainsString( 'cf-ray', (string) wp_json_encode( $snapshot ) );
	}

	/**
	 * Every family has a label, so new cases cannot break the admin table.
	 */
	public function test_every_family_has_a_label(): void {
		foreach ( Family::cases() as $family ) {
			$this->assertNotSame( '', \Perfloom\Admin\Page::label_for_family( $family ) );
		}
	}
}

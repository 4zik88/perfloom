<?php
/**
 * Tests for the cache-plugin settings readers.
 *
 * @package Perfloom
 */

namespace Perfloom\Tests\Unit;

use PHPUnit\Framework\TestCase;
use Perfloom\Detector\Detectors\CachePluginDetector;
use Perfloom\Detector\Detectors\CacheSettings\CacheSettings;
use Perfloom\Tests\Support\FixtureSiteState;

/**
 * Whitelisted settings per cache plugin.
 */
final class CacheSettingsTest extends TestCase {

	/**
	 * LiteSpeed: '' and '1' strings become booleans; js_defer 2 means delay.
	 */
	public function test_litespeed_cache(): void {
		$this->assertSame(
			array(
				'page_cache'         => true,
				'css_minify'         => true,
				'css_combine'        => false,
				'js_minify'          => false,
				'js_combine'         => false,
				'unused_css_removal' => false,
				'lazy_load_images'   => true,
				'js_defer'           => false,
				'js_delay'           => true,
			),
			CacheSettings::read( 'litespeed-cache', FixtureSiteState::load( 'elementor-litespeed-woo' ) )
		);
	}

	/**
	 * WP Rocket: only whitelisted keys, never licence keys or CDN hostnames.
	 */
	public function test_wp_rocket(): void {
		$settings = CacheSettings::read( 'wp-rocket', FixtureSiteState::load( 'divi-child-rocket' ) );

		$this->assertSame(
			array(
				'css_minify'         => true,
				'js_minify'          => false,
				'js_combine'         => false,
				'js_defer'           => true,
				'js_delay'           => true,
				'unused_css_removal' => false,
				'lazy_load_images'   => true,
			),
			$settings
		);

		$json = (string) wp_json_encode( $settings );
		$this->assertStringNotContainsString( 'secret', $json );
		$this->assertStringNotContainsString( 'acme', $json );
	}

	/**
	 * W3TC: minification only counts when the minify module itself is on.
	 */
	public function test_w3_total_cache(): void {
		$this->assertSame(
			array(
				'page_cache'       => true,
				'lazy_load_images' => false,
				'css_minify'       => false,
				'js_minify'        => false,
			),
			CacheSettings::read( 'w3-total-cache', FixtureSiteState::load( 'classic-editor-astra' ) )
		);
	}

	/**
	 * Plugins without a reader get null; a supported plugin with nothing stored gets an empty map.
	 */
	public function test_unsupported_and_unconfigured(): void {
		$empty = FixtureSiteState::load( 'block-theme-vanilla' );

		$this->assertNull( CacheSettings::read( 'autoptimize', $empty ) );
		$this->assertSame( array(), CacheSettings::read( 'litespeed-cache', $empty ) );
		$this->assertSame( array(), CacheSettings::read( 'wp-rocket', $empty ) );
		$this->assertSame( array(), CacheSettings::read( 'w3-total-cache', $empty ) );
	}

	/**
	 * Unexpected stored types never break a reader or produce non-boolean values.
	 */
	public function test_odd_option_types(): void {
		$state = FixtureSiteState::load( 'block-theme-vanilla' );

		$litespeed = CacheSettings::read(
			'litespeed-cache',
			$state->with(
				array(
					'options' => array(
						'litespeed.conf.cache'         => '0',
						'litespeed.conf.media-lazy'    => array( 'x' ),
						'litespeed.conf.optm-js_defer' => '2',
					),
				)
			)
		);
		$this->assertSame(
			array(
				'page_cache'       => false,
				'lazy_load_images' => true,
				'js_defer'         => false,
				'js_delay'         => true,
			),
			$litespeed
		);

		$object_defer = CacheSettings::read(
			'litespeed-cache',
			$state->with( array( 'options' => array( 'litespeed.conf.optm-js_defer' => new \stdClass() ) ) )
		);
		$this->assertSame( array(), $object_defer, 'a non-scalar defer value is ignored' );

		$this->assertSame(
			array(),
			CacheSettings::read( 'wp-rocket', $state->with( array( 'options' => array( 'wp_rocket_settings' => 'corrupted' ) ) ) )
		);
	}

	/**
	 * Every reader returns only whitelisted keys with boolean values.
	 */
	public function test_readers_stay_inside_the_whitelist(): void {
		$cases = array(
			'litespeed-cache' => 'elementor-litespeed-woo',
			'wp-rocket'       => 'divi-child-rocket',
			'w3-total-cache'  => 'classic-editor-astra',
		);
		foreach ( $cases as $slug => $fixture ) {
			$settings = CacheSettings::read( $slug, FixtureSiteState::load( $fixture ) );
			$this->assertNotEmpty( $settings, $slug );
			foreach ( (array) $settings as $key => $value ) {
				$this->assertContains( $key, CacheSettings::KEYS, $slug );
				$this->assertIsBool( $value, $slug . ':' . $key );
			}
		}
	}

	/**
	 * The detector attaches settings to supported plugins and null to the rest.
	 */
	public function test_detector_attaches_settings(): void {
		$by_slug = array();
		foreach ( ( new CachePluginDetector() )->detect( FixtureSiteState::load( 'divi-child-rocket' ) ) as $component ) {
			$by_slug[ $component->slug ] = $component;
		}

		$this->assertTrue( $by_slug['wp-rocket']->settings['lazy_load_images'] ?? null );
		$this->assertNull( $by_slug['autoptimize']->settings );
	}
}

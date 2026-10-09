<?php
/**
 * Tests for Component serialisation.
 *
 * @package Perfloom
 */

namespace Perfloom\Tests\Unit;

use PHPUnit\Framework\TestCase;
use Perfloom\Detector\Component;
use Perfloom\Detector\Family;

/**
 * Component to_array() shape.
 */
final class ComponentTest extends TestCase {

	/**
	 * Without a settings reader, settings serialise as null.
	 */
	public function test_settings_default_to_null(): void {
		$component = new Component( Family::CachePlugin, 'autoptimize', 'Autoptimize', '3.1.13' );

		$this->assertSame( array( 'family', 'slug', 'version', 'meta', 'settings' ), array_keys( $component->to_array() ) );
		$this->assertNull( $component->to_array()['settings'] );
	}

	/**
	 * Settings encode as a JSON object with sorted keys, even when empty.
	 */
	public function test_settings_encode_as_sorted_object(): void {
		$component = ( new Component( Family::CachePlugin, 'wp-rocket', 'WP Rocket' ) )
			->with_settings(
				array(
					'lazy_load_images' => true,
					'css_minify'       => false,
				)
			);

		$this->assertSame(
			'{"css_minify":false,"lazy_load_images":true}',
			wp_json_encode( $component->to_array()['settings'] )
		);
		$this->assertSame( '{}', wp_json_encode( $component->with_settings( array() )->to_array()['settings'] ) );
	}

	/**
	 * Copying with settings keeps every other field and leaves the original alone.
	 */
	public function test_with_settings_keeps_other_fields(): void {
		$original = new Component( Family::CachePlugin, 'litespeed-cache', 'LiteSpeed Cache', '7.5.0.1', array( 'x' => 1 ) );
		$copy     = $original->with_settings( array( 'page_cache' => true ) );

		$this->assertSame(
			array( 'litespeed-cache', 'LiteSpeed Cache', '7.5.0.1', array( 'x' => 1 ) ),
			array( $copy->slug, $copy->name, $copy->version, $copy->meta )
		);
		$this->assertSame( array( 'page_cache' => true ), $copy->settings );
		$this->assertNull( $original->settings );
	}
}

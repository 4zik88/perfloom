<?php
/**
 * Tests for CdnDetector.
 *
 * @package Perfloom
 */

namespace Perfloom\Tests\Unit;

use PHPUnit\Framework\TestCase;
use Perfloom\Detector\Component;
use Perfloom\Detector\Detectors\CdnDetector;
use Perfloom\Detector\HomePage;
use Perfloom\Tests\Support\FixtureSiteState;

/**
 * CDN detection from response headers, plugins and settings.
 */
final class CdnDetectorTest extends TestCase {

	/**
	 * Detects on a vanilla site with the given extra state.
	 *
	 * @param array<string, mixed> $overrides Fixture keys to replace.
	 * @return array<string, array<string, bool|int|string>> slug => meta
	 */
	private static function detect( array $overrides ): array {
		$found = array();
		foreach ( ( new CdnDetector() )->detect( FixtureSiteState::load( 'block-theme-vanilla' )->with( $overrides ) ) as $component ) {
			self::assertSame( 'cdn', $component->family->value );
			$found[ $component->slug ] = $component->meta;
		}
		return $found;
	}

	/**
	 * A fetched page carrying the given CDN headers.
	 *
	 * @param array<string, string> $headers Lower-case CDN headers.
	 */
	private static function page( array $headers ): HomePage {
		return new HomePage( true, null, 200, 10, 100, 1, 0, 1, 1, 1, $headers );
	}

	/**
	 * Header signals for each CDN.
	 */
	public function test_header_signals(): void {
		$this->assertSame(
			array(
				'cloudflare' => array(
					'via_headers' => true,
					'via_plugin'  => false,
				),
			),
			self::detect( array( 'home_page' => self::page( array( 'cf-ray' => 'abc-AMS' ) ) ) )
		);
		$this->assertArrayHasKey( 'cloudflare', self::detect( array( 'home_page' => self::page( array( 'server' => 'cloudflare' ) ) ) ) );
		$this->assertArrayHasKey( 'bunnycdn', self::detect( array( 'home_page' => self::page( array( 'server' => 'BunnyCDN-DE1-123' ) ) ) ) );
		$this->assertArrayHasKey( 'bunnycdn', self::detect( array( 'home_page' => self::page( array( 'cdn-pullzone' => '12345' ) ) ) ) );
		$this->assertArrayHasKey( 'quic-cloud', self::detect( array( 'home_page' => self::page( array( 'x-qc-pop' => 'EU-DE-FRA' ) ) ) ) );
		$this->assertSame( array(), self::detect( array( 'home_page' => self::page( array( 'server' => 'nginx' ) ) ) ) );
	}

	/**
	 * Plugin and setting signals, including both signals at once.
	 */
	public function test_plugin_and_setting_signals(): void {
		$this->assertSame(
			array(
				'cloudflare' => array(
					'via_headers' => true,
					'via_plugin'  => true,
				),
			),
			self::detect(
				array(
					'plugins'   => array( array( 'cloudflare/cloudflare.php', 'Cloudflare', '4.12.8' ) ),
					'home_page' => self::page( array( 'cf-ray' => 'abc' ) ),
				)
			)
		);
		$this->assertSame(
			array(
				'bunnycdn' => array(
					'via_headers' => false,
					'via_plugin'  => true,
				),
			),
			self::detect( array( 'plugins' => array( array( 'bunnycdn/bunnycdn.php', 'bunny.net', '2.3.4' ) ) ) )
		);
		$this->assertArrayHasKey(
			'quic-cloud',
			self::detect(
				array(
					'plugins' => array( array( 'litespeed-cache/litespeed-cache.php', 'LiteSpeed Cache', '7.9.1' ) ),
					'options' => array( 'litespeed.conf.cdn-quic' => '1' ),
				)
			)
		);
		$this->assertArrayHasKey(
			'jetpack-cdn',
			self::detect(
				array(
					'plugins' => array( array( 'jetpack/jetpack.php', 'Jetpack', '15.1' ) ),
					'options' => array( 'jetpack_active_modules' => array( 'stats', 'photon' ) ),
				)
			)
		);
	}

	/**
	 * Settings left behind by inactive plugins, or switched off, do not count.
	 */
	public function test_inactive_or_disabled_settings_are_ignored(): void {
		$this->assertSame( array(), self::detect( array( 'options' => array( 'litespeed.conf.cdn-quic' => '1' ) ) ) );
		$this->assertSame(
			array(),
			self::detect(
				array(
					'plugins' => array( array( 'litespeed-cache/litespeed-cache.php', 'LiteSpeed Cache', '7.9.1' ) ),
					'options' => array( 'litespeed.conf.cdn-quic' => '' ),
				)
			)
		);
		$this->assertSame(
			array(),
			self::detect(
				array(
					'plugins' => array( array( 'jetpack/jetpack.php', 'Jetpack', '15.1' ) ),
					'options' => array( 'jetpack_active_modules' => 'photon' ),
				)
			)
		);
	}

	/**
	 * A blocked fetch (e.g. 403 from Cloudflare) still yields header signals.
	 */
	public function test_failed_fetch_keeps_header_signals(): void {
		$this->assertArrayHasKey( 'cloudflare', self::detect( array( 'home_page' => HomePage::failed( 'http_403', 403, array( 'cf-ray' => 'abc' ) ) ) ) );
	}

	/**
	 * Components carry no version: a CDN is a service, not a versioned plugin.
	 */
	public function test_no_version(): void {
		$components = ( new CdnDetector() )->detect(
			FixtureSiteState::load( 'block-theme-vanilla' )->with( array( 'home_page' => self::page( array( 'cf-ray' => 'abc' ) ) ) )
		);

		$this->assertSame( array( null ), array_map( static fn( Component $c ): ?string => $c->version, $components ) );
	}
}

<?php
/**
 * Tests for Environment.
 *
 * @package Stackbeam
 */

namespace Stackbeam\Tests\Unit;

use PHPUnit\Framework\TestCase;
use Stackbeam\Detector\Environment;
use Stackbeam\Tests\Support\FixtureSiteState;

/**
 * Environment facts and server normalisation.
 */
final class EnvironmentTest extends TestCase {

	/**
	 * Raw SERVER_SOFTWARE => normalised value.
	 *
	 * @return array<string, array{string, string}>
	 */
	public static function servers(): array {
		return array(
			'apache with os'       => array( 'Apache/2.4.62 (Debian)', 'Apache/2.4' ),
			'nginx full version'   => array( 'nginx/1.27.4', 'nginx/1.27' ),
			'litespeed no version' => array( 'LiteSpeed', 'LiteSpeed' ),
			'openlitespeed'        => array( 'OpenLiteSpeed/1.8.3', 'OpenLiteSpeed/1.8' ),
			'major only'           => array( 'Caddy/2', 'Caddy/2' ),
			'empty'                => array( '', 'unknown' ),
			'garbage'              => array( '<script>', 'unknown' ),
		);
	}

	/**
	 * Server software is reduced to product and major.minor.
	 *
	 * @dataProvider servers
	 *
	 * @param string $raw      Raw value.
	 * @param string $expected Normalised value.
	 */
	public function test_normalise_server( string $raw, string $expected ): void {
		$this->assertSame( $expected, Environment::normalise_server( $raw ) );
	}

	/**
	 * Environment is read from SiteState.
	 */
	public function test_from_state(): void {
		$env = Environment::from_state( FixtureSiteState::load( 'elementor-litespeed-woo' ) );

		$this->assertSame(
			array(
				'php_version'         => '8.2.29',
				'wp_version'          => '6.8.3',
				'server_software'     => 'LiteSpeed',
				'object_cache'        => true,
				'multisite'           => false,
				'active_plugin_count' => 5,
			),
			$env->to_array()
		);
	}
}

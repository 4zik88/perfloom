<?php
/**
 * Tests for HomePageParser and HomePage.
 *
 * @package Perfloom
 */

namespace Perfloom\Tests\Unit;

use PHPUnit\Framework\TestCase;
use Perfloom\Detector\HomePage;
use Perfloom\Detector\HomePageParser;

/**
 * Home-page parsing into counts, and serialisation.
 */
final class HomePageParserTest extends TestCase {

	/**
	 * Reads an HTML fixture.
	 *
	 * @param string $name Fixture file name without extension.
	 */
	private static function html( string $name = 'elementor-home' ): string {
		// phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- local test fixture, not a remote URL.
		return (string) file_get_contents( dirname( __DIR__ ) . '/fixtures/html/' . $name . '.html' );
	}

	/**
	 * Scripts, styles and elements are counted; JSON-LD and templates are not scripts.
	 */
	public function test_counts_assets_and_elements(): void {
		$page = HomePageParser::parse( 200, 'text/html; charset=UTF-8', array(), self::html() );

		$this->assertTrue( $page->fetched );
		$this->assertSame( 200, $page->status );
		$this->assertSame( 5, $page->scripts, 'jquery, module, elementor frontend, plus two delayed by LiteSpeed / WP Rocket' );
		$this->assertSame( 2, $page->delayed_scripts, 'data-src and data-rocket-src' );
		$this->assertSame( 2, $page->inline_scripts, 'dataLayer and a delayed inline block; ld+json and text/template are not JavaScript' );
		$this->assertSame( 3, $page->styles, 'two stylesheets plus "preload stylesheet"' );
		$this->assertSame( 2, $page->inline_styles );
		$this->assertGreaterThan( 20, $page->dom_nodes );
		$this->assertSame( (int) ceil( strlen( self::html() ) / 1024 ), $page->html_kb );
	}

	/**
	 * Serialised form carries counts only: no HTML, URLs, titles or headers.
	 */
	public function test_serialises_counts_only(): void {
		$page = HomePageParser::parse( 200, 'text/html', array( 'server' => 'cloudflare' ), self::html() );
		$data = $page->to_array();

		$this->assertSame(
			array( 'fetched', 'status', 'html_kb', 'dom_nodes', 'scripts', 'delayed_scripts', 'inline_scripts', 'styles', 'inline_styles' ),
			array_keys( $data )
		);
		$json = (string) wp_json_encode( $data );
		$this->assertStringNotContainsString( 'acme', $json );
		$this->assertStringNotContainsString( 'cloudflare', $json );
	}

	/**
	 * Only whitelisted CDN headers are kept, with lower-cased names.
	 */
	public function test_keeps_only_cdn_headers(): void {
		$page = HomePageParser::parse(
			200,
			'text/html',
			array(
				'Server'       => 'cloudflare',
				'CF-RAY'       => '8a1b2c3d4e5f-AMS',
				'Set-Cookie'   => 'session=secret',
				'X-Powered-By' => 'PHP/8.3.1',
			),
			self::html()
		);

		$this->assertSame(
			array(
				'cf-ray' => '8a1b2c3d4e5f-AMS',
				'server' => 'cloudflare',
			),
			$page->headers,
			'sorted by name for determinism'
		);
	}

	/**
	 * Failures produce a failed page with a short error code and no counts.
	 */
	public function test_failures(): void {
		$this->assertSame(
			array(
				'fetched' => false,
				'error'   => 'http_503',
			),
			HomePageParser::parse( 503, 'text/html', array(), 'down' )->to_array()
		);
		$this->assertSame(
			array(
				'fetched' => false,
				'error'   => 'not_html',
			),
			HomePageParser::parse( 200, 'application/json', array(), '{}' )->to_array()
		);
		$this->assertSame(
			array(
				'fetched' => false,
				'error'   => 'empty_body',
			),
			HomePageParser::parse( 200, 'text/html', array(), '   ' )->to_array()
		);
	}

	/**
	 * A failed page still keeps its CDN headers: a 403 from Cloudflare is still Cloudflare.
	 */
	public function test_failed_page_keeps_cdn_headers(): void {
		$page = HomePageParser::parse( 403, 'text/html', array( 'cf-ray' => 'abc' ), 'blocked' );

		$this->assertFalse( $page->fetched );
		$this->assertSame( array( 'cf-ray' => 'abc' ), $page->headers );
	}

	/**
	 * Broken markup is still counted without warnings.
	 */
	public function test_malformed_html(): void {
		$page = HomePageParser::parse( 200, 'text/html', array(), self::html( 'malformed' ) );

		$this->assertTrue( $page->fetched );
		$this->assertSame( 1, $page->scripts );
		$this->assertSame( 1, $page->styles );
	}

	/**
	 * The transient form round-trips, and junk in the transient is rejected.
	 */
	public function test_cache_round_trip(): void {
		$page = HomePageParser::parse( 200, 'text/html', array( 'cf-ray' => 'abc' ), self::html() );

		$this->assertEquals( $page, HomePage::from_cache( $page->to_cache() ) );
		$this->assertEquals( HomePage::failed( 'timeout' ), HomePage::from_cache( HomePage::failed( 'timeout' )->to_cache() ) );
		$this->assertNull( HomePage::from_cache( array( 'fetched' => 'yes' ) ) );

		$tampered                          = $page->to_cache();
		$tampered['headers']['set-cookie'] = 'session=secret';
		$this->assertSame( array( 'cf-ray' => 'abc' ), HomePage::from_cache( $tampered )?->headers, 'non-whitelisted headers are dropped on read' );
		$this->assertNull( HomePage::from_cache( 'garbage' ) );
	}

	/**
	 * A body at the size limit was cut off by the HTTP layer, so its counts would be wrong.
	 */
	public function test_too_large(): void {
		$body = '<html><body>' . str_repeat( 'a', HomePageParser::MAX_BYTES ) . '</body></html>';
		$page = HomePageParser::parse( 200, 'text/html', array( 'cf-ray' => 'abc' ), substr( $body, 0, HomePageParser::MAX_BYTES ) );

		$this->assertSame(
			array(
				'fetched' => false,
				'error'   => 'too_large',
			),
			$page->to_array()
		);
		$this->assertSame( array( 'cf-ray' => 'abc' ), $page->headers, 'CDN headers still count' );
	}
}

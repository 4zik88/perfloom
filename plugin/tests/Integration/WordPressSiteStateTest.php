<?php
/**
 * Integration tests for WordPressSiteState against a real WordPress.
 *
 * @package Perfloom
 */

namespace Perfloom\Tests\Integration;

use Perfloom\Detector\HomePageParser;
use Perfloom\Detector\PluginInfo;
use Perfloom\Detector\WordPressSiteState;
use WP_UnitTestCase;

/**
 * Reads plugins, theme and environment from the test install.
 */
final class WordPressSiteStateTest extends WP_UnitTestCase {

	/**
	 * Requests seen by the fake HTTP layer.
	 *
	 * @var list<array{string, array<string, mixed>}>
	 */
	private array $requests = array();

	/**
	 * Starts every home-page test without a cached result.
	 */
	public function set_up(): void {
		parent::set_up();
		delete_transient( WordPressSiteState::HOME_PAGE_TRANSIENT );
		$this->requests = array();
	}

	/**
	 * Active plugins are read from the active_plugins option with header data.
	 */
	public function test_reads_active_plugins_with_versions(): void {
		update_option( 'active_plugins', array( 'perfloom/perfloom.php', 'missing/missing.php' ) );

		$plugins = ( new WordPressSiteState() )->active_plugins();

		$this->assertCount( 1, $plugins, 'plugins missing on disk are skipped' );
		$this->assertSame( 'perfloom', $plugins[0]->slug );
		$this->assertSame( 'Perfloom', $plugins[0]->name );
		$this->assertSame( \Perfloom\VERSION, $plugins[0]->version );
	}

	/**
	 * Directory slugs come from WordPress's own update transients, and only
	 * entries that wordpress.org returned count.
	 */
	public function test_reads_directory_slugs_from_update_transients(): void {
		$this->assertSame(
			array(
				'plugins' => array(),
				'themes'  => array(),
			),
			( new WordPressSiteState() )->directory_slugs(),
			'before any update check'
		);

		set_site_transient(
			'update_plugins',
			(object) array(
				'response'  => array(
					'Contact-Form-7/wp-contact-form-7.php' => (object) array(
						'id'   => 'w.org/plugins/contact-form-7',
						'slug' => 'contact-form-7',
					),
				),
				'no_update' => array(
					'hello.php'                     => (object) array(
						'id'   => 'w.org/plugins/hello-dolly',
						'slug' => 'hello-dolly',
					),
					'acme-premium/acme-premium.php' => (object) array(
						'id'   => 'updates.acme.example/acme-premium',
						'slug' => 'acme-premium',
					),
				),
			)
		);
		set_site_transient(
			'update_themes',
			(object) array(
				'response'  => array(),
				'no_update' => array(
					'astra'      => array( 'url' => 'https://wordpress.org/themes/astra/' ),
					'acme-child' => array( 'url' => 'https://acme.example/themes/' ),
				),
			)
		);

		$this->assertSame(
			array(
				'plugins' => array( 'contact-form-7', 'hello' ),
				'themes'  => array( 'astra' ),
			),
			( new WordPressSiteState() )->directory_slugs()
		);
	}

	/**
	 * No active plugins gives an empty list.
	 */
	public function test_no_active_plugins(): void {
		update_option( 'active_plugins', array() );

		$this->assertSame( array(), ( new WordPressSiteState() )->active_plugins() );
	}

	/**
	 * Existing options come back as stored; missing ones as null, not false.
	 */
	public function test_option_reads_existing_and_missing_options(): void {
		update_option( 'perfloom_test_flag', '1' );

		$state = new WordPressSiteState();

		$this->assertSame( '1', $state->option( 'perfloom_test_flag' ) );
		$this->assertNull( $state->option( 'perfloom_option_that_does_not_exist' ) );
	}

	/**
	 * Without W3 Total Cache loaded there is no W3TC config.
	 */
	public function test_w3tc_config_is_null_without_w3tc(): void {
		$this->assertNull( ( new WordPressSiteState() )->w3tc_config( 'pgcache.enabled' ) );
	}

	/**
	 * Without WP Super Cache loaded there is no config, and only the whitelisted
	 * variable can ever be read.
	 */
	public function test_wpsc_config_is_null_without_wp_super_cache(): void {
		$state = new WordPressSiteState();
		$this->assertNull( $state->wpsc_config( 'cache_enabled' ) );
		$this->assertNull( $state->wpsc_config( 'cache_path' ) );
	}

	/**
	 * Theme facts match WordPress.
	 */
	public function test_reads_theme(): void {
		$state = new WordPressSiteState();
		$theme = wp_get_theme();

		$this->assertSame( $theme->get_stylesheet(), $state->theme()->slug );
		$this->assertSame( $theme->get( 'Version' ), $state->theme()->version );
		$this->assertSame( $theme->is_block_theme(), $state->theme()->block_theme );
	}

	/**
	 * Environment facts match the runtime.
	 */
	public function test_reads_environment(): void {
		$state = new WordPressSiteState();

		$this->assertSame( PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION . '.' . PHP_RELEASE_VERSION, $state->php_version() );
		$this->assertSame( get_bloginfo( 'version' ), $state->wp_version() );
		$this->assertSame( is_multisite(), $state->multisite() );
		// wp_using_ext_object_cache() may return null before it is first set; the reader casts to bool.
		$this->assertSame( (bool) wp_using_ext_object_cache(), $state->object_cache() );
	}

	/**
	 * Slug derivation from plugin basenames.
	 */
	public function test_slug_from_file(): void {
		$this->assertSame( 'litespeed-cache', PluginInfo::slug_from_file( 'litespeed-cache/litespeed-cache.php' ) );
		$this->assertSame( 'hello', PluginInfo::slug_from_file( 'hello.php' ) );
	}

	/**
	 * Answers every HTTP request with the given response instead of the network.
	 *
	 * @param array<string, mixed>|\WP_Error $response Fake response.
	 */
	private function fake_http( array|\WP_Error $response ): void {
		add_filter(
			'pre_http_request',
			function ( $pre, array $args, string $url ) use ( $response ) {
				$this->requests[] = array( $url, $args );
				return $response;
			},
			10,
			3
		);
	}

	/**
	 * A fake HTML response.
	 *
	 * @param int                   $code    HTTP status.
	 * @param array<string, string> $headers Extra headers.
	 * @return array<string, mixed>
	 */
	private static function response( int $code, array $headers = array() ): array {
		return array(
			'headers'  => $headers + array( 'Content-Type' => 'text/html; charset=UTF-8' ),
			'body'     => '<html><head><link rel="stylesheet" href="a.css"></head><body><p>x</p></body></html>', // phpcs:ignore WordPress.WP.EnqueuedResources.NonEnqueuedStylesheet -- fake HTTP body, not page output.
			'response' => array(
				'code'    => $code,
				'message' => '',
			),
			'cookies'  => array(),
			'filename' => null,
		);
	}

	/**
	 * One request to the home URL, with a timeout, a cache-bypass header and our user agent.
	 */
	public function test_home_page_fetch(): void {
		$this->fake_http(
			self::response(
				200,
				array(
					'CF-Ray'     => 'abc-AMS',
					'Set-Cookie' => 'session=secret',
				)
			)
		);

		$page = ( new WordPressSiteState() )->home_page();

		$this->assertTrue( $page->fetched );
		$this->assertSame( 1, $page->styles );
		$this->assertSame( array( 'cf-ray' => 'abc-AMS' ), $page->headers );

		$this->assertCount( 1, $this->requests );
		[ $url, $args ] = $this->requests[0];
		$this->assertSame( home_url( '/' ), $url );
		$this->assertSame( 10, $args['timeout'] );
		$this->assertSame( 'no-cache', $args['headers']['Cache-Control'] ?? null );
		$this->assertStringStartsWith( 'Perfloom/', $args['user-agent'] );
		$this->assertSame( HomePageParser::MAX_BYTES, $args['limit_response_size'] );
		$this->assertFalse( $args['sslverify'], 'loopback like core: self-signed certificates on local/staging sites' );

		$stored = get_transient( WordPressSiteState::HOME_PAGE_TRANSIENT );
		$this->assertSame(
			array( 'fetched', 'error', 'status', 'html_kb', 'dom_nodes', 'scripts', 'delayed_scripts', 'inline_scripts', 'styles', 'inline_styles', 'headers' ),
			array_keys( $stored ),
			'only counts and CDN headers are cached, never the HTML'
		);
		$this->assertSame( array( 'cf-ray' => 'abc-AMS' ), $stored['headers'] );
	}

	/**
	 * The result is reused from the transient: a second reader makes no request.
	 */
	public function test_home_page_is_cached(): void {
		$this->fake_http( self::response( 200 ) );

		( new WordPressSiteState() )->home_page();
		$again = ( new WordPressSiteState() )->home_page();

		$this->assertTrue( $again->fetched );
		$this->assertCount( 1, $this->requests );
	}

	/**
	 * Transport errors and HTTP errors become short error codes, not exceptions.
	 */
	public function test_home_page_failures(): void {
		$this->fake_http( new \WP_Error( 'http_request_failed', 'cURL error 28: Operation timed out after 10001 milliseconds' ) );
		$this->assertSame( 'timeout', ( new WordPressSiteState() )->home_page()->error );

		delete_transient( WordPressSiteState::HOME_PAGE_TRANSIENT );
		remove_all_filters( 'pre_http_request' );
		$this->fake_http( new \WP_Error( 'http_request_failed', 'cURL error 7: Failed to connect' ) );
		$this->assertSame( 'http_error', ( new WordPressSiteState() )->home_page()->error );

		delete_transient( WordPressSiteState::HOME_PAGE_TRANSIENT );
		remove_all_filters( 'pre_http_request' );
		$this->fake_http( self::response( 503 ) );
		$this->assertSame( 'http_503', ( new WordPressSiteState() )->home_page()->error );
	}

	/**
	 * Failures are cached briefly, successes for an hour.
	 */
	public function test_cache_lifetimes(): void {
		$this->fake_http( self::response( 503 ) );
		( new WordPressSiteState() )->home_page();
		$failure_ttl = (int) get_option( '_transient_timeout_' . WordPressSiteState::HOME_PAGE_TRANSIENT ) - time();

		delete_transient( WordPressSiteState::HOME_PAGE_TRANSIENT );
		remove_all_filters( 'pre_http_request' );
		$this->fake_http( self::response( 200 ) );
		( new WordPressSiteState() )->home_page();
		$success_ttl = (int) get_option( '_transient_timeout_' . WordPressSiteState::HOME_PAGE_TRANSIENT ) - time();

		$this->assertGreaterThan( 0, $failure_ttl, 'failures expire' );
		$this->assertLessThanOrEqual( 5 * MINUTE_IN_SECONDS, $failure_ttl );
		$this->assertGreaterThan( 50 * MINUTE_IN_SECONDS, $success_ttl );
	}

	/**
	 * A redirect to another host is not this site's home page.
	 */
	public function test_redirect_off_site_is_rejected(): void {
		$final              = new \WpOrg\Requests\Response();
		$final->url         = 'https://parked-domains.example/';
		$final->status_code = 200;
		$final->headers     = new \WpOrg\Requests\Response\Headers( array( 'content-type' => array( 'text/html' ) ) );
		$final->body        = '<html><body><p>x</p></body></html>';

		$response                  = self::response( 200 );
		$response['http_response'] = new \WP_HTTP_Requests_Response( $final );
		$this->fake_http( $response );

		$this->assertSame( 'redirected_off_site', ( new WordPressSiteState() )->home_page()->error );
	}

	/**
	 * Redirects within the site (www, https) are fine.
	 */
	public function test_redirect_within_site_is_accepted(): void {
		$host               = (string) wp_parse_url( home_url(), PHP_URL_HOST );
		$final              = new \WpOrg\Requests\Response();
		$final->url         = 'https://www.' . $host . '/';
		$final->status_code = 200;
		$final->headers     = new \WpOrg\Requests\Response\Headers( array( 'content-type' => array( 'text/html' ) ) );

		$response                  = self::response( 200 );
		$response['http_response'] = new \WP_HTTP_Requests_Response( $final );
		$this->fake_http( $response );

		$this->assertTrue( ( new WordPressSiteState() )->home_page()->fetched );
	}
}

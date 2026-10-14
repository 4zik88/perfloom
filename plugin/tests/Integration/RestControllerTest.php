<?php
/**
 * Integration tests for GET /wp-json/perfloom/v1/stack.
 *
 * @package Perfloom
 */

namespace Perfloom\Tests\Integration;

use Perfloom\Detector\Snapshot;
use WP_REST_Request;
use WP_REST_Server;
use WP_UnitTestCase;

/**
 * Route registration, permissions and response shape.
 */
final class RestControllerTest extends WP_UnitTestCase {

	/**
	 * Fresh REST server per test so routes register on rest_api_init.
	 */
	public function set_up(): void {
		parent::set_up();
		global $wp_rest_server;
		$wp_rest_server = new WP_REST_Server();
		do_action( 'rest_api_init', $wp_rest_server );
	}

	/**
	 * Resets the REST server.
	 */
	public function tear_down(): void {
		global $wp_rest_server;
		$wp_rest_server = null;
		parent::tear_down();
	}

	/**
	 * Dispatches GET /perfloom/v1/stack.
	 */
	private function get_stack(): \WP_REST_Response {
		$request = new WP_REST_Request( 'GET', '/perfloom/v1/stack' );
		return apply_filters( 'rest_post_dispatch', rest_get_server()->dispatch( $request ), rest_get_server(), $request );
	}

	/**
	 * The route is registered.
	 */
	public function test_route_is_registered(): void {
		$this->assertArrayHasKey( '/perfloom/v1/stack', rest_get_server()->get_routes() );
	}

	/**
	 * Anonymous requests get 401.
	 */
	public function test_anonymous_is_rejected(): void {
		wp_set_current_user( 0 );

		$this->assertSame( 401, $this->get_stack()->get_status() );
	}

	/**
	 * Subscribers get 403.
	 */
	public function test_subscriber_is_rejected(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'subscriber' ) ) );

		$this->assertSame( 403, $this->get_stack()->get_status() );
	}

	/**
	 * Administrators get the snapshot, uncached.
	 */
	public function test_admin_gets_snapshot(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );
		update_option( 'active_plugins', array( 'perfloom/perfloom.php' ) );

		$response = $this->get_stack();
		$data     = $response->get_data();

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( 'no-store, private', $response->get_headers()['Cache-Control'] ?? null );
		$this->assertSame( Snapshot::SCHEMA_VERSION, $data['schema_version'] );
		$this->assertSame( array( 'schema_version', 'components', 'plugins', 'environment', 'home_page' ), array_keys( $data ) );
		$this->assertFalse( $data['home_page']['fetched'], 'real HTTP is blocked in tests' );
		$this->assertContains( 'theme', array_column( $data['components'], 'family' ) );
		$this->assertSame(
			array(
				array(
					'slug'    => 'perfloom',
					'version' => \Perfloom\VERSION,
				),
			),
			$data['plugins']
		);
	}
}

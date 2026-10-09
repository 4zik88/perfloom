<?php
/**
 * REST routes under perfloom/v1.
 *
 * @package Perfloom
 */

namespace Perfloom\Admin;

use Perfloom\Detector\StackDetector;
use WP_REST_Response;
use WP_REST_Server;

defined( 'ABSPATH' ) || exit;

/**
 * Registers the plugin's own REST namespace. Admin-only.
 */
final class RestController {

	public const NAMESPACE = 'perfloom/v1';

	/**
	 * Hooks route registration.
	 */
	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
	}

	/**
	 * Registers routes.
	 */
	public function register_routes(): void {
		register_rest_route(
			self::NAMESPACE,
			'/stack',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'callback'            => array( $this, 'get_stack' ),
				'permission_callback' => array( $this, 'can_manage' ),
			)
		);
	}

	/**
	 * Permission check shared by all routes.
	 */
	public function can_manage(): bool {
		return current_user_can( Page::CAPABILITY );
	}

	/**
	 * GET /perfloom/v1/stack: the current snapshot.
	 */
	public function get_stack(): WP_REST_Response {
		$response = new WP_REST_Response( StackDetector::for_current_site()->snapshot()->to_array() );
		$response->header( 'Cache-Control', 'no-store' );
		return $response;
	}
}

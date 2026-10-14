<?php
/**
 * REST routes under perfloom/v1.
 *
 * @package Perfloom
 */

namespace Perfloom\Admin;

use Perfloom\Api\Client;
use Perfloom\Audit\History;
use Perfloom\Audit\Runner;
use Perfloom\Detector\StackDetector;
use Perfloom\Settings;
use WP_Error;
use WP_HTTP_Response;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'ABSPATH' ) || exit;

/**
 * Registers the plugin's own REST namespace (ARCHITECTURE.md §2.4). Admin-only:
 * every route needs `manage_options` and, from the browser, the REST nonce.
 * The browser never talks to the Perfloom API; these routes do.
 */
final class RestController {

	public const NAMESPACE = 'perfloom/v1';

	/**
	 * An API audit id.
	 */
	private const AUDIT_ID = '(?P<id>[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})';

	/**
	 * Constructor.
	 *
	 * @param Runner|null $runner Audit runner; the real one unless a test passes its own.
	 */
	public function __construct( private readonly ?Runner $runner = null ) {}

	/**
	 * Hooks route registration.
	 */
	public function register(): void {
		add_action( 'rest_api_init', array( $this, 'register_routes' ) );
		add_filter( 'rest_post_dispatch', array( $this, 'no_cache' ), 10, 3 );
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
		register_rest_route(
			self::NAMESPACE,
			'/audits',
			array(
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => array( $this, 'list_audits' ),
					'permission_callback' => array( $this, 'can_manage' ),
				),
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( $this, 'create_audit' ),
					'permission_callback' => array( $this, 'can_manage' ),
					'args'                => array(
						'fresh'   => array(
							'type'    => 'boolean',
							'default' => false,
						),
						'consent' => array(
							'type'    => 'boolean',
							'default' => false,
						),
					),
				),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/audits/' . self::AUDIT_ID,
			array(
				'methods'             => WP_REST_Server::READABLE,
				'callback'            => array( $this, 'get_audit' ),
				'permission_callback' => array( $this, 'can_manage' ),
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/audits/' . self::AUDIT_ID . '/feedback',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'callback'            => array( $this, 'send_feedback' ),
				'permission_callback' => array( $this, 'can_manage' ),
				'args'                => array(
					'recommendation_id' => array(
						'type'     => 'string',
						'pattern'  => '^[a-z0-9][a-z0-9-]{0,99}$',
						'required' => true,
					),
					'vote'              => array(
						'type'     => 'string',
						'enum'     => array( 'up', 'down' ),
						'required' => true,
					),
				),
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
		return new WP_REST_Response( StackDetector::for_current_site()->snapshot()->to_array() );
	}

	/**
	 * GET /perfloom/v1/audits: the opt-in and registration state, and the kept audits.
	 */
	public function list_audits(): WP_REST_Response {
		return new WP_REST_Response( self::state() );
	}

	/**
	 * The opt-in and registration state and the kept audits; also handed to
	 * the admin page's script on load.
	 *
	 * @return array{consented: bool, registered: bool, local_mode: bool, local_reason: string|null, audits: list<array<string, mixed>>}
	 */
	public static function state(): array {
		$reason = Settings::get( 'local_reason' );
		return array(
			'consented'    => Runner::consented(),
			'registered'   => Client::registered(),
			'local_mode'   => true === Settings::get( 'local_mode' ),
			'local_reason' => is_string( $reason ) ? $reason : null,
			'audits'       => History::latest(),
		);
	}

	/**
	 * POST /perfloom/v1/audits: starts an audit. `consent: true` records the
	 * opt-in first (the button on the opt-in screen).
	 *
	 * @param WP_REST_Request $request Request.
	 * @phpstan-param WP_REST_Request<array<string, mixed>> $request
	 */
	public function create_audit( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		if ( true === $request->get_param( 'consent' ) ) {
			Runner::consent();
		}
		$result = $this->runner()->start( true === $request->get_param( 'fresh' ) );
		return $result instanceof WP_Error ? $result : new WP_REST_Response( $result, 202 );
	}

	/**
	 * GET /perfloom/v1/audits/:id: polls one audit.
	 *
	 * @param WP_REST_Request $request Request.
	 * @phpstan-param WP_REST_Request<array<string, mixed>> $request
	 */
	public function get_audit( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$result = $this->runner()->poll( (string) $request->get_param( 'id' ) );
		return $result instanceof WP_Error ? $result : new WP_REST_Response( $result );
	}

	/**
	 * POST /perfloom/v1/audits/:id/feedback: a vote on one recommendation.
	 *
	 * @param WP_REST_Request $request Request.
	 * @phpstan-param WP_REST_Request<array<string, mixed>> $request
	 */
	public function send_feedback( WP_REST_Request $request ): WP_REST_Response|WP_Error {
		$result = $this->runner()->vote(
			(string) $request->get_param( 'id' ),
			(string) $request->get_param( 'recommendation_id' ),
			(string) $request->get_param( 'vote' )
		);
		return $result instanceof WP_Error ? $result : new WP_REST_Response( $result );
	}

	/**
	 * The runner in use.
	 */
	private function runner(): Runner {
		return $this->runner ?? new Runner();
	}

	/**
	 * Keeps every response of this namespace, errors included, out of browser
	 * and page caches. LiteSpeed Cache stores REST GET responses for logged-in
	 * users ("private" cache) and ignores `Cache-Control`, so a poll kept getting
	 * the first "running" answer; it is told through its own action and the
	 * header the LiteSpeed server reads.
	 *
	 * @param mixed           $response Response being sent.
	 * @param WP_REST_Server  $server   REST server.
	 * @param WP_REST_Request $request  Request.
	 * @phpstan-param WP_REST_Request<array<string, mixed>> $request
	 * @return mixed
	 */
	public function no_cache( mixed $response, WP_REST_Server $server, WP_REST_Request $request ): mixed {
		if ( ! $response instanceof WP_HTTP_Response || ! str_starts_with( $request->get_route(), '/' . self::NAMESPACE . '/' ) ) {
			return $response;
		}
		$response->header( 'Cache-Control', 'no-store, private' );
		$response->header( 'X-LiteSpeed-Cache-Control', 'no-cache' );
		do_action( 'litespeed_control_set_nocache', 'perfloom admin REST route' ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- LiteSpeed Cache's hook.
		return $response;
	}
}

<?php
/**
 * Integration tests for the audit routes and the API client behind them.
 *
 * @package Perfloom
 */

namespace Perfloom\Tests\Integration;

use Perfloom\Api\Client;
use Perfloom\Audit\History;
use Perfloom\Audit\Runner;
use Perfloom\Settings;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;
use WP_UnitTestCase;

/**
 * Opt-in, registration, audits, polling, votes and error states, against a
 * fake Perfloom API answering through `pre_http_request`.
 */
final class AuditRoutesTest extends WP_UnitTestCase {

	private const AUDIT = '0f4a1c2e-1111-4a2b-9c3d-123456789abc';

	/**
	 * Requests the fake API received: method, path, headers, decoded body.
	 *
	 * @var list<array{method: string, path: string, headers: array<string, string>, body: mixed, token_live: bool}>
	 */
	private array $sent = array();

	/**
	 * Scripted answers by "METHOD /path": each a [status, body, headers] or a WP_Error, used in order.
	 *
	 * @var array<string, list<array{int, array<string, mixed>, array<string, string>}|WP_Error>>
	 */
	private array $answers = array();

	/**
	 * Fresh REST server, admin user, empty settings and history, fake API.
	 */
	public function set_up(): void {
		parent::set_up();
		global $wp_rest_server;
		$wp_rest_server = new WP_REST_Server();
		do_action( 'rest_api_init', $wp_rest_server );

		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );
		delete_option( Settings::OPTION );
		History::drop();
		$this->sent    = array();
		$this->answers = array();
		add_filter( 'pre_http_request', array( $this, 'fake_api' ), 10, 3 );
	}

	/**
	 * Resets the REST server and the fake.
	 */
	public function tear_down(): void {
		global $wp_rest_server;
		$wp_rest_server = null;
		remove_filter( 'pre_http_request', array( $this, 'fake_api' ) );
		parent::tear_down();
	}

	/**
	 * The fake API.
	 *
	 * @param false|array<string, mixed>|WP_Error $pre  Short-circuit value.
	 * @param array<string, mixed>                $args Request arguments.
	 * @param string                              $url  Request URL.
	 * @return array<string, mixed>|WP_Error
	 */
	public function fake_api( $pre, array $args, string $url ) {
		if ( ! str_starts_with( $url, Client::base_url() . '/' ) ) {
			return new WP_Error( 'http_request_failed', 'offline' ); // The detector's home-page fetch.
		}
		$path = (string) substr( $url, strlen( Client::base_url() ) );
		$key  = $args['method'] . ' ' . $path;

		$this->sent[] = array(
			'method'     => $args['method'],
			'path'       => $path,
			'headers'    => $args['headers'],
			'body'       => null === $args['body'] ? null : json_decode( $args['body'], true ),
			'token_live' => is_string( Settings::get( 'verify_token' ) ),
		);

		$queue                 = $this->answers[ $key ] ?? array();
		$answer                = array_shift( $queue );
		$this->answers[ $key ] = $queue;
		if ( null === $answer ) {
			$this->fail( "Unexpected API call: {$key}" );
		}
		if ( $answer instanceof WP_Error ) {
			return $answer;
		}
		[ $status, $body, $headers ] = $answer;
		return array(
			'headers'  => $headers,
			'body'     => wp_json_encode( $body ),
			'response' => array(
				'code'    => $status,
				'message' => '',
			),
			'cookies'  => array(),
			'filename' => null,
		);
	}

	/**
	 * Queues an answer.
	 *
	 * @param string                $key     "METHOD /path".
	 * @param int                   $status  HTTP status.
	 * @param array<string, mixed>  $body    JSON body.
	 * @param array<string, string> $headers Headers.
	 */
	private function answer( string $key, int $status, array $body, array $headers = array() ): void {
		$this->answers[ $key ][] = array( $status, $body, $headers );
	}

	/**
	 * Queues a successful registration.
	 *
	 * @param string $site_key Key to issue.
	 */
	private function registers( string $site_key = 'key-1' ): void {
		$this->answer(
			'POST /v1/sites',
			201,
			array(
				'ok'         => true,
				'site_id'    => 'site-1',
				'site_key'   => $site_key,
				'local_mode' => true,
				'reason'     => 'private_address',
			)
		);
	}

	/**
	 * Dispatches a request to our namespace.
	 *
	 * @param string               $method HTTP method.
	 * @param string               $route  Route under /perfloom/v1.
	 * @param array<string, mixed> $params Body parameters.
	 */
	private function call( string $method, string $route, array $params = array() ): WP_REST_Response {
		$request = new WP_REST_Request( $method, '/perfloom/v1' . $route );
		foreach ( $params as $name => $value ) {
			$request->set_param( $name, $value );
		}
		return rest_get_server()->dispatch( $request );
	}

	/**
	 * Starts an audit as on the opt-in screen.
	 *
	 * @param array<string, mixed> $params Extra parameters.
	 */
	private function start( array $params = array() ): WP_REST_Response {
		$this->answer(
			'POST /v1/audits',
			202,
			array(
				'ok'          => true,
				'audit_id'    => self::AUDIT,
				'status'      => 'queued',
				'eta_seconds' => 5,
			)
		);
		return $this->call( 'POST', '/audits', $params + array( 'consent' => true ) );
	}

	/**
	 * Nothing leaves the site before the opt-in.
	 */
	public function test_requires_consent_before_anything_is_sent(): void {
		$response = $this->call( 'POST', '/audits' );

		$this->assertSame( 409, $response->get_status() );
		$this->assertSame( 'perfloom_consent_required', $response->get_data()['code'] );
		$this->assertSame( array(), $this->sent );
	}

	/**
	 * The first audit registers with a live token, clears it, then sends the payload with the key.
	 */
	public function test_first_audit_registers_then_sends_the_payload(): void {
		$this->registers();
		$response = $this->start();

		$this->assertSame( 202, $response->get_status() );
		$this->assertSame(
			array(
				'audit_id'     => self::AUDIT,
				'status'       => 'queued',
				'eta_seconds'  => 5,
				'fresh'        => false,
				'local_mode'   => true,
				'local_reason' => 'private_address',
			),
			$response->get_data()
		);

		[ $register, $audit ] = $this->sent;
		$this->assertSame( 'POST /v1/sites', $register['method'] . ' ' . $register['path'] );
		$this->assertSame( home_url( '/' ), $register['body']['site_url'] );
		$this->assertTrue( $register['token_live'], 'the token exists while the API checks it' );
		$this->assertArrayNotHasKey( 'Authorization', $register['headers'] );
		$this->assertNull( Settings::get( 'verify_token' ), 'and is cleared afterwards' );

		$this->assertSame( 'POST /v1/audits', $audit['method'] . ' ' . $audit['path'] );
		$this->assertSame( 'Bearer key-1', $audit['headers']['Authorization'] );
		$this->assertSame( array( 'snapshot' ), array_keys( $audit['body'] ) );
		$this->assertSame( 3, $audit['body']['snapshot']['schema_version'] );
		$this->assertStringNotContainsString( '"name"', (string) wp_json_encode( $audit['body'] ) );

		$this->assertTrue( Runner::consented() );
		$this->assertSame( 'key-1', Settings::get( 'site_key' ) );
		$this->assertSame( 'queued', History::find( self::AUDIT )['status'] ?? null );
	}

	/**
	 * "Re-check after a fix" asks the API for fresh PageSpeed data.
	 */
	public function test_recheck_sends_fresh(): void {
		$this->registers();
		$this->start( array( 'fresh' => true ) );

		$this->assertTrue( $this->sent[1]['body']['fresh'] );
		$this->assertTrue( History::find( self::AUDIT )['fresh'] ?? false );
	}

	/**
	 * Polling stores progress and the result; a finished audit is served from the history.
	 */
	public function test_poll_stores_the_result_and_stops_asking_once_finished(): void {
		$this->registers();
		$this->start();
		$result = array(
			'source'          => 'llm',
			'summary'         => 'Start with the cache.',
			'recommendations' => array( array( 'id' => 'no-page-cache' ) ),
		);
		$this->answer(
			'GET /v1/audits/' . self::AUDIT,
			200,
			array(
				'status' => 'running',
				'result' => null,
			)
		);
		$this->answer(
			'GET /v1/audits/' . self::AUDIT,
			200,
			array(
				'status' => 'done',
				'result' => $result,
				'error'  => null,
			)
		);

		$this->assertSame( 'running', $this->call( 'GET', '/audits/' . self::AUDIT )->get_data()['status'] );
		$done = $this->call( 'GET', '/audits/' . self::AUDIT )->get_data();
		$this->assertSame( 'done', $done['status'] );
		$this->assertSame( $result, $done['result'] );
		$this->assertNotNull( $done['finished_at'] );

		$calls = count( $this->sent );
		$this->assertSame( 'done', $this->call( 'GET', '/audits/' . self::AUDIT )->get_data()['status'] );
		$this->assertCount( $calls, $this->sent, 'no API call for a finished audit' );
	}

	/**
	 * A revoked key: the client registers again once and repeats the call.
	 */
	public function test_registers_again_when_the_key_is_rejected(): void {
		Runner::consent();
		Settings::set( array( 'site_key' => 'revoked' ) );
		$this->answer( 'POST /v1/audits', 401, array( 'error' => 'unauthorized' ) );
		$this->registers( 'key-2' );

		$response = $this->start();

		$this->assertSame( 202, $response->get_status() );
		$this->assertSame(
			array( 'POST /v1/audits', 'POST /v1/sites', 'POST /v1/audits' ),
			array_map( static fn( array $sent ): string => $sent['method'] . ' ' . $sent['path'], $this->sent )
		);
		$this->assertSame( 'Bearer key-2', $this->sent[2]['headers']['Authorization'] );
	}

	/**
	 * The daily limit comes back with when the next audit is possible.
	 */
	public function test_daily_limit(): void {
		Runner::consent();
		Settings::set( array( 'site_key' => 'key-1' ) );
		$this->answer(
			'POST /v1/audits',
			429,
			array(
				'error'       => 'daily_limit',
				'retry_after' => 3600,
				'limit'       => 3,
			),
			array( 'retry-after' => '3600' )
		);

		$response = $this->call( 'POST', '/audits' );

		$this->assertSame( 429, $response->get_status() );
		$this->assertSame( 'perfloom_daily_limit', $response->get_data()['code'] );
		$this->assertSame( 3600, $response->get_data()['data']['retry_after'] );
		$this->assertSame( 3, $response->get_data()['data']['limit'] );
	}

	/**
	 * Connection failures WordPress reports, and the advice each one gets.
	 *
	 * @return array<string, array{0: WP_Error, 1: string}>
	 */
	public static function connection_failures(): array {
		return array(
			'blocked by wp-config' => array( new WP_Error( 'http_request_not_executed', 'User has blocked requests through HTTP.' ), 'WP_ACCESSIBLE_HOSTS' ),
			'DNS lookup failed'    => array( new WP_Error( 'http_request_failed', 'cURL error 6: Could not resolve host: api.perfloom.com' ), 'DNS' ),
			'firewall / time-out'  => array( new WP_Error( 'http_request_failed', 'cURL error 28: Operation timed out after 20001 milliseconds' ), 'port 443' ),
			'old SSL certificates' => array( new WP_Error( 'http_request_failed', 'cURL error 60: SSL certificate problem: unable to get local issuer certificate' ), 'SSL certificates' ),
			'anything else'        => array( new WP_Error( 'http_request_failed', 'Something unexpected' ), 'outgoing HTTPS connections' ),
		);
	}

	/**
	 * When the site cannot connect, the admin is told the likely cause and what
	 * to ask for, and sees WordPress's own error as the detail.
	 *
	 * @dataProvider connection_failures
	 *
	 * @param WP_Error $failure What WordPress reported.
	 * @param string   $advice  Words the advice must contain.
	 */
	public function test_connection_failure_explains_the_cause( WP_Error $failure, string $advice ): void {
		$this->answers['POST /v1/sites'][] = $failure;

		$response = $this->call( 'POST', '/audits', array( 'consent' => true ) );

		$this->assertSame( 503, $response->get_status() );
		$this->assertStringStartsWith( 'This site could not connect to the Perfloom service.', $response->get_data()['message'] );
		$this->assertStringContainsString( $advice, $response->get_data()['message'] );
		if ( 'SSL certificates' !== $advice ) {
			$this->assertStringContainsString( (string) wp_parse_url( Client::base_url(), PHP_URL_HOST ), $response->get_data()['message'], 'names the host the plugin really calls' );
		}
		$this->assertSame( $failure->get_error_message(), $response->get_data()['data']['detail'] );
	}

	/**
	 * A server error on our side is not blamed on the site's connection.
	 */
	public function test_server_error_is_not_blamed_on_the_site(): void {
		$this->answer( 'POST /v1/sites', 502, array() );

		$response = $this->call( 'POST', '/audits', array( 'consent' => true ) );

		$this->assertSame( 503, $response->get_status() );
		$this->assertStringContainsString( 'The Perfloom service had a problem', $response->get_data()['message'] );
		$this->assertSame( 'The service answered with HTTP 502.', $response->get_data()['data']['detail'] );
	}

	/**
	 * With the API down, the error is readable and the last result is still listed.
	 */
	public function test_api_down_keeps_the_last_result(): void {
		$this->registers();
		$this->start();
		$this->answer(
			'GET /v1/audits/' . self::AUDIT,
			200,
			array(
				'status' => 'done',
				'result' => array( 'recommendations' => array() ),
			)
		);
		$this->call( 'GET', '/audits/' . self::AUDIT );

		$this->answers['POST /v1/audits'][] = new WP_Error( 'http_request_failed', 'cURL error 7: Failed to connect' );
		$down                               = $this->call( 'POST', '/audits' );

		$this->assertSame( 503, $down->get_status() );
		$this->assertSame( 'perfloom_api_unreachable', $down->get_data()['code'] );
		$this->assertStringNotContainsString( 'cURL', $down->get_data()['message'] );
		$this->assertSame( 'cURL error 7: Failed to connect', $down->get_data()['data']['detail'], 'the admin sees why' );

		$list = $this->call( 'GET', '/audits' )->get_data();
		$this->assertTrue( $list['consented'] );
		$this->assertTrue( $list['registered'] );
		$this->assertSame( 'done', $list['audits'][0]['status'] );
	}

	/**
	 * A site the API cannot confirm gets an explanation and no key; the token is still cleared.
	 */
	public function test_failed_verification(): void {
		$this->answer(
			'POST /v1/sites',
			422,
			array(
				'error'  => 'verification_failed',
				'reason' => 'redirected',
			)
		);

		$response = $this->call( 'POST', '/audits', array( 'consent' => true ) );

		$this->assertSame( 'perfloom_verification_failed', $response->get_data()['code'] );
		$this->assertSame( 'redirected', $response->get_data()['data']['reason'] );
		$this->assertNull( Settings::get( 'site_key' ) );
		$this->assertNull( Settings::get( 'verify_token' ) );
	}

	/**
	 * Votes are forwarded and remembered; a vote on an audit not in the history never reaches the API.
	 */
	public function test_feedback(): void {
		$this->registers();
		$this->start();
		$this->answer( 'POST /v1/audits/' . self::AUDIT . '/feedback', 200, array( 'ok' => true ) );

		$voted = $this->call(
			'POST',
			'/audits/' . self::AUDIT . '/feedback',
			array(
				'recommendation_id' => 'no-page-cache',
				'vote'              => 'up',
			)
		);
		$this->assertSame( 200, $voted->get_status() );
		$this->assertSame(
			array(
				'recommendation_id' => 'no-page-cache',
				'vote'              => 'up',
			),
			end( $this->sent )['body']
		);
		$this->assertSame( array( 'no-page-cache' => 'up' ), History::find( self::AUDIT )['votes'] ?? null );

		$calls   = count( $this->sent );
		$unknown = $this->call(
			'POST',
			'/audits/0f4a1c2e-2222-4a2b-9c3d-123456789abc/feedback',
			array(
				'recommendation_id' => 'no-page-cache',
				'vote'              => 'up',
			)
		);
		$this->assertSame( 404, $unknown->get_status() );
		$bad = $this->call(
			'POST',
			'/audits/' . self::AUDIT . '/feedback',
			array(
				'recommendation_id' => 'no-page-cache',
				'vote'              => 'meh',
			)
		);
		$this->assertSame( 400, $bad->get_status() );
		$this->assertCount( $calls, $this->sent );
	}

	/**
	 * Only the newest ten audits are kept.
	 */
	public function test_history_keeps_ten(): void {
		for ( $i = 0; $i < 12; $i++ ) {
			History::add( sprintf( '0f4a1c2e-0000-4a2b-9c3d-%012d', $i ), false );
		}
		$kept = History::latest();

		$this->assertCount( 10, $kept );
		$this->assertSame( sprintf( '0f4a1c2e-0000-4a2b-9c3d-%012d', 11 ), $kept[0]['audit_id'] );
		$this->assertNull( History::find( sprintf( '0f4a1c2e-0000-4a2b-9c3d-%012d', 1 ) ) );
	}

	/**
	 * Only administrators may run audits.
	 */
	public function test_subscriber_is_rejected(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'subscriber' ) ) );

		$this->assertSame( 403, $this->call( 'POST', '/audits', array( 'consent' => true ) )->get_status() );
		$this->assertSame( 403, $this->call( 'GET', '/audits' )->get_status() );
		$this->assertSame( array(), $this->sent );
	}

	/**
	 * Every answer of the namespace, errors included, stays out of page caches:
	 * LiteSpeed Cache otherwise replays the first poll to a logged-in admin.
	 */
	public function test_responses_are_never_cached(): void {
		$this->registers();
		$this->start();
		$this->answer(
			'GET /v1/audits/' . self::AUDIT,
			200,
			array(
				'status' => 'running',
				'result' => null,
			)
		);
		$told = array();
		add_action(
			'litespeed_control_set_nocache',
			static function ( string $reason ) use ( &$told ): void {
				$told[] = $reason;
			}
		);

		foreach ( array( '/audits/' . self::AUDIT, '/audits/0f4a1c2e-2222-4a2b-9c3d-123456789abc' ) as $route ) {
			$response = $this->sent_to_browser( 'GET', $route );
			$this->assertSame( 'no-store, private', $response->get_headers()['Cache-Control'] );
			$this->assertSame( 'no-cache', $response->get_headers()['X-LiteSpeed-Cache-Control'] );
		}
		$this->assertSame( 404, $response->get_status(), 'the second poll is an error and still not cached' );
		$this->assertCount( 2, $told );

		$core = rest_get_server()->dispatch( new WP_REST_Request( 'GET', '/' ) );
		$core = apply_filters( 'rest_post_dispatch', $core, rest_get_server(), new WP_REST_Request( 'GET', '/' ) );
		$this->assertArrayNotHasKey( 'X-LiteSpeed-Cache-Control', $core->get_headers(), 'other namespaces are left alone' );
		$this->assertCount( 2, $told );
	}

	/**
	 * Dispatches a request and applies the filters WordPress runs before sending it.
	 *
	 * @param string $method HTTP method.
	 * @param string $route  Route under /perfloom/v1.
	 */
	private function sent_to_browser( string $method, string $route ): WP_REST_Response {
		$request  = new WP_REST_Request( $method, '/perfloom/v1' . $route );
		$response = rest_get_server()->dispatch( $request );
		return apply_filters( 'rest_post_dispatch', $response, rest_get_server(), $request );
	}
}

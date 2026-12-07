<?php
/**
 * Runs audits: opt-in check, snapshot, API, history.
 *
 * @package Perfloom
 */

namespace Perfloom\Audit;

use Perfloom\Api\Client;
use Perfloom\Api\Payload;
use Perfloom\Api\Response;
use Perfloom\Detector\StackDetector;
use Perfloom\Detector\WordPressSiteState;
use Perfloom\Settings;
use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * What the REST routes call. Nothing leaves the site before the admin has
 * agreed on the opt-in screen (ADR-013); every API failure comes back as a
 * WP_Error with a code the page recognises, a message it can show as is,
 * and an HTTP status.
 */
final class Runner {

	/**
	 * Constructor.
	 *
	 * @param Client $client API client.
	 */
	public function __construct( private readonly Client $client = new Client() ) {}

	/**
	 * Whether the admin agreed to send the data on the opt-in screen.
	 */
	public static function consented(): bool {
		return is_int( Settings::get( 'consented_at' ) );
	}

	/**
	 * Records the opt-in.
	 */
	public static function consent(): void {
		Settings::set( array( 'consented_at' => time() ) );
	}

	/**
	 * Starts an audit.
	 *
	 * @param bool $fresh Re-check after a fix: PageSpeed measures again.
	 * @return array{audit_id: string, status: string, eta_seconds: int, fresh: bool, local_mode: bool, local_reason: string|null}|WP_Error
	 */
	public function start( bool $fresh ): array|WP_Error {
		if ( ! self::consented() ) {
			return new WP_Error( 'perfloom_consent_required', __( 'Agree to send the listed data before the first audit.', 'perfloom' ), array( 'status' => 409 ) );
		}

		$state    = new WordPressSiteState();
		$payload  = Payload::snapshot( ( new StackDetector( $state ) )->snapshot(), $state->directory_slugs() );
		$response = $this->client->create_audit( $payload, $fresh );
		$audit_id = $response->body['audit_id'] ?? null;
		if ( 202 !== $response->status || ! is_string( $audit_id ) ) {
			return self::failure( $response );
		}

		History::add( $audit_id, $fresh );
		$reason = Settings::get( 'local_reason' );
		return array(
			'audit_id'     => $audit_id,
			'status'       => 'queued',
			'eta_seconds'  => is_int( $response->body['eta_seconds'] ?? null ) ? $response->body['eta_seconds'] : 45,
			'fresh'        => $fresh,
			'local_mode'   => true === Settings::get( 'local_mode' ),
			'local_reason' => is_string( $reason ) ? $reason : null,
		);
	}

	/**
	 * Polls one of this site's audits and stores what comes back. A finished
	 * audit is answered from the history without calling the API.
	 *
	 * @param string $audit_id API audit id.
	 * @return array<string, mixed>|WP_Error History entry.
	 */
	public function poll( string $audit_id ): array|WP_Error {
		$entry = History::find( $audit_id );
		if ( null === $entry ) {
			return self::not_found();
		}
		if ( in_array( $entry['status'], History::FINAL_STATUSES, true ) ) {
			return $entry;
		}

		$response = $this->client->get_audit( $audit_id );
		$status   = $response->body['status'] ?? null;
		if ( ! $response->ok() || ! is_string( $status ) ) {
			return self::failure( $response );
		}
		$result = $response->body['result'] ?? null;
		$error  = $response->body['error'] ?? null;
		History::update( $audit_id, $status, is_array( $result ) ? $result : null, is_string( $error ) ? $error : null );
		return History::find( $audit_id ) ?? self::not_found();
	}

	/**
	 * Sends a vote on one recommendation and remembers it.
	 *
	 * @param string $audit_id          API audit id.
	 * @param string $recommendation_id Knowledge-base rule id.
	 * @param string $vote              "up" or "down".
	 * @return array{ok: true}|WP_Error
	 */
	public function vote( string $audit_id, string $recommendation_id, string $vote ): array|WP_Error {
		if ( null === History::find( $audit_id ) ) {
			return self::not_found();
		}
		$response = $this->client->send_feedback( $audit_id, $recommendation_id, $vote );
		if ( ! $response->ok() ) {
			return self::failure( $response );
		}
		History::vote( $audit_id, $recommendation_id, $vote );
		return array( 'ok' => true );
	}

	/**
	 * An audit this site does not have.
	 */
	private static function not_found(): WP_Error {
		return new WP_Error( 'perfloom_not_found', __( 'This audit is no longer in the history.', 'perfloom' ), array( 'status' => 404 ) );
	}

	/**
	 * What the admin can do about a connection that never got an answer, from
	 * WordPress's error code or the cURL error number in its message (the
	 * number is not translated, the text around it may be).
	 *
	 * @param Response $response API answer without a status.
	 */
	private static function connection_hint( Response $response ): string {
		$host = (string) wp_parse_url( Client::base_url(), PHP_URL_HOST );
		if ( 'http_request_not_executed' === $response->transport_code ) {
			/* translators: %s: the Perfloom service host name. */
			return sprintf( __( 'WordPress on this site is set to block outgoing requests (WP_HTTP_BLOCK_EXTERNAL in wp-config.php). Add %s to WP_ACCESSIBLE_HOSTS to allow it.', 'perfloom' ), $host );
		}
		$curl = preg_match( '/cURL error (\d+)/', $response->transport ?? '', $match ) ? (int) $match[1] : 0;
		switch ( $curl ) {
			case 6:
				/* translators: %s: the Perfloom service host name. */
				return sprintf( __( 'The server could not look up the address %s (DNS). Ask your hosting provider to check the server\'s DNS settings.', 'perfloom' ), $host );
			case 7:
			case 28:
				/* translators: %s: the Perfloom service host name. */
				return sprintf( __( 'The connection was blocked or timed out. Hosting firewalls often block outgoing connections: ask your hosting provider to allow HTTPS (port 443) to %s.', 'perfloom' ), $host );
			case 35:
			case 51:
			case 58:
			case 60:
			case 77:
				return __( 'The secure (HTTPS) connection failed, usually because the server\'s SSL certificates or software are out of date. Ask your hosting provider to update them.', 'perfloom' );
			default:
				/* translators: %s: the Perfloom service host name. */
				return sprintf( __( 'Ask your hosting provider whether this server may make outgoing HTTPS connections to %s.', 'perfloom' ), $host );
		}
	}

	/**
	 * Turns a failed API call into an error the page can show.
	 *
	 * @param Response $response API answer.
	 */
	private static function failure( Response $response ): WP_Error {
		if ( $response->unreachable() ) {
			return new WP_Error(
				'perfloom_api_unreachable',
				__( 'This site could not connect to the Perfloom service.', 'perfloom' ) . ' ' . self::connection_hint( $response ),
				array(
					'status' => 503,
					'detail' => $response->transport ?? '',
				)
			);
		}
		if ( $response->status >= 500 ) {
			return new WP_Error(
				'perfloom_api_unreachable',
				__( 'The Perfloom service had a problem with this request. Try again in a few minutes.', 'perfloom' ),
				array(
					'status' => 503,
					/* translators: %d: HTTP status code. */
					'detail' => sprintf( __( 'The service answered with HTTP %d.', 'perfloom' ), $response->status ),
				)
			);
		}

		switch ( $response->error() ) {
			case 'daily_limit':
				$limit = is_int( $response->body['limit'] ?? null ) ? $response->body['limit'] : 3;
				return new WP_Error(
					'perfloom_daily_limit',
					sprintf(
						/* translators: %d: audits allowed per day. */
						_n( 'This site has used its %d audit for the last 24 hours.', 'This site has used its %d audits for the last 24 hours.', $limit, 'perfloom' ),
						$limit
					),
					array(
						'status'      => 429,
						'limit'       => $limit,
						'retry_after' => $response->retry_after ?? ( is_int( $response->body['retry_after'] ?? null ) ? $response->body['retry_after'] : null ),
					)
				);
			case 'rate_limited':
				return new WP_Error(
					'perfloom_rate_limited',
					__( 'Too many requests at once. Wait a minute and try again.', 'perfloom' ),
					array(
						'status'      => 429,
						'retry_after' => $response->retry_after,
					)
				);
			case 'verification_failed':
				return new WP_Error(
					'perfloom_verification_failed',
					__( 'Perfloom could not confirm that this site runs the plugin: its address answered with a different site or redirected elsewhere. Check Settings › General › Site Address.', 'perfloom' ),
					array(
						'status' => 502,
						'reason' => is_string( $response->body['reason'] ?? null ) ? $response->body['reason'] : null,
					)
				);
			case 'not_found':
				return self::not_found();
			default:
				return new WP_Error(
					'perfloom_api_error',
					__( 'The Perfloom service refused the request. Update the plugin, or try again later.', 'perfloom' ),
					array(
						'status'     => 502,
						'api_status' => $response->status,
						'api_error'  => $response->error(),
					)
				);
		}
	}
}

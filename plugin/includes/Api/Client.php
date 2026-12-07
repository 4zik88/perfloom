<?php
/**
 * The only way the plugin talks to the Perfloom API.
 *
 * @package Perfloom
 */

namespace Perfloom\Api;

use Perfloom\Settings;

defined( 'ABSPATH' ) || exit;

/**
 * `wp_remote_*` wrapper with explicit time-outs, the site key and the
 * registration flow (ARCHITECTURE.md §2.1). Registration happens on the
 * first call that needs a key, and again when the API answers 401 (the key
 * was revoked or the database lost it); the retried call runs once.
 */
final class Client {

	public const DEFAULT_URL = 'https://api.perfloom.com';

	/**
	 * Seconds for ordinary calls.
	 */
	private const TIMEOUT = 15;

	/**
	 * Seconds for registration: the API fetches this site back before it answers.
	 */
	private const REGISTER_TIMEOUT = 30;

	/**
	 * API base URL: the `PERFLOOM_API_URL` constant in development, else production.
	 */
	public static function base_url(): string {
		$url = defined( 'PERFLOOM_API_URL' ) ? constant( 'PERFLOOM_API_URL' ) : null;
		return is_string( $url ) && '' !== $url ? untrailingslashit( $url ) : self::DEFAULT_URL;
	}

	/**
	 * Registers the site and stores its key. The verification token lives only
	 * for this call: issued before it, cleared after it whatever happens.
	 */
	public function register(): Response {
		$token = Verification::issue_token();
		try {
			$response = $this->request(
				'POST',
				'/v1/sites',
				array(
					'site_url'     => home_url( '/' ),
					'verify_token' => $token,
				),
				null,
				self::REGISTER_TIMEOUT
			);
		} finally {
			Verification::clear_token();
		}

		if ( 201 === $response->status && is_string( $response->body['site_key'] ?? null ) ) {
			$reason = $response->body['reason'] ?? null;
			Settings::set(
				array(
					'site_key'     => $response->body['site_key'],
					'site_id'      => is_string( $response->body['site_id'] ?? null ) ? $response->body['site_id'] : null,
					'local_mode'   => true === ( $response->body['local_mode'] ?? false ),
					'local_reason' => is_string( $reason ) ? $reason : null,
				)
			);
		}
		return $response;
	}

	/**
	 * Whether the site holds a key. Reads the option each time: registration changes it.
	 *
	 * @phpstan-impure
	 */
	public static function registered(): bool {
		return is_string( Settings::get( 'site_key' ) );
	}

	/**
	 * POST /v1/audits.
	 *
	 * @param array<string, mixed> $snapshot Payload::snapshot() output.
	 * @param bool                 $fresh    Re-check after a fix: measure PageSpeed again.
	 */
	public function create_audit( array $snapshot, bool $fresh ): Response {
		$body = array( 'snapshot' => $snapshot );
		if ( $fresh ) {
			$body['fresh'] = true;
		}
		return $this->authed( 'POST', '/v1/audits', $body );
	}

	/**
	 * GET /v1/audits/:id.
	 *
	 * @param string $audit_id Audit UUID.
	 */
	public function get_audit( string $audit_id ): Response {
		return $this->authed( 'GET', '/v1/audits/' . rawurlencode( $audit_id ), null );
	}

	/**
	 * POST /v1/audits/:id/feedback.
	 *
	 * @param string $audit_id          Audit UUID.
	 * @param string $recommendation_id Knowledge-base rule id.
	 * @param string $vote              "up" or "down".
	 */
	public function send_feedback( string $audit_id, string $recommendation_id, string $vote ): Response {
		return $this->authed(
			'POST',
			'/v1/audits/' . rawurlencode( $audit_id ) . '/feedback',
			array(
				'recommendation_id' => $recommendation_id,
				'vote'              => $vote,
			)
		);
	}

	/**
	 * A call with the site key: registers first when there is none, and once
	 * more when the API no longer knows the key.
	 *
	 * @param string                    $method HTTP method.
	 * @param string                    $path   API path.
	 * @param array<string, mixed>|null $body   JSON body.
	 */
	private function authed( string $method, string $path, ?array $body ): Response {
		if ( ! self::registered() ) {
			$registration = $this->register();
			if ( ! self::registered() ) {
				return $registration;
			}
		}

		$response = $this->request( $method, $path, $body, (string) Settings::get( 'site_key' ), self::TIMEOUT );
		if ( 401 !== $response->status ) {
			return $response;
		}

		Settings::set( array( 'site_key' => null ) );
		$registration = $this->register();
		return self::registered()
			? $this->request( $method, $path, $body, (string) Settings::get( 'site_key' ), self::TIMEOUT )
			: $registration;
	}

	/**
	 * One HTTP call.
	 *
	 * @param string                    $method  HTTP method.
	 * @param string                    $path    API path.
	 * @param array<string, mixed>|null $body    JSON body.
	 * @param string|null               $key     Site key for the Authorization header.
	 * @param int                       $timeout Seconds.
	 */
	private function request( string $method, string $path, ?array $body, ?string $key, int $timeout ): Response {
		$headers = array(
			'Accept'     => 'application/json',
			'User-Agent' => 'Perfloom/' . \Perfloom\VERSION,
		);
		if ( null !== $body ) {
			$headers['Content-Type'] = 'application/json';
		}
		if ( null !== $key ) {
			$headers['Authorization'] = 'Bearer ' . $key;
		}

		$result = wp_remote_request(
			self::base_url() . $path,
			array(
				'method'      => $method,
				'headers'     => $headers,
				'body'        => null === $body ? null : wp_json_encode( $body ),
				'timeout'     => $timeout,
				'redirection' => 0,
			)
		);
		if ( is_wp_error( $result ) ) {
			return new Response( 0, array(), null, $result->get_error_message(), (string) $result->get_error_code() );
		}

		$decoded     = json_decode( wp_remote_retrieve_body( $result ), true );
		$retry_after = wp_remote_retrieve_header( $result, 'retry-after' );
		return new Response(
			(int) wp_remote_retrieve_response_code( $result ),
			is_array( $decoded ) ? $decoded : array(),
			is_numeric( $retry_after ) ? (int) $retry_after : null
		);
	}
}

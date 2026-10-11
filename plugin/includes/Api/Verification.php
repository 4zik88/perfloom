<?php
/**
 * Proves to the Perfloom API that the plugin runs on this site.
 *
 * @package Perfloom
 */

namespace Perfloom\Api;

defined( 'ABSPATH' ) || exit;

/**
 * Answers the API's registration challenge (docs/ARCHITECTURE.md §2.1).
 *
 * Before registering, the plugin stores a random token and sends it to the
 * API. The API then requests `/?perfloom_verify=<challenge>` and expects
 * HMAC-SHA256(challenge) keyed with that token. The token itself is never
 * served, so someone who can read the site cannot register it in the owner's
 * place. The token expires after 15 minutes; without a live token the request
 * is left to WordPress as a normal page view.
 */
final class Verification {

	public const QUERY_VAR = 'perfloom_verify';

	public const OPTION = 'perfloom_settings';

	public const TTL = 15 * MINUTE_IN_SECONDS;

	/**
	 * Hooks the responder. It runs on parse_request, before the main query and
	 * canonical redirects, and works even when the REST API is disabled.
	 */
	public function register(): void {
		add_action( 'parse_request', array( $this, 'maybe_respond' ), 0 );
	}

	/**
	 * Creates and stores a fresh token for one registration attempt.
	 *
	 * @param int|null $now Current Unix time, for tests.
	 * @return string 43 URL-safe characters.
	 */
	public static function issue_token( ?int $now = null ): string {
		$token                      = rtrim( strtr( base64_encode( random_bytes( 32 ) ), '+/', '-_' ), '=' ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- encodes random bytes, not code.
		$settings                   = self::settings();
		$settings['verify_token']   = $token;
		$settings['verify_expires'] = ( $now ?? time() ) + self::TTL;
		update_option( self::OPTION, $settings );
		return $token;
	}

	/**
	 * Removes the token, once registration has finished, so it cannot answer again.
	 */
	public static function clear_token(): void {
		$settings = self::settings();
		unset( $settings['verify_token'], $settings['verify_expires'] );
		update_option( self::OPTION, $settings );
	}

	/**
	 * The answer to a challenge, or null when there is nothing to answer: no
	 * live token, or a challenge that is not 16 to 128 URL-safe characters.
	 *
	 * @param string   $challenge Value of the perfloom_verify query parameter.
	 * @param int|null $now       Current Unix time, for tests.
	 */
	public static function answer( string $challenge, ?int $now = null ): ?string {
		if ( 1 !== preg_match( '/^[A-Za-z0-9_-]{16,128}$/', $challenge ) ) {
			return null;
		}
		$settings = self::settings();
		$token    = $settings['verify_token'] ?? null;
		$expires  = $settings['verify_expires'] ?? 0;
		if ( ! is_string( $token ) || '' === $token || ! is_int( $expires ) || $expires <= ( $now ?? time() ) ) {
			return null;
		}
		return hash_hmac( 'sha256', $challenge, $token );
	}

	/**
	 * The answer for the current request, or null when it is not a challenge
	 * this site can answer.
	 */
	public static function answer_for_request(): ?string {
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- public, unauthenticated by design: the HMAC is the proof.
		$raw = isset( $_GET[ self::QUERY_VAR ] ) ? sanitize_text_field( wp_unslash( $_GET[ self::QUERY_VAR ] ) ) : '';
		return '' === $raw ? null : self::answer( $raw );
	}

	/**
	 * Sends the answer as plain text and stops, when the request is a challenge
	 * this site can answer.
	 */
	public function maybe_respond(): void {
		$answer = self::answer_for_request();
		if ( null === $answer ) {
			return;
		}
		nocache_headers();
		header( 'Content-Type: text/plain; charset=utf-8' );
		header( 'X-Robots-Tag: noindex' );
		echo $answer; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- a hex digest.
		exit;
	}

	/**
	 * The plugin's settings array.
	 *
	 * @return array<string, mixed>
	 */
	private static function settings(): array {
		$settings = get_option( self::OPTION, array() );
		return is_array( $settings ) ? $settings : array();
	}
}

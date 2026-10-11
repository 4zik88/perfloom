<?php
/**
 * Tests for the registration challenge responder.
 *
 * @package Perfloom
 */

namespace Perfloom\Tests\Integration;

use Perfloom\Api\Verification;
use WP_UnitTestCase;

/**
 * Token issue, expiry and the HMAC answer the API expects.
 */
final class VerificationTest extends WP_UnitTestCase {

	private const CHALLENGE = 'challenge_ABCDEFGHIJKLMNOPQRSTUV';

	/**
	 * Every test starts without settings.
	 */
	public function set_up(): void {
		parent::set_up();
		delete_option( Verification::OPTION );
	}

	/**
	 * Without a token there is nothing to answer.
	 */
	public function test_no_answer_without_a_token(): void {
		$this->assertNull( Verification::answer( self::CHALLENGE ) );
	}

	/**
	 * The answer is the HMAC the API computes (vector from Node's crypto, see api/src/sites/verify.ts).
	 */
	public function test_answer_matches_the_api(): void {
		update_option(
			Verification::OPTION,
			array(
				'verify_token'   => 'tok_0123456789abcdefghijklmnopqrstuv',
				'verify_expires' => time() + 60,
			)
		);

		$this->assertSame(
			'5fe99697149f330f5a78966c0d249a5f73da04fe93c609df9eb9d9dd754f2bd2',
			Verification::answer( self::CHALLENGE )
		);
	}

	/**
	 * A token is URL-safe, stored with its expiry, and leaves other settings alone.
	 */
	public function test_issue_token_stores_token_and_expiry(): void {
		update_option( Verification::OPTION, array( 'other' => 'kept' ) );

		$token    = Verification::issue_token( 1_000_000 );
		$settings = get_option( Verification::OPTION );

		$this->assertMatchesRegularExpression( '/^[A-Za-z0-9_-]{43}$/', $token );
		$this->assertSame( $token, $settings['verify_token'] );
		$this->assertSame( 1_000_000 + Verification::TTL, $settings['verify_expires'] );
		$this->assertSame( 'kept', $settings['other'] );
		$this->assertNotSame( $token, Verification::issue_token() );
	}

	/**
	 * The token stops working when it expires.
	 */
	public function test_expired_token_gives_no_answer(): void {
		$token = Verification::issue_token( 1_000_000 );

		$this->assertSame(
			hash_hmac( 'sha256', self::CHALLENGE, $token ),
			Verification::answer( self::CHALLENGE, 1_000_000 + Verification::TTL - 1 )
		);
		$this->assertNull( Verification::answer( self::CHALLENGE, 1_000_000 + Verification::TTL ) );
	}

	/**
	 * Challenges outside 16 to 128 URL-safe characters are ignored.
	 *
	 * @dataProvider invalid_challenges
	 *
	 * @param string $challenge Challenge value.
	 */
	public function test_invalid_challenge_gives_no_answer( string $challenge ): void {
		Verification::issue_token();
		$this->assertNull( Verification::answer( $challenge ) );
	}

	/**
	 * Challenge values the responder must refuse.
	 *
	 * @return array<string, array{string}>
	 */
	public static function invalid_challenges(): array {
		return array(
			'too short'  => array( 'abc' ),
			'too long'   => array( str_repeat( 'a', 129 ) ),
			'bad chars'  => array( 'abcdefghijklmnop<script>' ),
			'the number' => array( '1' ),
		);
	}

	/**
	 * A cleared token answers nothing and other settings stay.
	 */
	public function test_clear_token(): void {
		update_option( Verification::OPTION, array( 'other' => 'kept' ) );
		Verification::issue_token();
		Verification::clear_token();

		$this->assertNull( Verification::answer( self::CHALLENGE ) );
		$this->assertSame( array( 'other' => 'kept' ), get_option( Verification::OPTION ) );
	}

	/**
	 * The query parameter is read from the request; no parameter means no answer.
	 */
	public function test_answer_for_request_reads_the_query(): void {
		$token = Verification::issue_token();

		$this->assertNull( Verification::answer_for_request() );

		$_GET[ Verification::QUERY_VAR ] = self::CHALLENGE;
		try {
			$this->assertSame( hash_hmac( 'sha256', self::CHALLENGE, $token ), Verification::answer_for_request() );
		} finally {
			unset( $_GET[ Verification::QUERY_VAR ] );
		}
	}

	/**
	 * The responder is hooked before the main query.
	 */
	public function test_responder_is_hooked_on_parse_request(): void {
		$verification = new Verification();
		$verification->register();
		$this->assertSame( 0, has_action( 'parse_request', array( $verification, 'maybe_respond' ) ) );
	}
}

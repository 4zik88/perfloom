<?php
/**
 * The allow-list mapper.
 *
 * @package Perfloom
 */

namespace Perfloom\Tests\Unit;

use Perfloom\Api\Payload;
use Perfloom\Detector\StackDetector;
use Perfloom\Tests\Support\FixtureSiteState;
use PHPUnit\Framework\TestCase;

/**
 * What leaves the site, checked against the opt-in list and for the client's names.
 */
final class PayloadTest extends TestCase {

	/**
	 * Every field any contract snapshot contains is on the opt-in list, and
	 * every field on the list occurs in some contract snapshot: the screen
	 * shows exactly what is sent (ARCHITECTURE.md §4).
	 */
	public function test_opt_in_list_matches_the_fields_sent(): void {
		$sent = array();
		foreach ( glob( dirname( __DIR__ ) . '/fixtures/snapshots/*.json' ) as $file ) {
			$payload = json_decode( (string) file_get_contents( $file ), true ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- local fixture.
			$sent    = array_merge( $sent, self::paths( $payload ) );
		}
		$sent = array_values( array_unique( $sent ) );
		sort( $sent );

		$listed = array_keys( Payload::fields() );
		sort( $listed );

		$this->assertSame( $listed, $sent );
	}

	/**
	 * Custom theme and plugin names, free-text versions and long server names
	 * never leave the site; directory and known products do.
	 */
	public function test_hides_the_clients_own_names(): void {
		$state   = FixtureSiteState::load( 'messy-headers' );
		$payload = Payload::snapshot( ( new StackDetector( $state ) )->snapshot(), $state->directory_slugs() );
		$json    = (string) wp_json_encode( $payload );

		foreach ( array( 'acme', 'dental', 'my plugin', 'beta', 'unix', '2.4.62' ) as $secret ) {
			$this->assertStringNotContainsStringIgnoringCase( $secret, $json );
		}
		$this->assertStringContainsString( '"slug":"astra"', $json );
		$this->assertStringContainsString( '"slug":"contact-form-7"', $json );
	}

	/**
	 * A theme on wordpress.org keeps its name; the same theme unknown everywhere is hidden.
	 */
	public function test_theme_is_sent_only_when_known(): void {
		$state = FixtureSiteState::load( 'classic-editor-astra' );
		$known = Payload::snapshot( ( new StackDetector( $state ) )->snapshot(), $state->directory_slugs() );
		$alone = Payload::snapshot(
			( new StackDetector( $state ) )->snapshot(),
			array(
				'plugins' => array(),
				'themes'  => array(),
			)
		);

		$theme = static fn( array $payload ): array => array_values( array_filter( $payload['components'], static fn( array $c ): bool => 'theme' === $c['family'] ) )[0];
		$this->assertSame( 'astra', $theme( $known )['slug'] );
		$this->assertNull( $theme( $alone )['slug'] );
		$this->assertTrue( $theme( $alone )['custom'] );
	}

	/**
	 * Leaf paths of a payload; `meta` and `settings` objects count as one field each.
	 *
	 * @param array<string, mixed> $value  Decoded payload part.
	 * @param string               $prefix Path so far.
	 * @return list<string>
	 */
	private static function paths( array $value, string $prefix = '' ): array {
		$paths = array();
		foreach ( $value as $key => $child ) {
			$path = is_int( $key ) ? $prefix . '[]' : ( '' === $prefix ? $key : $prefix . '.' . $key );
			// An empty list has no fields of its own.
			if ( is_array( $child ) && ! in_array( $key, array( 'meta', 'settings' ), true ) ) {
				$paths = array_merge( $paths, self::paths( $child, $path ) );
			} else {
				$paths[] = $path;
			}
		}
		return $paths;
	}
}

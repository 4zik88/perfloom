<?php
/**
 * Snapshot contract shared with the API.
 *
 * @package Perfloom
 */

namespace Perfloom\Tests\Unit;

use Perfloom\Api\Payload;
use Perfloom\Detector\HomePage;
use Perfloom\Detector\StackDetector;
use Perfloom\Tests\Support\FixtureSiteState;
use PHPUnit\Framework\TestCase;

/**
 * The snapshots in tests/fixtures/snapshots/ are what the plugin sends for
 * each fixture (the Payload allow-list applied to the detector's snapshot);
 * the API's tests validate the same files against its schema
 * (api/test/snapshot-contract.test.ts). A change on either side without the
 * other fails CI. Regenerate after an intended change with
 * `PERFLOOM_UPDATE_SNAPSHOTS=1` (see docs/CONTRIBUTING.md).
 */
final class SnapshotContractTest extends TestCase {

	/**
	 * Each fixture's snapshot matches its committed JSON file.
	 *
	 * @dataProvider cases
	 *
	 * @param string               $fixture   Fixture name.
	 * @param array<string, mixed> $overrides Fixture keys to replace.
	 */
	public function test_snapshot_matches_contract_file( string $fixture, array $overrides ): void {
		$name     = $fixture . ( array() === $overrides ? '' : '-fetched-cdn' );
		$file     = dirname( __DIR__ ) . '/fixtures/snapshots/' . $name . '.json';
		$state    = FixtureSiteState::load( $fixture )->with( $overrides );
		$snapshot = Payload::snapshot( ( new StackDetector( $state ) )->snapshot(), $state->directory_slugs() );
		$json     = wp_json_encode( $snapshot, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES ) . "\n";

		if ( getenv( 'PERFLOOM_UPDATE_SNAPSHOTS' ) ) {
			file_put_contents( $file, $json ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents -- test fixture writer.
		}

		$this->assertJsonStringEqualsJsonFile( $file, $json );
	}

	/**
	 * Every fixture as it is, plus one with a fetched home page behind Cloudflare.
	 *
	 * @return array<string, array{string, array<string, mixed>}>
	 */
	public static function cases(): array {
		$cases = array();
		foreach ( array( 'block-theme-vanilla', 'bricks-flyingpress', 'classic-editor-astra', 'divi-child-rocket', 'elementor-litespeed-woo', 'messy-headers' ) as $fixture ) {
			$cases[ $fixture ] = array( $fixture, array() );
		}
		$cases['elementor-litespeed-woo-fetched-cdn'] = array(
			'elementor-litespeed-woo',
			array( 'home_page' => new HomePage( true, null, 200, 142, 1834, 23, 4, 11, 9, 6, array( 'cf-ray' => 'abc-AMS' ) ) ),
		);
		return $cases;
	}
}

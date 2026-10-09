<?php
/**
 * PHPUnit bootstrap. Runs inside the wp-env tests container, which sets WP_TESTS_DIR.
 *
 * @package Perfloom
 */

$perfloom_tests_dir = getenv( 'WP_TESTS_DIR' );

if ( ! $perfloom_tests_dir || ! file_exists( $perfloom_tests_dir . '/includes/functions.php' ) ) {
	fwrite( STDERR, "WP_TESTS_DIR is not set. Run tests with `composer test` (inside wp-env).\n" ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fwrite
	exit( 1 );
}

define( 'WP_TESTS_PHPUNIT_POLYFILLS_PATH', dirname( __DIR__ ) . '/vendor/yoast/phpunit-polyfills' );

require_once $perfloom_tests_dir . '/includes/functions.php';

tests_add_filter(
	'muplugins_loaded',
	static function (): void {
		require dirname( __DIR__ ) . '/perfloom.php';
	}
);

// No real HTTP in tests: the home-page fetch would otherwise hit the network.
// Tests that need a response hook pre_http_request at a lower priority.
tests_add_filter(
	'pre_http_request',
	static fn( $pre ) => false === $pre ? new WP_Error( 'http_request_failed', 'Real HTTP is blocked in tests.' ) : $pre,
	PHP_INT_MAX
);

require $perfloom_tests_dir . '/includes/bootstrap.php';

require_once __DIR__ . '/Support/FixtureSiteState.php';

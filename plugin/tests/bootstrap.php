<?php
/**
 * PHPUnit bootstrap. Runs inside the wp-env tests container, which sets WP_TESTS_DIR.
 *
 * @package Stackbeam
 */

$stackbeam_tests_dir = getenv( 'WP_TESTS_DIR' );

if ( ! $stackbeam_tests_dir || ! file_exists( $stackbeam_tests_dir . '/includes/functions.php' ) ) {
	fwrite( STDERR, "WP_TESTS_DIR is not set. Run tests with `composer test` (inside wp-env).\n" ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fwrite
	exit( 1 );
}

define( 'WP_TESTS_PHPUNIT_POLYFILLS_PATH', dirname( __DIR__ ) . '/vendor/yoast/phpunit-polyfills' );

require_once $stackbeam_tests_dir . '/includes/functions.php';

tests_add_filter(
	'muplugins_loaded',
	static function (): void {
		require dirname( __DIR__ ) . '/stackbeam.php';
	}
);

require $stackbeam_tests_dir . '/includes/bootstrap.php';

require_once __DIR__ . '/Support/FixtureSiteState.php';

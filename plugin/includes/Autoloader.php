<?php
/**
 * Minimal PSR-4 style autoloader. No Composer at runtime.
 *
 * @package Stackbeam
 */

namespace Stackbeam;

defined( 'ABSPATH' ) || exit;

/**
 * Maps Stackbeam\Foo\Bar to includes/Foo/Bar.php.
 */
final class Autoloader {

	/**
	 * Absolute path to the includes directory, with trailing slash.
	 *
	 * @var string
	 */
	private static string $base_dir = '';

	/**
	 * Registers the autoloader.
	 *
	 * @param string $base_dir Absolute path to the includes directory.
	 */
	public static function register( string $base_dir ): void {
		self::$base_dir = rtrim( $base_dir, '/\\' ) . '/';
		spl_autoload_register( array( self::class, 'load' ) );
	}

	/**
	 * Loads a class file if it belongs to the Stackbeam namespace.
	 *
	 * @param string $class_name Fully qualified class name.
	 */
	public static function load( string $class_name ): void {
		$prefix = __NAMESPACE__ . '\\';

		if ( ! str_starts_with( $class_name, $prefix ) ) {
			return;
		}

		$relative = substr( $class_name, strlen( $prefix ) );
		$file     = self::$base_dir . str_replace( '\\', '/', $relative ) . '.php';

		if ( is_readable( $file ) ) {
			require $file;
		}
	}
}

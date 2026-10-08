<?php
/**
 * An active plugin as read from WordPress.
 *
 * @package Stackbeam
 */

namespace Stackbeam\Detector;

defined( 'ABSPATH' ) || exit;

/**
 * Active plugin facts the detectors work from.
 */
final class PluginInfo {

	/**
	 * Directory name for plugins in a folder, file name without ".php" for single-file plugins.
	 *
	 * @var string
	 */
	public readonly string $slug;

	/**
	 * Constructor.
	 *
	 * @param string $file    Plugin basename, e.g. "litespeed-cache/litespeed-cache.php".
	 * @param string $name    Plugin header name.
	 * @param string $version Plugin header version ('' when missing).
	 */
	public function __construct(
		public readonly string $file,
		public readonly string $name,
		public readonly string $version,
	) {
		$this->slug = self::slug_from_file( $file );
	}

	/**
	 * Derives the plugin slug from its basename.
	 *
	 * @param string $file Plugin basename.
	 */
	public static function slug_from_file( string $file ): string {
		$slash = strpos( $file, '/' );
		if ( false !== $slash ) {
			return substr( $file, 0, $slash );
		}
		return preg_replace( '/\.php$/', '', $file ) ?? $file;
	}
}

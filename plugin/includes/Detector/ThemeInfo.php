<?php
/**
 * A theme as read from WordPress.
 *
 * @package Stackbeam
 */

namespace Stackbeam\Detector;

defined( 'ABSPATH' ) || exit;

/**
 * Theme facts the detectors work from.
 */
final class ThemeInfo {

	/**
	 * Constructor.
	 *
	 * @param string $slug        Theme directory (stylesheet), e.g. "twentytwentyfive".
	 * @param string $name        Theme header name.
	 * @param string $version     Theme header version ('' when missing).
	 * @param bool   $block_theme Whether this is a block (FSE) theme.
	 */
	public function __construct(
		public readonly string $slug,
		public readonly string $name,
		public readonly string $version,
		public readonly bool $block_theme = false,
	) {}
}

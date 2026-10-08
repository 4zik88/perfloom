<?php
/**
 * Component families the detector can report.
 *
 * @package Stackbeam
 */

namespace Stackbeam\Detector;

defined( 'ABSPATH' ) || exit;

/**
 * Component family. The string values are part of the snapshot schema.
 */
enum Family: string {
	case Theme       = 'theme';
	case ParentTheme = 'parent_theme';
	case PageBuilder = 'page_builder';
	case CachePlugin = 'cache_plugin';

	/**
	 * Translated label for the admin page.
	 *
	 * Static rather than an instance method because PHPCompatibility 9.x does not
	 * understand enums and flags `$this` inside them.
	 *
	 * @param Family $family Family to label.
	 */
	public static function label_of( Family $family ): string {
		return match ( $family ) {
			self::Theme       => __( 'Theme', 'stackbeam' ),
			self::ParentTheme => __( 'Parent theme', 'stackbeam' ),
			self::PageBuilder => __( 'Page builder / editor', 'stackbeam' ),
			self::CachePlugin => __( 'Cache / optimisation', 'stackbeam' ),
		};
	}
}

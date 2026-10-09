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
}

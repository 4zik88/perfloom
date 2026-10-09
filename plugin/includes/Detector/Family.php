<?php
/**
 * Component families the detector can report.
 *
 * @package Perfloom
 */

namespace Perfloom\Detector;

defined( 'ABSPATH' ) || exit;

/**
 * Component family. The string values are part of the snapshot schema.
 */
enum Family: string {
	case Theme          = 'theme';
	case ParentTheme    = 'parent_theme';
	case PageBuilder    = 'page_builder';
	case CachePlugin    = 'cache_plugin';
	case ImageOptimizer = 'image_optimizer';
	case KeyPlugin      = 'key_plugin';
	case Cdn            = 'cdn';
}

<?php
/**
 * Detects the active theme and its parent.
 *
 * @package Stackbeam
 */

namespace Stackbeam\Detector\Detectors;

use Stackbeam\Detector\Component;
use Stackbeam\Detector\DetectorInterface;
use Stackbeam\Detector\Family;
use Stackbeam\Detector\SiteState;
use Stackbeam\Detector\ThemeInfo;

defined( 'ABSPATH' ) || exit;

/**
 * Reports the active theme and, for child themes, the parent theme.
 */
final class ThemeDetector implements DetectorInterface {

	/**
	 * Detects components of this detector's family.
	 *
	 * @param SiteState $state Read-only site facts.
	 * @return list<Component>
	 */
	public function detect( SiteState $state ): array {
		$parent     = $state->parent_theme();
		$components = array( self::component( Family::Theme, $state->theme(), null !== $parent ) );

		if ( null !== $parent ) {
			$components[] = self::component( Family::ParentTheme, $parent, false );
		}

		return $components;
	}

	/**
	 * Builds a theme component.
	 *
	 * @param Family    $family      Theme or ParentTheme.
	 * @param ThemeInfo $theme       Theme facts.
	 * @param bool      $child_theme Whether this theme is a child theme.
	 */
	private static function component( Family $family, ThemeInfo $theme, bool $child_theme ): Component {
		return new Component(
			$family,
			strtolower( $theme->slug ),
			$theme->name,
			'' === $theme->version ? null : $theme->version,
			array(
				'block_theme' => $theme->block_theme,
				'child_theme' => $child_theme,
			)
		);
	}
}

<?php
/**
 * Detects page builders.
 *
 * @package Stackbeam
 */

namespace Stackbeam\Detector\Detectors;

use Stackbeam\Detector\Component;
use Stackbeam\Detector\DetectorInterface;
use Stackbeam\Detector\Family;
use Stackbeam\Detector\PluginMatcher;
use Stackbeam\Detector\SiteState;
use Stackbeam\Detector\ThemeInfo;

defined( 'ABSPATH' ) || exit;

/**
 * Reports every active page builder. When none is found, reports the editor
 * in use (block editor or classic editor), so the snapshot always has one.
 */
final class PageBuilderDetector implements DetectorInterface {

	/**
	 * Builder plugins: plugin directory slug => canonical slug.
	 */
	private const PLUGINS = array(
		'elementor'                   => 'elementor',
		'divi-builder'                => 'divi',
		'beaver-builder-lite-version' => 'beaver-builder',
		'bb-plugin'                   => 'beaver-builder',
		'js_composer'                 => 'wpbakery',
		'oxygen'                      => 'oxygen',
		'breakdance'                  => 'breakdance',
		'brizy'                       => 'brizy',
		'thrive-visual-editor'        => 'thrive-architect',
	);

	/**
	 * Builder themes: lowercase theme slug => canonical slug and display name.
	 */
	private const THEMES = array(
		'divi'   => array( 'divi', 'Divi' ),
		'extra'  => array( 'divi', 'Divi (Extra theme)' ),
		'bricks' => array( 'bricks', 'Bricks' ),
	);

	/**
	 * Detects components of this detector's family.
	 *
	 * @param SiteState $state Read-only site facts.
	 * @return list<Component>
	 */
	public function detect( SiteState $state ): array {
		$found = array();
		foreach ( PluginMatcher::match( $state, Family::PageBuilder, self::PLUGINS ) as $component ) {
			$found[ $component->slug ] = $component;
		}

		foreach ( array( $state->theme(), $state->parent_theme() ) as $theme ) {
			$builder = $theme instanceof ThemeInfo ? self::theme_builder( $theme ) : null;
			if ( null !== $builder && ! isset( $found[ $builder->slug ] ) ) {
				$found[ $builder->slug ] = $builder;
			}
		}

		if ( isset( $found['elementor'] ) ) {
			$pro                = PluginMatcher::find( $state, 'elementor-pro' );
			$found['elementor'] = new Component(
				Family::PageBuilder,
				'elementor',
				$found['elementor']->name,
				$found['elementor']->version,
				null === $pro ? array( 'pro' => false ) : array(
					'pro'         => true,
					'pro_version' => $pro->version,
				)
			);
		}

		if ( array() === $found ) {
			$classic = PluginMatcher::find( $state, 'classic-editor' );
			$editor  = null === $classic
				? new Component( Family::PageBuilder, 'block-editor', 'Block editor (Gutenberg)', null, array( 'fallback' => true ) )
				: new Component( Family::PageBuilder, 'classic-editor', $classic->name, '' === $classic->version ? null : $classic->version, array( 'fallback' => true ) );
			return array( $editor );
		}

		return array_values( $found );
	}

	/**
	 * Returns a builder component when the theme itself is a builder.
	 *
	 * @param ThemeInfo $theme Theme facts.
	 */
	private static function theme_builder( ThemeInfo $theme ): ?Component {
		$key = strtolower( $theme->slug );
		if ( ! isset( self::THEMES[ $key ] ) ) {
			return null;
		}
		[ $slug, $name ] = self::THEMES[ $key ];
		return new Component(
			Family::PageBuilder,
			$slug,
			$name,
			'' === $theme->version ? null : $theme->version,
			array( 'via_theme' => true )
		);
	}
}

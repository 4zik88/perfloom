<?php
/**
 * Matches active plugins against a known-plugin table.
 *
 * @package Stackbeam
 */

namespace Stackbeam\Detector;

defined( 'ABSPATH' ) || exit;

/**
 * Shared lookup used by plugin-based detectors.
 */
final class PluginMatcher {

	/**
	 * Returns one component per active plugin whose slug appears in $known.
	 *
	 * Matching is by plugin directory slug, which is stable across a plugin's
	 * main-file renames. Several plugin slugs may map to one canonical slug
	 * (e.g. Beaver Builder lite and pro); the first match wins.
	 *
	 * @param SiteState             $state  Site facts.
	 * @param Family                $family Family to assign.
	 * @param array<string, string> $known  Plugin slug => canonical Stackbeam slug.
	 * @return list<Component>
	 */
	public static function match( SiteState $state, Family $family, array $known ): array {
		$found = array();
		foreach ( $state->active_plugins() as $plugin ) {
			if ( ! isset( $known[ $plugin->slug ] ) ) {
				continue;
			}
			$canonical = $known[ $plugin->slug ];
			if ( isset( $found[ $canonical ] ) ) {
				continue;
			}
			$found[ $canonical ] = new Component(
				$family,
				$canonical,
				$plugin->name,
				'' === $plugin->version ? null : $plugin->version
			);
		}
		return array_values( $found );
	}

	/**
	 * Finds an active plugin by slug.
	 *
	 * @param SiteState $state Site facts.
	 * @param string    $slug  Plugin directory slug.
	 */
	public static function find( SiteState $state, string $slug ): ?PluginInfo {
		foreach ( $state->active_plugins() as $plugin ) {
			if ( $plugin->slug === $slug ) {
				return $plugin;
			}
		}
		return null;
	}
}

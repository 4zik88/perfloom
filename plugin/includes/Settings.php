<?php
/**
 * The plugin's single option.
 *
 * @package Perfloom
 */

namespace Perfloom;

defined( 'ABSPATH' ) || exit;

/**
 * Reads and writes `perfloom_settings`, one array (ADR-015/017): the site
 * key and registration state, the opt-in time and the live verification
 * token. Not autoloaded: only the Perfloom page and its REST routes need it.
 */
final class Settings {

	public const OPTION = 'perfloom_settings';

	/**
	 * One value, or null when unset.
	 *
	 * @param string $key Setting name.
	 */
	public static function get( string $key ): mixed {
		return self::all()[ $key ] ?? null;
	}

	/**
	 * Sets several values at once; a null value removes the key.
	 *
	 * @param array<string, mixed> $values Setting name => value.
	 */
	public static function set( array $values ): void {
		$settings = self::all();
		foreach ( $values as $key => $value ) {
			if ( null === $value ) {
				unset( $settings[ $key ] );
			} else {
				$settings[ $key ] = $value;
			}
		}
		update_option( self::OPTION, $settings, false );
	}

	/**
	 * The whole array.
	 *
	 * @return array<string, mixed>
	 */
	public static function all(): array {
		$settings = get_option( self::OPTION, array() );
		return is_array( $settings ) ? $settings : array();
	}
}

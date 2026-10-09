<?php
/**
 * SiteState backed by the running WordPress install.
 *
 * @package Perfloom
 */

namespace Perfloom\Detector;

defined( 'ABSPATH' ) || exit;

/**
 * Reads plugins, themes and environment facts from WordPress. Read-only.
 */
final class WordPressSiteState implements SiteState {

	/**
	 * Cached active plugin list.
	 *
	 * @var list<PluginInfo>|null
	 */
	private ?array $plugins = null;

	/**
	 * {@inheritDoc}
	 */
	public function active_plugins(): array {
		if ( null !== $this->plugins ) {
			return $this->plugins;
		}

		if ( ! function_exists( 'get_plugins' ) ) {
			require_once ABSPATH . 'wp-admin/includes/plugin.php';
		}

		$files = (array) get_option( 'active_plugins', array() );
		if ( is_multisite() ) {
			$files = array_merge( $files, array_keys( (array) get_site_option( 'active_sitewide_plugins', array() ) ) );
		}
		$files = array_values( array_unique( array_filter( $files, 'is_string' ) ) );

		$installed = get_plugins();
		$plugins   = array();
		foreach ( $files as $file ) {
			if ( ! isset( $installed[ $file ] ) ) {
				continue; // Active but missing on disk; WordPress deactivates it on the next admin load.
			}
			$plugins[] = new PluginInfo(
				$file,
				(string) ( $installed[ $file ]['Name'] ?? $file ),
				(string) ( $installed[ $file ]['Version'] ?? '' )
			);
		}

		$this->plugins = $plugins;
		return $plugins;
	}

	/**
	 * {@inheritDoc}
	 */
	public function theme(): ThemeInfo {
		return self::theme_info( wp_get_theme() );
	}

	/**
	 * {@inheritDoc}
	 */
	public function parent_theme(): ?ThemeInfo {
		$parent = wp_get_theme()->parent();
		return $parent instanceof \WP_Theme ? self::theme_info( $parent ) : null;
	}

	/**
	 * {@inheritDoc}
	 */
	public function php_version(): string {
		return PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION . '.' . PHP_RELEASE_VERSION;
	}

	/**
	 * {@inheritDoc}
	 */
	public function wp_version(): string {
		return (string) get_bloginfo( 'version' );
	}

	/**
	 * {@inheritDoc}
	 */
	public function server_software(): string {
		$software = isset( $_SERVER['SERVER_SOFTWARE'] ) ? sanitize_text_field( wp_unslash( $_SERVER['SERVER_SOFTWARE'] ) ) : '';
		return $software;
	}

	/**
	 * {@inheritDoc}
	 */
	public function object_cache(): bool {
		return (bool) wp_using_ext_object_cache();
	}

	/**
	 * {@inheritDoc}
	 */
	public function multisite(): bool {
		return is_multisite();
	}

	/**
	 * {@inheritDoc}
	 *
	 * @param string $name Option name.
	 */
	public function option( string $name ): mixed {
		return get_option( $name, null );
	}

	/**
	 * {@inheritDoc}
	 *
	 * @param string $key W3TC config key.
	 */
	public function w3tc_config( string $key ): mixed {
		$factory = array( 'W3TC\Dispatcher', 'config' );
		if ( ! is_callable( $factory ) ) {
			return null;
		}
		try {
			$config = call_user_func( $factory );
			return is_object( $config ) && method_exists( $config, 'get' ) ? $config->get( $key ) : null;
		} catch ( \Throwable $e ) {
			return null; // A broken W3TC install must not break detection; its settings are simply absent.
		}
	}

	/**
	 * Maps a WP_Theme to ThemeInfo.
	 *
	 * @param \WP_Theme $theme Theme object.
	 */
	private static function theme_info( \WP_Theme $theme ): ThemeInfo {
		return new ThemeInfo(
			$theme->get_stylesheet(),
			(string) $theme->get( 'Name' ),
			(string) $theme->get( 'Version' ),
			$theme->is_block_theme()
		);
	}
}

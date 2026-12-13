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
	 * Transient that caches the home-page result (counts and CDN headers only).
	 */
	public const HOME_PAGE_TRANSIENT = 'perfloom_home_page';

	/**
	 * How long a successful fetch is reused.
	 */
	private const HOME_PAGE_TTL = HOUR_IN_SECONDS;

	/**
	 * How long a failed fetch is reused, so a glitch does not stick for an hour.
	 */
	private const HOME_PAGE_FAILURE_TTL = 5 * MINUTE_IN_SECONDS;

	/**
	 * Per-request cache of the home page.
	 *
	 * @var HomePage|null
	 */
	private ?HomePage $home_page = null;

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
	 * WP Super Cache config variables Perfloom may read; the globals also hold
	 * paths, e-mail addresses and debug settings that must stay on the site.
	 */
	private const WPSC_VARIABLES = array( 'cache_enabled' );

	/**
	 * {@inheritDoc}
	 *
	 * @param string $name Config variable name.
	 */
	public function wpsc_config( string $name ): mixed {
		if ( ! in_array( $name, self::WPSC_VARIABLES, true ) || ! function_exists( 'wpsc_init' ) ) {
			return null;
		}
		return $GLOBALS[ $name ] ?? null; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- read only, whitelisted name.
	}

	/**
	 * {@inheritDoc}
	 *
	 * One request to home_url( '/' ) at most per hour (R-13): 10 s timeout, a
	 * cache-bypass header, no retries. Only counts and CDN headers are kept.
	 */
	public function home_page(): HomePage {
		if ( null !== $this->home_page ) {
			return $this->home_page;
		}

		$cached = HomePage::from_cache( get_transient( self::HOME_PAGE_TRANSIENT ) );
		if ( null !== $cached ) {
			$this->home_page = $cached;
			return $cached;
		}

		$response = wp_remote_get(
			home_url( '/' ),
			array(
				'timeout'             => 10,
				'redirection'         => 3,
				'headers'             => array( 'Cache-Control' => 'no-cache' ),
				'user-agent'          => 'Perfloom/' . \Perfloom\VERSION . ' (+https://perfloom.com)',
				'limit_response_size' => HomePageParser::MAX_BYTES,
				// Same as core's loopback requests: local and staging sites often use self-signed certificates.
				'sslverify'           => (bool) apply_filters( 'https_local_ssl_verify', false ), // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- core filter, not ours.
			)
		);

		$page = self::home_page_from_response( $response );
		set_transient( self::HOME_PAGE_TRANSIENT, $page->to_cache(), $page->fetched ? self::HOME_PAGE_TTL : self::HOME_PAGE_FAILURE_TTL );

		$this->home_page = $page;
		return $page;
	}

	/**
	 * Maps a wp_remote_get() result to a HomePage.
	 *
	 * @param array<string, mixed>|\WP_Error $response HTTP API result.
	 */
	private static function home_page_from_response( array|\WP_Error $response ): HomePage {
		if ( is_wp_error( $response ) ) {
			return HomePage::failed( false !== stripos( $response->get_error_message(), 'timed out' ) ? 'timeout' : 'http_error' );
		}

		if ( self::redirected_off_site( $response ) ) {
			return HomePage::failed( 'redirected_off_site', (int) wp_remote_retrieve_response_code( $response ) );
		}

		$raw = wp_remote_retrieve_headers( $response );
		if ( $raw instanceof \WpOrg\Requests\Utility\CaseInsensitiveDictionary ) {
			$raw = $raw->getAll();
		}
		$headers = array();
		foreach ( (array) $raw as $name => $value ) {
			$headers[ strtolower( (string) $name ) ] = $value;
		}
		$content_type = $headers['content-type'] ?? '';

		return HomePageParser::parse(
			(int) wp_remote_retrieve_response_code( $response ),
			is_string( $content_type ) ? $content_type : '',
			$headers,
			(string) wp_remote_retrieve_body( $response )
		);
	}

	/**
	 * Whether redirects ended on another host than the site's own (www. ignored),
	 * in which case the counts and headers belong to some other site.
	 *
	 * @param array<string, mixed> $response HTTP API result.
	 */
	private static function redirected_off_site( array $response ): bool {
		$http = $response['http_response'] ?? null;
		if ( ! $http instanceof \WP_HTTP_Requests_Response ) {
			return false;
		}
		$final = wp_parse_url( (string) $http->get_response_object()->url, PHP_URL_HOST );
		$home  = wp_parse_url( home_url(), PHP_URL_HOST );
		if ( ! is_string( $final ) || ! is_string( $home ) ) {
			return false;
		}
		$strip = static fn( string $host ): string => (string) preg_replace( '/^www\./', '', strtolower( $host ) );
		return $strip( $final ) !== $strip( $home );
	}

	/**
	 * {@inheritDoc}
	 *
	 * Only entries that came from wordpress.org count: plugins whose `id` is
	 * `w.org/plugins/...`, themes whose `url` is on wordpress.org. Commercial
	 * plugins that hook their own update server into the transient are not
	 * directory plugins.
	 */
	public function directory_slugs(): array {
		$plugins = array();
		$updates = get_site_transient( 'update_plugins' );
		if ( is_object( $updates ) ) {
			foreach ( array( 'response', 'no_update' ) as $list ) {
				foreach ( (array) ( $updates->$list ?? array() ) as $file => $item ) {
					$item = (array) $item;
					// Keyed by plugin file, so the slug is derived the same way as for active plugins
					// (Hello Dolly is `hello` here, `hello-dolly` on wordpress.org).
					if ( is_string( $file ) && is_string( $item['id'] ?? null ) && str_starts_with( $item['id'], 'w.org/plugins/' ) ) {
						$plugins[] = strtolower( PluginInfo::slug_from_file( $file ) );
					}
				}
			}
		}

		$themes  = array();
		$updates = get_site_transient( 'update_themes' );
		if ( is_object( $updates ) ) {
			foreach ( array( 'response', 'no_update' ) as $list ) {
				foreach ( (array) ( $updates->$list ?? array() ) as $stylesheet => $item ) {
					$item = (array) $item;
					$host = is_string( $item['url'] ?? null ) ? wp_parse_url( $item['url'], PHP_URL_HOST ) : null;
					if ( 'wordpress.org' === $host && is_string( $stylesheet ) ) {
						$themes[] = strtolower( $stylesheet );
					}
				}
			}
		}

		return array(
			'plugins' => array_values( array_unique( $plugins ) ),
			'themes'  => array_values( array_unique( $themes ) ),
		);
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

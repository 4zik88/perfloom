<?php
/**
 * Server and WordPress environment facts.
 *
 * @package Stackbeam
 */

namespace Stackbeam\Detector;

defined( 'ABSPATH' ) || exit;

/**
 * Environment part of the snapshot.
 */
final class Environment {

	/**
	 * Constructor.
	 *
	 * @param string $php_version         PHP major.minor.patch.
	 * @param string $wp_version          WordPress version.
	 * @param string $server_software     Normalised server product, e.g. "nginx/1.27" or "unknown".
	 * @param bool   $object_cache        Persistent object cache in use.
	 * @param bool   $multisite           Multisite install.
	 * @param int    $active_plugin_count Number of active plugins.
	 */
	public function __construct(
		public readonly string $php_version,
		public readonly string $wp_version,
		public readonly string $server_software,
		public readonly bool $object_cache,
		public readonly bool $multisite,
		public readonly int $active_plugin_count,
	) {}

	/**
	 * Reads the environment from SiteState.
	 *
	 * @param SiteState $state Site facts.
	 */
	public static function from_state( SiteState $state ): self {
		return new self(
			$state->php_version(),
			$state->wp_version(),
			self::normalise_server( $state->server_software() ),
			$state->object_cache(),
			$state->multisite(),
			count( $state->active_plugins() )
		);
	}

	/**
	 * Reduces SERVER_SOFTWARE to product and major.minor version.
	 *
	 * "Apache/2.4.62 (Debian)" becomes "Apache/2.4"; "LiteSpeed" stays "LiteSpeed";
	 * empty or unparseable values become "unknown". Build details and OS names are dropped
	 * on purpose: they are not needed for recommendations (data minimisation, ADR-011).
	 *
	 * @param string $raw Raw SERVER_SOFTWARE.
	 */
	public static function normalise_server( string $raw ): string {
		if ( 1 !== preg_match( '#^\s*([A-Za-z][A-Za-z0-9._-]*)(?:/(\d+)(?:\.(\d+))?)?#', $raw, $m, PREG_UNMATCHED_AS_NULL ) ) {
			return 'unknown';
		}
		$result = (string) $m[1];
		if ( null !== $m[2] ) {
			$result .= '/' . $m[2] . ( null !== $m[3] ? '.' . $m[3] : '' );
		}
		return $result;
	}

	/**
	 * Serialisable form. Keys are part of the snapshot schema.
	 *
	 * @return array{php_version: string, wp_version: string, server_software: string, object_cache: bool, multisite: bool, active_plugin_count: int}
	 */
	public function to_array(): array {
		return array(
			'php_version'         => $this->php_version,
			'wp_version'          => $this->wp_version,
			'server_software'     => $this->server_software,
			'object_cache'        => $this->object_cache,
			'multisite'           => $this->multisite,
			'active_plugin_count' => $this->active_plugin_count,
		);
	}
}

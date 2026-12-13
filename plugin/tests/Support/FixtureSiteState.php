<?php
/**
 * SiteState built from a fixture array, for detector unit tests.
 *
 * @package Perfloom
 */

namespace Perfloom\Tests\Support;

use Perfloom\Detector\HomePage;
use Perfloom\Detector\PluginInfo;
use Perfloom\Detector\SiteState;
use Perfloom\Detector\ThemeInfo;

/**
 * Fixture format (see tests/fixtures/*.php):
 *
 *     [
 *         'theme'        => [ 'slug' => '…', 'name' => '…', 'version' => '…', 'block_theme' => false ],
 *         'parent_theme' => null | same shape,
 *         'plugins'      => [ [ 'dir/file.php', 'Name', '1.2.3' ], … ],
 *         'php'          => '8.2.29',
 *         'wp'           => '6.8.3',
 *         'server'       => 'LiteSpeed',
 *         'object_cache' => false,
 *         'multisite'    => false,
 *         'options'      => [ 'option_name' => value, … ],
 *         'w3tc'         => [ 'pgcache.enabled' => true, … ],
 *         'wpsc'         => [ 'cache_enabled' => true ],
 *         'home_page'    => HomePage (default: a failed fetch),
 *     ]
 */
final class FixtureSiteState implements SiteState {

	/**
	 * Fixture data.
	 *
	 * @var array<string, mixed>
	 */
	private array $data;

	/**
	 * Constructor.
	 *
	 * @param array<string, mixed> $data Fixture data.
	 */
	public function __construct( array $data ) {
		$this->data = $data + array(
			'parent_theme' => null,
			'plugins'      => array(),
			'php'          => '8.3.0',
			'wp'           => '7.1.0',
			'server'       => '',
			'object_cache' => false,
			'multisite'    => false,
			'options'      => array(),
			'w3tc'         => array(),
			'wpsc'         => array(),
			'home_page'    => HomePage::failed( 'http_error' ),
			'directory'    => array(
				'plugins' => array(),
				'themes'  => array(),
			),
		);
	}

	/**
	 * Loads tests/fixtures/<name>.php.
	 *
	 * @param string $name Fixture file name without extension.
	 */
	public static function load( string $name ): self {
		return new self( require dirname( __DIR__ ) . '/fixtures/' . $name . '.php' );
	}

	/**
	 * Returns a copy with some keys replaced.
	 *
	 * @param array<string, mixed> $overrides Keys to replace.
	 */
	public function with( array $overrides ): self {
		return new self( $overrides + $this->data );
	}

	/**
	 * Active plugins.
	 *
	 * @return list<PluginInfo>
	 */
	public function active_plugins(): array {
		return array_map(
			static fn( array $p ): PluginInfo => new PluginInfo( $p[0], $p[1], $p[2] ),
			$this->data['plugins']
		);
	}

	/**
	 * Active theme.
	 */
	public function theme(): ThemeInfo {
		return self::theme_info( $this->data['theme'] );
	}

	/**
	 * Parent theme.
	 */
	public function parent_theme(): ?ThemeInfo {
		return null === $this->data['parent_theme'] ? null : self::theme_info( $this->data['parent_theme'] );
	}

	/**
	 * PHP version.
	 */
	public function php_version(): string {
		return $this->data['php'];
	}

	/**
	 * WordPress version.
	 */
	public function wp_version(): string {
		return $this->data['wp'];
	}

	/**
	 * Raw server software.
	 */
	public function server_software(): string {
		return $this->data['server'];
	}

	/**
	 * Object cache flag.
	 */
	public function object_cache(): bool {
		return $this->data['object_cache'];
	}

	/**
	 * Multisite flag.
	 */
	public function multisite(): bool {
		return $this->data['multisite'];
	}

	/**
	 * Option value from the fixture, null when absent.
	 *
	 * @param string $name Option name.
	 */
	public function option( string $name ): mixed {
		return $this->data['options'][ $name ] ?? null;
	}

	/**
	 * W3TC config value from the fixture, null when absent.
	 *
	 * @param string $key W3TC config key.
	 */
	public function w3tc_config( string $key ): mixed {
		return $this->data['w3tc'][ $key ] ?? null;
	}

	/**
	 * WP Super Cache config value from the fixture, null when absent.
	 *
	 * @param string $name Config variable name.
	 */
	public function wpsc_config( string $name ): mixed {
		return $this->data['wpsc'][ $name ] ?? null;
	}

	/**
	 * Home page from the fixture.
	 */
	public function home_page(): HomePage {
		return $this->data['home_page'];
	}

	/**
	 * {@inheritDoc}
	 */
	public function directory_slugs(): array {
		return $this->data['directory'];
	}

	/**
	 * Builds ThemeInfo from fixture data.
	 *
	 * @param array<string, mixed> $t Theme fixture.
	 */
	private static function theme_info( array $t ): ThemeInfo {
		return new ThemeInfo( $t['slug'], $t['name'], $t['version'], $t['block_theme'] ?? false );
	}
}

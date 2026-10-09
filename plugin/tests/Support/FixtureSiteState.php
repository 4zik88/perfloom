<?php
/**
 * SiteState built from a fixture array, for detector unit tests.
 *
 * @package Stackbeam
 */

namespace Stackbeam\Tests\Support;

use Stackbeam\Detector\PluginInfo;
use Stackbeam\Detector\SiteState;
use Stackbeam\Detector\ThemeInfo;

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
	 * Builds ThemeInfo from fixture data.
	 *
	 * @param array<string, mixed> $t Theme fixture.
	 */
	private static function theme_info( array $t ): ThemeInfo {
		return new ThemeInfo( $t['slug'], $t['name'], $t['version'], $t['block_theme'] ?? false );
	}
}

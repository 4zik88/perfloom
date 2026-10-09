<?php
/**
 * Immutable snapshot of a site's stack.
 *
 * @package Perfloom
 */

namespace Perfloom\Detector;

defined( 'ABSPATH' ) || exit;

/**
 * The whole detector result. Deterministic: the same site state always
 * serialises to the same array, which the API's fingerprint cache relies on.
 */
final class Snapshot {

	/**
	 * Bump when keys or meanings change; the API validates against it.
	 */
	public const SCHEMA_VERSION = 3;

	/**
	 * Detected components, sorted by family then slug.
	 *
	 * @var list<Component>
	 */
	public readonly array $components;

	/**
	 * All active plugins, sorted by slug.
	 *
	 * @var list<PluginInfo>
	 */
	public readonly array $plugins;

	/**
	 * Constructor.
	 *
	 * @param Component[]  $components  Detected components.
	 * @param PluginInfo[] $plugins     Active plugins.
	 * @param Environment  $environment Environment facts.
	 * @param HomePage     $home_page   Home-page fetch result.
	 *
	 * @phpstan-param list<Component>  $components
	 * @phpstan-param list<PluginInfo> $plugins
	 */
	public function __construct( array $components, array $plugins, public readonly Environment $environment, public readonly HomePage $home_page ) {
		usort(
			$components,
			static fn( Component $a, Component $b ): int => array( $a->family->value, $a->slug ) <=> array( $b->family->value, $b->slug )
		);
		usort(
			$plugins,
			static fn( PluginInfo $a, PluginInfo $b ): int => array( $a->slug, $a->file ) <=> array( $b->slug, $b->file )
		);
		$this->components = $components;
		$this->plugins    = $plugins;
	}

	/**
	 * Components of one family.
	 *
	 * @param Family $family Family to filter by.
	 * @return list<Component>
	 */
	public function of( Family $family ): array {
		return array_values( array_filter( $this->components, static fn( Component $c ): bool => $c->family === $family ) );
	}

	/**
	 * Serialisable form, as returned by GET /wp-json/perfloom/v1/stack.
	 *
	 * @return array{schema_version: int, components: list<array<string, mixed>>, plugins: list<array{slug: string, version: string|null}>, environment: array<string, bool|int|string>, home_page: array<string, bool|int|string>}
	 */
	public function to_array(): array {
		return array(
			'schema_version' => self::SCHEMA_VERSION,
			'components'     => array_map( static fn( Component $c ): array => $c->to_array(), $this->components ),
			'plugins'        => array_map(
				static fn( PluginInfo $p ): array => array(
					'slug'    => $p->slug,
					'version' => '' === $p->version ? null : $p->version,
				),
				$this->plugins
			),
			'environment'    => $this->environment->to_array(),
			'home_page'      => $this->home_page->to_array(),
		);
	}
}

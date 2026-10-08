<?php
/**
 * A detected stack component.
 *
 * @package Stackbeam
 */

namespace Stackbeam\Detector;

defined( 'ABSPATH' ) || exit;

/**
 * Immutable description of one detected component (theme, builder, cache plugin…).
 */
final class Component {

	/**
	 * Constructor.
	 *
	 * @param Family                         $family  Component family.
	 * @param string                         $slug    Canonical Stackbeam slug, e.g. "litespeed-cache".
	 * @param string                         $name    Human-readable name.
	 * @param string|null                    $version Installed version, if known.
	 * @param array<string, bool|int|string> $meta    Extra scalar facts (whitelisted by the detector).
	 */
	public function __construct(
		public readonly Family $family,
		public readonly string $slug,
		public readonly string $name,
		public readonly ?string $version = null,
		public readonly array $meta = array(),
	) {}

	/**
	 * Serialisable form. Keys are part of the snapshot schema.
	 *
	 * `meta` is a stdClass so it always encodes as a JSON object, `{}` when empty,
	 * never as a JSON list. The API validates it as an object.
	 *
	 * @return array{family: string, slug: string, name: string, version: string|null, meta: \stdClass}
	 */
	public function to_array(): array {
		$meta = $this->meta;
		ksort( $meta );

		return array(
			'family'  => $this->family->value,
			'slug'    => $this->slug,
			'name'    => $this->name,
			'version' => $this->version,
			'meta'    => (object) $meta,
		);
	}
}

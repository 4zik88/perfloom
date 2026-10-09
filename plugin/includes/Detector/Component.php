<?php
/**
 * A detected stack component.
 *
 * @package Perfloom
 */

namespace Perfloom\Detector;

defined( 'ABSPATH' ) || exit;

/**
 * Immutable description of one detected component (theme, builder, cache plugin…).
 */
final class Component {

	/**
	 * Constructor.
	 *
	 * @param Family                         $family  Component family.
	 * @param string                         $slug    Canonical Perfloom slug, e.g. "litespeed-cache".
	 * @param string                         $name    Human-readable name (admin display only, never serialised).
	 * @param string|null                    $version Installed version, if known.
	 * @param array<string, bool|int|string> $meta    Extra scalar facts (whitelisted by the detector).
	 * @param array<string, bool>|null       $settings Whitelisted plugin settings, null when there is no reader.
	 */
	public function __construct(
		public readonly Family $family,
		public readonly string $slug,
		public readonly string $name,
		public readonly ?string $version = null,
		public readonly array $meta = array(),
		public readonly ?array $settings = null,
	) {}

	/**
	 * Copy of this component with the given settings.
	 *
	 * @param array<string, bool>|null $settings Whitelisted settings, or null.
	 */
	public function with_settings( ?array $settings ): self {
		return new self( $this->family, $this->slug, $this->name, $this->version, $this->meta, $settings );
	}

	/**
	 * Serialisable form. Keys are part of the snapshot schema.
	 *
	 * `meta` is a stdClass so it always encodes as a JSON object, `{}` when empty,
	 * never as a JSON list. The API validates it as an object.
	 *
	 * `name` is deliberately not serialised: it is the raw theme/plugin header,
	 * which agencies often set to the client's name (ADR-011). It is only used
	 * for display on the admin page.
	 *
	 * `settings` is null when no settings reader exists for the component, and
	 * otherwise an object (keys sorted) for the same reason as `meta`.
	 *
	 * @return array{family: string, slug: string, version: string|null, meta: \stdClass, settings: \stdClass|null}
	 */
	public function to_array(): array {
		$meta = $this->meta;
		ksort( $meta );

		$settings = $this->settings;
		if ( null !== $settings ) {
			ksort( $settings );
		}

		return array(
			'family'   => $this->family->value,
			'slug'     => $this->slug,
			'version'  => $this->version,
			'meta'     => (object) $meta,
			'settings' => null === $settings ? null : (object) $settings,
		);
	}
}

<?php
/**
 * The allow-list mapper: what an audit sends to the Perfloom API.
 *
 * @package Perfloom
 */

namespace Perfloom\Api;

use Perfloom\Detector\Component;
use Perfloom\Detector\Detectors\CachePluginDetector;
use Perfloom\Detector\Detectors\CacheSettings\CacheSettings;
use Perfloom\Detector\Detectors\ImageOptimizerDetector;
use Perfloom\Detector\Detectors\KeyPluginsDetector;
use Perfloom\Detector\Detectors\PageBuilderDetector;
use Perfloom\Detector\Family;
use Perfloom\Detector\PluginInfo;
use Perfloom\Detector\Snapshot;

defined( 'ABSPATH' ) || exit;

/**
 * Builds the snapshot an audit sends, field by field, from an allow-list
 * (ARCHITECTURE.md §3.2 and §4). Nothing reaches the API except through
 * here, and every field it can emit is listed in fields(), which the opt-in
 * screen shows; a test asserts the two match.
 *
 * On the way it makes the snapshot pass the API's strict schema: slugs in
 * lower case, versions that are not plain version strings dropped, the
 * server product capped. And it hides what could name the client: a theme or
 * plugin slug that is neither on wordpress.org nor known to Perfloom becomes
 * `{ slug: null, custom: true, version: null }`. The local REST route
 * (`GET perfloom/v1/stack`) keeps the full, unfiltered snapshot.
 */
final class Payload {

	/**
	 * Most plugins the API accepts in one snapshot.
	 */
	private const MAX_PLUGINS = 300;

	/**
	 * Every `meta` key the API accepts. Booleans, except `pro_version`.
	 */
	private const META_KEYS = array( 'block_theme', 'child_theme', 'fallback', 'pro', 'pro_version', 'via_headers', 'via_plugin', 'via_theme', 'webp' );

	/**
	 * Commercial plugins Perfloom knows by name that are not on wordpress.org.
	 * Plugins the detectors match are added from their own lists.
	 */
	private const KNOWN_PLUGINS = array( 'elementor-pro', 'advanced-custom-fields-pro', 'gravityforms', 'wpforms', 'wp-rocket' );

	/**
	 * Commercial themes Perfloom knows by name that are not on wordpress.org.
	 */
	private const KNOWN_THEMES = array( 'avada', 'betheme', 'bricks', 'divi', 'enfold', 'extra', 'flatsome', 'jupiter', 'porto', 'salient', 'the7', 'woodmart' );

	/**
	 * Each field the payload can contain, with what it means, for the opt-in
	 * screen. `[]` stands for "each entry of the list".
	 *
	 * @return array<string, string> Field path => description.
	 */
	public static function fields(): array {
		return array(
			'schema_version'                  => __( 'Format version of this list', 'perfloom' ),
			'components[].family'             => __( 'Kind of each detected part: theme, page builder, cache plugin, image optimiser, CDN or key plugin', 'perfloom' ),
			'components[].slug'               => __( 'Its public slug, e.g. "litespeed-cache" (custom ones are hidden)', 'perfloom' ),
			'components[].version'            => __( 'Its version', 'perfloom' ),
			'components[].meta'               => __( 'Yes/no facts about it, e.g. "Pro version active" or "child theme"', 'perfloom' ),
			'components[].settings'           => __( 'For cache plugins: which speed options are on (page cache, minify, defer, lazy load…), as yes/no', 'perfloom' ),
			'components[].custom'             => __( 'Whether it is a custom theme whose name was hidden', 'perfloom' ),
			'plugins[].slug'                  => __( 'Public slug of each active plugin (custom ones are hidden)', 'perfloom' ),
			'plugins[].version'               => __( 'Version of each active plugin', 'perfloom' ),
			'plugins[].custom'                => __( 'Whether it is a custom plugin whose name was hidden', 'perfloom' ),
			'environment.php_version'         => __( 'PHP version', 'perfloom' ),
			'environment.wp_version'          => __( 'WordPress version', 'perfloom' ),
			'environment.server_software'     => __( 'Web server product and major version, e.g. "nginx/1.27"', 'perfloom' ),
			'environment.object_cache'        => __( 'Whether a persistent object cache is in use', 'perfloom' ),
			'environment.multisite'           => __( 'Whether this is a multisite network', 'perfloom' ),
			'environment.active_plugin_count' => __( 'Number of active plugins', 'perfloom' ),
			'home_page.fetched'               => __( 'Whether the home page could be loaded', 'perfloom' ),
			'home_page.status'                => __( 'Its HTTP status code', 'perfloom' ),
			'home_page.html_kb'               => __( 'Its HTML size in KB', 'perfloom' ),
			'home_page.dom_nodes'             => __( 'Its number of HTML elements', 'perfloom' ),
			'home_page.scripts'               => __( 'Its number of script files', 'perfloom' ),
			'home_page.delayed_scripts'       => __( 'How many of them are deferred or delayed', 'perfloom' ),
			'home_page.inline_scripts'        => __( 'Its number of inline scripts', 'perfloom' ),
			'home_page.styles'                => __( 'Its number of stylesheet files', 'perfloom' ),
			'home_page.inline_styles'         => __( 'Its number of inline style blocks', 'perfloom' ),
			'home_page.error'                 => __( 'If it could not be loaded: a short error code, e.g. "timeout"', 'perfloom' ),
		);
	}

	/**
	 * The snapshot as sent to the API.
	 *
	 * @param Snapshot                                           $snapshot  Detector result.
	 * @param array{plugins: list<string>, themes: list<string>} $directory Slugs on wordpress.org (SiteState::directory_slugs()).
	 * @return array<string, mixed>
	 */
	public static function snapshot( Snapshot $snapshot, array $directory ): array {
		$known_plugins = array_flip(
			array_merge(
				$directory['plugins'],
				self::KNOWN_PLUGINS,
				array_keys( CachePluginDetector::PLUGINS ),
				array_keys( ImageOptimizerDetector::PLUGINS ),
				array_keys( KeyPluginsDetector::PLUGINS ),
				array_keys( PageBuilderDetector::PLUGINS )
			)
		);
		$known_themes  = array_flip( array_merge( $directory['themes'], self::KNOWN_THEMES, array_keys( PageBuilderDetector::THEMES ) ) );

		$environment = $snapshot->environment;
		return array(
			'schema_version' => Snapshot::SCHEMA_VERSION,
			'components'     => array_map(
				static fn( Component $component ): array => self::component( $component, $known_themes ),
				$snapshot->components
			),
			'plugins'        => array_map(
				static fn( PluginInfo $plugin ): array => self::plugin( $plugin, $known_plugins ),
				array_slice( $snapshot->plugins, 0, self::MAX_PLUGINS )
			),
			'environment'    => array(
				'php_version'         => self::version( $environment->php_version ) ?? 'unknown',
				'wp_version'          => self::version( $environment->wp_version ) ?? 'unknown',
				'server_software'     => self::server( $environment->server_software ),
				'object_cache'        => $environment->object_cache,
				'multisite'           => $environment->multisite,
				'active_plugin_count' => $environment->active_plugin_count,
			),
			'home_page'      => self::home_page( $snapshot->home_page->to_array() ),
		);
	}

	/**
	 * One component. Only theme slugs can be the client's own: every other
	 * family's slug is Perfloom's canonical name for a known product.
	 *
	 * @param Component          $component    Detected component.
	 * @param array<string, int> $known_themes Theme slugs that may be sent, as keys.
	 * @return array<string, mixed>
	 */
	private static function component( Component $component, array $known_themes ): array {
		$meta = array_intersect_key( $component->meta, array_flip( self::META_KEYS ) );
		foreach ( $meta as $key => $value ) {
			$meta[ $key ] = 'pro_version' === $key ? ( self::version( is_string( $value ) ? $value : '' ) ?? '' ) : (bool) $value;
		}
		ksort( $meta );

		$settings = null;
		if ( null !== $component->settings ) {
			$settings = array_map( 'boolval', array_intersect_key( $component->settings, array_flip( CacheSettings::KEYS ) ) );
			ksort( $settings );
		}

		$slug     = self::slug( $component->slug );
		$is_theme = Family::Theme === $component->family || Family::ParentTheme === $component->family;
		$out      = array(
			'family'   => $component->family->value,
			'slug'     => $slug,
			'version'  => self::version( $component->version ),
			'meta'     => (object) $meta,
			'settings' => null === $settings ? null : (object) $settings,
		);
		if ( null === $slug || ( $is_theme && ! isset( $known_themes[ $slug ] ) ) ) {
			$out['slug']    = null;
			$out['version'] = null;
			$out['custom']  = true;
		}
		return $out;
	}

	/**
	 * One active plugin.
	 *
	 * @param PluginInfo         $plugin        Active plugin.
	 * @param array<string, int> $known_plugins Plugin slugs that may be sent, as keys.
	 * @return array{slug: string|null, version: string|null, custom?: true}
	 */
	private static function plugin( PluginInfo $plugin, array $known_plugins ): array {
		$slug = self::slug( $plugin->slug );
		if ( null === $slug || ! isset( $known_plugins[ $slug ] ) ) {
			return array(
				'slug'    => null,
				'version' => null,
				'custom'  => true,
			);
		}
		return array(
			'slug'    => $slug,
			'version' => self::version( $plugin->version ),
		);
	}

	/**
	 * A slug in the form the API accepts, or null.
	 *
	 * @param string $slug Raw slug (directory or stylesheet name).
	 */
	private static function slug( string $slug ): ?string {
		$slug = strtolower( $slug );
		return 1 === preg_match( '/^[a-z0-9][a-z0-9._-]{0,99}$/', $slug ) ? $slug : null;
	}

	/**
	 * A plain version string ("3.32.2", "6.9-RC1"), or null for anything else
	 * ("1.0 beta", free text, empty).
	 *
	 * @param string|null $version Header version.
	 */
	private static function version( ?string $version ): ?string {
		$version = trim( (string) $version );
		return 1 === preg_match( '/^[0-9A-Za-z.+_-]{1,40}$/', $version ) ? $version : null;
	}

	/**
	 * Server product (at most 61 characters) and major.minor, or "unknown".
	 *
	 * @param string $server Already normalised by Environment::normalise_server().
	 */
	private static function server( string $server ): string {
		if ( 1 !== preg_match( '#^([A-Za-z][A-Za-z0-9._-]*)(/[0-9]+(?:\.[0-9]+)?)?$#', $server, $m ) ) {
			return 'unknown';
		}
		return substr( $m[1], 0, 61 ) . ( $m[2] ?? '' );
	}

	/**
	 * Home-page counts, or the failure code, by an explicit key list.
	 *
	 * @param array<string, bool|int|string> $page HomePage::to_array().
	 * @return array<string, bool|int|string>
	 */
	private static function home_page( array $page ): array {
		$keys = true === $page['fetched']
			? array( 'fetched', 'status', 'html_kb', 'dom_nodes', 'scripts', 'delayed_scripts', 'inline_scripts', 'styles', 'inline_styles' )
			: array( 'fetched', 'error' );
		return array_intersect_key( $page, array_flip( $keys ) );
	}
}

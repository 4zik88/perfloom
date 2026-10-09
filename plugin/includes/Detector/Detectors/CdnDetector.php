<?php
/**
 * Detects CDNs in front of the site.
 *
 * @package Perfloom
 */

namespace Perfloom\Detector\Detectors;

use Perfloom\Detector\Component;
use Perfloom\Detector\DetectorInterface;
use Perfloom\Detector\Family;
use Perfloom\Detector\HomePage;
use Perfloom\Detector\PluginMatcher;
use Perfloom\Detector\SiteState;

defined( 'ABSPATH' ) || exit;

/**
 * Combines two kinds of evidence: response headers from the home-page fetch
 * (the CDN is really in front of the site) and plugins or settings that turn
 * a CDN on (the owner set one up). meta says which signal fired.
 */
final class CdnDetector implements DetectorInterface {

	/**
	 * Canonical slug => display name, in report order.
	 */
	private const NAMES = array(
		'cloudflare'  => 'Cloudflare',
		'bunnycdn'    => 'BunnyCDN',
		'quic-cloud'  => 'QUIC.cloud',
		'jetpack-cdn' => 'Jetpack CDN',
	);

	/**
	 * Jetpack modules that serve images or static files from the Jetpack CDN.
	 */
	private const JETPACK_CDN_MODULES = array( 'photon', 'photon-cdn' );

	/**
	 * Detects components of this detector's family.
	 *
	 * @param SiteState $state Read-only site facts.
	 * @return list<Component>
	 */
	public function detect( SiteState $state ): array {
		$headers = self::header_signals( $state->home_page() );
		$plugins = self::plugin_signals( $state );

		$found = array();
		foreach ( self::NAMES as $slug => $name ) {
			$via_headers = in_array( $slug, $headers, true );
			$via_plugin  = in_array( $slug, $plugins, true );
			if ( $via_headers || $via_plugin ) {
				$found[] = new Component(
					Family::Cdn,
					$slug,
					$name,
					null,
					array(
						'via_headers' => $via_headers,
						'via_plugin'  => $via_plugin,
					)
				);
			}
		}
		return $found;
	}

	/**
	 * CDN slugs seen in the home page's response headers.
	 *
	 * @param HomePage $page Home-page fetch result (headers survive a failed fetch).
	 * @return list<string>
	 */
	private static function header_signals( HomePage $page ): array {
		$headers = $page->headers;
		$server  = strtolower( $headers['server'] ?? '' );
		$found   = array();

		if ( isset( $headers['cf-ray'] ) || 'cloudflare' === $server ) {
			$found[] = 'cloudflare';
		}
		if ( isset( $headers['cdn-pullzone'] ) || str_starts_with( $server, 'bunnycdn' ) ) {
			$found[] = 'bunnycdn';
		}
		if ( isset( $headers['x-qc-pop'] ) || isset( $headers['x-qc-cache'] ) ) {
			$found[] = 'quic-cloud';
		}
		return $found;
	}

	/**
	 * CDN slugs turned on by an active plugin or its settings.
	 *
	 * @param SiteState $state Read-only site facts.
	 * @return list<string>
	 */
	private static function plugin_signals( SiteState $state ): array {
		$found = array();

		if ( null !== PluginMatcher::find( $state, 'cloudflare' ) ) {
			$found[] = 'cloudflare';
		}
		if ( null !== PluginMatcher::find( $state, 'bunnycdn' ) ) {
			$found[] = 'bunnycdn';
		}
		if ( null !== PluginMatcher::find( $state, 'litespeed-cache' ) && (bool) $state->option( 'litespeed.conf.cdn-quic' ) ) {
			$found[] = 'quic-cloud';
		}
		if ( null !== PluginMatcher::find( $state, 'jetpack' ) ) {
			$modules = $state->option( 'jetpack_active_modules' );
			if ( is_array( $modules ) && array() !== array_intersect( self::JETPACK_CDN_MODULES, $modules ) ) {
				$found[] = 'jetpack-cdn';
			}
		}
		return $found;
	}
}

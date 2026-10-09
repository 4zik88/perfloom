<?php
/**
 * Contract for a cache-plugin settings reader.
 *
 * @package Perfloom
 */

namespace Perfloom\Detector\Detectors\CacheSettings;

use Perfloom\Detector\SiteState;

defined( 'ABSPATH' ) || exit;

/**
 * Reads one plugin's settings and maps them to the shared keys in
 * CacheSettings::KEYS. Keys the plugin cannot answer are left out.
 */
interface SettingsReader {

	/**
	 * Reads the plugin's settings.
	 *
	 * @param SiteState $state Read-only site facts.
	 * @return array<string, bool>
	 */
	public function read( SiteState $state ): array;
}

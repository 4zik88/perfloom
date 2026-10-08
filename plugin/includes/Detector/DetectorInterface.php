<?php
/**
 * Contract for a component detector.
 *
 * @package Stackbeam
 */

namespace Stackbeam\Detector;

defined( 'ABSPATH' ) || exit;

/**
 * A detector reads SiteState and returns zero or more components.
 * Detectors must be pure: no writes, no output, no remote calls.
 */
interface DetectorInterface {

	/**
	 * Detects components of this detector's family.
	 *
	 * @param SiteState $state Read-only site facts.
	 * @return list<Component>
	 */
	public function detect( SiteState $state ): array;
}

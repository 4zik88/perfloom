<?php
/**
 * Runs all detectors and builds the snapshot.
 *
 * @package Stackbeam
 */

namespace Stackbeam\Detector;

use Stackbeam\Detector\Detectors\CachePluginDetector;
use Stackbeam\Detector\Detectors\PageBuilderDetector;
use Stackbeam\Detector\Detectors\ThemeDetector;

defined( 'ABSPATH' ) || exit;

/**
 * Orchestrates the detectors.
 */
final class StackDetector {

	/**
	 * Detectors to run, in order.
	 *
	 * @var list<DetectorInterface>
	 */
	private readonly array $detectors;

	/**
	 * Constructor.
	 *
	 * @param SiteState                    $state     Site facts.
	 * @param list<DetectorInterface>|null $detectors Detectors; defaults to the built-in set.
	 */
	public function __construct( private readonly SiteState $state, ?array $detectors = null ) {
		$this->detectors = $detectors ?? array(
			new ThemeDetector(),
			new PageBuilderDetector(),
			new CachePluginDetector(),
		);
	}

	/**
	 * Detector for the running WordPress install.
	 */
	public static function for_current_site(): self {
		return new self( new WordPressSiteState() );
	}

	/**
	 * Runs every detector and returns the snapshot.
	 */
	public function snapshot(): Snapshot {
		$components = array();
		foreach ( $this->detectors as $detector ) {
			array_push( $components, ...$detector->detect( $this->state ) );
		}

		return new Snapshot( $components, $this->state->active_plugins(), Environment::from_state( $this->state ) );
	}
}

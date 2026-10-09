<?php
/**
 * Plugin bootstrap.
 *
 * @package Stackbeam
 */

namespace Stackbeam;

defined( 'ABSPATH' ) || exit;

/**
 * Wires the plugin's components into WordPress.
 */
final class Plugin {

	/**
	 * Registers hooks. Runs on plugins_loaded.
	 */
	public function register_hooks(): void {
		( new Admin\RestController() )->register();

		if ( is_admin() ) {
			( new Admin\Page() )->register();
		}
	}
}

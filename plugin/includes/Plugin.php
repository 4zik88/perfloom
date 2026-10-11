<?php
/**
 * Plugin bootstrap.
 *
 * @package Perfloom
 */

namespace Perfloom;

defined( 'ABSPATH' ) || exit;

/**
 * Wires the plugin's components into WordPress.
 */
final class Plugin {

	/**
	 * Registers hooks. Runs on plugins_loaded.
	 */
	public function register_hooks(): void {
		( new Api\Verification() )->register();
		( new Admin\RestController() )->register();

		if ( is_admin() ) {
			( new Admin\Page() )->register();
		}
	}
}

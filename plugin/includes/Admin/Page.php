<?php
/**
 * Admin page under Tools → Stackbeam.
 *
 * @package Stackbeam
 */

namespace Stackbeam\Admin;

use const Stackbeam\VERSION;

defined( 'ABSPATH' ) || exit;

/**
 * Registers and renders the Stackbeam admin page.
 */
final class Page {

	public const SLUG       = 'stackbeam';
	public const CAPABILITY = 'manage_options';

	/**
	 * Hooks the page into the admin menu.
	 */
	public function register(): void {
		add_action( 'admin_menu', array( $this, 'add_menu' ) );
	}

	/**
	 * Adds the page under Tools.
	 */
	public function add_menu(): void {
		add_management_page(
			__( 'Stackbeam', 'stackbeam' ),
			__( 'Stackbeam', 'stackbeam' ),
			self::CAPABILITY,
			self::SLUG,
			array( $this, 'render' )
		);
	}

	/**
	 * Renders the page.
	 */
	public function render(): void {
		if ( ! current_user_can( self::CAPABILITY ) ) {
			return;
		}
		?>
		<div class="wrap">
			<h1><?php esc_html_e( 'Stackbeam', 'stackbeam' ); ?></h1>
			<p class="stackbeam-version">
				<?php
				echo esc_html(
					sprintf(
						/* translators: %s: plugin version number. */
						__( 'Stackbeam %s', 'stackbeam' ),
						VERSION
					)
				);
				?>
			</p>
			<p><?php esc_html_e( 'Stack detection and audits arrive in the next releases.', 'stackbeam' ); ?></p>
		</div>
		<?php
	}
}

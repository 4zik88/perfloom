<?php
/**
 * Tests for the Tools → Perfloom admin page.
 *
 * @package Perfloom
 */

namespace Perfloom\Tests;

use Perfloom\Admin\Page;
use WP_UnitTestCase;

/**
 * Admin page registration and rendering.
 */
final class AdminPageTest extends WP_UnitTestCase {

	/**
	 * The page appears in the Tools submenu for administrators.
	 */
	public function test_page_is_registered_under_tools_for_admins(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );

		( new Page() )->register();
		do_action( 'admin_menu' );

		global $submenu;
		$slugs = wp_list_pluck( $submenu['tools.php'] ?? array(), 2 );

		$this->assertContains( Page::SLUG, $slugs );
	}

	/**
	 * Administrators see the plugin version.
	 */
	public function test_render_shows_version_for_admins(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );

		ob_start();
		( new Page() )->render();
		$html = (string) ob_get_clean();

		$this->assertStringContainsString( 'Perfloom ' . \Perfloom\VERSION, $html );
	}

	/**
	 * Users without manage_options get no output.
	 */
	public function test_render_outputs_nothing_for_subscribers(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'subscriber' ) ) );

		ob_start();
		( new Page() )->render();

		$this->assertSame( '', ob_get_clean() );
	}
}

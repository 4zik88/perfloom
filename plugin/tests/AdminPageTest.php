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
		$this->assertStringContainsString( 'perfloom-home-page-error', $html, 'real HTTP is blocked in tests, so the fetch fails gracefully' );
	}

	/**
	 * Settings render as sorted "key: on/off" pairs; no reader or nothing stored shows a dash.
	 */
	public function test_settings_formatting(): void {
		$this->assertSame(
			'css_minify: off, page_cache: on',
			Page::format_settings(
				array(
					'page_cache' => true,
					'css_minify' => false,
				)
			)
		);
		$this->assertSame( '—', Page::format_settings( null ) );
		$this->assertSame( '—', Page::format_settings( array() ) );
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

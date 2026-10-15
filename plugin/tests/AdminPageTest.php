<?php
/**
 * Tests for the Tools → Perfloom admin page.
 *
 * @package Perfloom
 */

namespace Perfloom\Tests;

use Perfloom\Admin\Page;
use Perfloom\Api\Payload;
use Perfloom\Audit\Runner;
use Perfloom\Settings;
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

	/**
	 * Before the opt-in the page lists every field the payload can contain and
	 * hides the audit buttons.
	 */
	public function test_opt_in_lists_exactly_what_is_sent(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );
		delete_option( Settings::OPTION );

		$html = $this->render();

		$this->assertStringContainsString( 'Agree and run first audit', $html );
		foreach ( array_keys( Payload::fields() ) as $path ) {
			$this->assertStringContainsString( '<code>' . esc_html( $path ) . '</code>', $html );
		}
		$this->assertMatchesRegularExpression( '/class="perfloom-audit"\s+hidden/', $html );
	}

	/**
	 * After the opt-in the page shows both buttons, each with when to use it.
	 */
	public function test_after_opt_in_shows_both_buttons(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );
		Runner::consent();

		$html = $this->render();

		$this->assertMatchesRegularExpression( '/class="perfloom-card perfloom-opt-in"\s+hidden/', $html );
		$this->assertStringContainsString( 'data-fresh="0">Run audit', $html );
		$this->assertStringContainsString( 'data-fresh="1">Re-check after a fix', $html );
		$this->assertStringContainsString( 'those numbers are reused', $html );
		$this->assertStringContainsString( 'PageSpeed measures the site again', $html );
	}

	/**
	 * The script loads on the Perfloom page only, with the REST root, a nonce and the state.
	 */
	public function test_assets_load_on_the_perfloom_page_only(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );
		$page = new Page();

		$page->enqueue( 'index.php' );
		$this->assertFalse( wp_script_is( 'perfloom-admin', 'enqueued' ) );

		$page->enqueue( Page::HOOK );
		$this->assertTrue( wp_script_is( 'perfloom-admin', 'enqueued' ) );
		$this->assertTrue( wp_style_is( 'perfloom-admin', 'enqueued' ) );
		$this->assertSame(
			\Perfloom\VERSION . '.' . filemtime( dirname( \Perfloom\PLUGIN_FILE ) . '/assets/admin.js' ),
			wp_scripts()->registered['perfloom-admin']->ver,
			'a changed file gets a new URL even when the version stays'
		);
		$data = (string) wp_scripts()->get_data( 'perfloom-admin', 'data' );
		$this->assertStringContainsString( 'perfloom\/v1', $data );
		$this->assertStringContainsString( '"nonce"', $data );
		$this->assertStringContainsString( '"consented"', $data );
	}

	/**
	 * Renders the page into a string.
	 */
	private function render(): string {
		ob_start();
		( new Page() )->render();
		return (string) ob_get_clean();
	}
}

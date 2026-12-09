<?php
/**
 * Tests for the Perfloom admin page.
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
	 * Clears the request state the tab and redirect tests set.
	 */
	public function tear_down(): void {
		unset( $_GET['tab'], $_GET['page'] );
		self::open( 'index.php' );
		parent::tear_down();
	}

	/**
	 * The page is a top-level menu for administrators, no longer under Tools.
	 */
	public function test_page_is_a_top_level_menu_for_admins(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );

		( new Page() )->register();
		do_action( 'admin_menu' );

		global $menu, $submenu;
		$this->assertContains( Page::SLUG, wp_list_pluck( $menu, 2 ) );
		$this->assertNotContains( Page::SLUG, wp_list_pluck( $submenu['tools.php'] ?? array(), 2 ) );
		$this->assertSame( Page::HOOK, get_plugin_page_hookname( Page::SLUG, '' ) );
	}

	/**
	 * The old Tools → Perfloom address redirects to the new page.
	 */
	public function test_old_tools_address_redirects(): void {
		self::open( 'tools.php' );
		$_GET['page'] = Page::SLUG;
		add_filter(
			'wp_redirect',
			static function ( string $location ): string {
				throw new \RuntimeException( $location ); // phpcs:ignore WordPress.Security.EscapeOutput.ExceptionNotEscaped -- test only.
			}
		);

		try {
			( new Page() )->redirect_old_address();
			$this->fail( 'expected a redirect' );
		} catch ( \RuntimeException $redirect ) {
			$this->assertSame( admin_url( 'admin.php?page=perfloom' ), $redirect->getMessage() );
		}
	}

	/**
	 * Other Tools pages are left alone.
	 */
	public function test_other_tools_pages_do_not_redirect(): void {
		self::open( 'tools.php' );
		$_GET['page'] = 'something-else';

		( new Page() )->redirect_old_address();

		$this->assertTrue( true, 'no redirect, no exit' );
	}

	/**
	 * The Plugins screen row links to the page.
	 */
	public function test_plugins_screen_links_to_the_page(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );

		$links = ( new Page() )->action_links( array( 'deactivate' => '<a href="#">Deactivate</a>' ) );

		$this->assertStringContainsString( 'admin.php?page=perfloom', $links[0] );
		$this->assertArrayHasKey( 'deactivate', $links );
	}

	/**
	 * The plugin's own row gets a donation link; other plugins' rows do not.
	 */
	public function test_plugins_screen_row_has_a_donate_link(): void {
		$page = new Page();

		$own = $page->row_meta( array( 'Version 1' ), plugin_basename( \Perfloom\PLUGIN_FILE ) );
		$this->assertCount( 2, $own );
		$this->assertStringContainsString( 'href="https://send.monobank.ua/jar/6TzE22DVW1"', $own[1] );
		$this->assertStringContainsString( 'rel="noopener noreferrer"', $own[1] );

		$this->assertSame( array( 'Version 1' ), $page->row_meta( array( 'Version 1' ), 'akismet/akismet.php' ) );
	}

	/**
	 * The page ends with one donation card, on every tab.
	 */
	public function test_page_mentions_donations_once(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );

		$html = $this->render();

		$this->assertSame( 1, substr_count( $html, 'https://send.monobank.ua/jar/6TzE22DVW1' ) );
		$this->assertStringContainsString( 'no paid version', $html );
		$this->assertStringContainsString( 'class="button button-primary perfloom-donate-button"', $html );
	}

	/**
	 * Four tabs; the Audit tab opens by default and the other panels start hidden.
	 */
	public function test_tabs_open_on_audit_by_default(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );

		$html = $this->render();

		foreach ( Page::TABS as $tab ) {
			$this->assertStringContainsString( 'data-tab="' . $tab . '"', $html );
		}
		$this->assertMatchesRegularExpression( '/class="nav-tab nav-tab-active" data-tab="audit" aria-current="page"/', $html );
		$this->assertStringContainsString( 'id="perfloom-panel-audit" data-tab="audit">', $html );
		$this->assertStringContainsString( 'id="perfloom-panel-history" data-tab="history" hidden>', $html );
		$this->assertStringContainsString( 'id="perfloom-panel-stack" data-tab="stack" hidden>', $html );
	}

	/**
	 * The tab in the address opens first; an unknown one falls back to Audit.
	 */
	public function test_tab_from_the_address(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );

		$_GET['tab'] = 'stack';
		$html        = $this->render();
		$this->assertStringContainsString( 'id="perfloom-panel-stack" data-tab="stack">', $html );
		$this->assertStringContainsString( 'id="perfloom-panel-audit" data-tab="audit" hidden>', $html );

		$_GET['tab'] = 'nonsense';
		$this->assertStringContainsString( 'id="perfloom-panel-audit" data-tab="audit">', $this->render() );
	}

	/**
	 * After the opt-in, the Data & privacy tab still lists every field sent.
	 */
	public function test_privacy_tab_lists_the_fields_after_opt_in(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );
		Runner::consent();

		$html    = $this->render();
		$privacy = substr( $html, (int) strpos( $html, 'id="perfloom-panel-privacy"' ) );

		foreach ( array_keys( Payload::fields() ) as $path ) {
			$this->assertStringContainsString( '<code>' . esc_html( $path ) . '</code>', $privacy );
		}
		$this->assertStringContainsString( 'https://perfloom.com/privacy', $privacy );
	}

	/**
	 * Administrators see the plugin version.
	 */
	public function test_render_shows_version_for_admins(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );

		ob_start();
		( new Page() )->render();
		$html = (string) ob_get_clean();

		$this->assertStringContainsString( 'Version ' . \Perfloom\VERSION, $html );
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
	 * Pretends the request is for the given admin screen.
	 *
	 * @param string $file Admin file, e.g. tools.php.
	 */
	private static function open( string $file ): void {
		$GLOBALS['pagenow'] = $file; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- the redirect reads it; tests set it.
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

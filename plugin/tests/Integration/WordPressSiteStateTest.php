<?php
/**
 * Integration tests for WordPressSiteState against a real WordPress.
 *
 * @package Perfloom
 */

namespace Perfloom\Tests\Integration;

use Perfloom\Detector\PluginInfo;
use Perfloom\Detector\WordPressSiteState;
use WP_UnitTestCase;

/**
 * Reads plugins, theme and environment from the test install.
 */
final class WordPressSiteStateTest extends WP_UnitTestCase {

	/**
	 * Active plugins are read from the active_plugins option with header data.
	 */
	public function test_reads_active_plugins_with_versions(): void {
		update_option( 'active_plugins', array( 'perfloom/perfloom.php', 'missing/missing.php' ) );

		$plugins = ( new WordPressSiteState() )->active_plugins();

		$this->assertCount( 1, $plugins, 'plugins missing on disk are skipped' );
		$this->assertSame( 'perfloom', $plugins[0]->slug );
		$this->assertSame( 'Perfloom', $plugins[0]->name );
		$this->assertSame( \Perfloom\VERSION, $plugins[0]->version );
	}

	/**
	 * No active plugins gives an empty list.
	 */
	public function test_no_active_plugins(): void {
		update_option( 'active_plugins', array() );

		$this->assertSame( array(), ( new WordPressSiteState() )->active_plugins() );
	}

	/**
	 * Existing options come back as stored; missing ones as null, not false.
	 */
	public function test_option_reads_existing_and_missing_options(): void {
		update_option( 'perfloom_test_flag', '1' );

		$state = new WordPressSiteState();

		$this->assertSame( '1', $state->option( 'perfloom_test_flag' ) );
		$this->assertNull( $state->option( 'perfloom_option_that_does_not_exist' ) );
	}

	/**
	 * Without W3 Total Cache loaded there is no W3TC config.
	 */
	public function test_w3tc_config_is_null_without_w3tc(): void {
		$this->assertNull( ( new WordPressSiteState() )->w3tc_config( 'pgcache.enabled' ) );
	}

	/**
	 * Theme facts match WordPress.
	 */
	public function test_reads_theme(): void {
		$state = new WordPressSiteState();
		$theme = wp_get_theme();

		$this->assertSame( $theme->get_stylesheet(), $state->theme()->slug );
		$this->assertSame( $theme->get( 'Version' ), $state->theme()->version );
		$this->assertSame( $theme->is_block_theme(), $state->theme()->block_theme );
	}

	/**
	 * Environment facts match the runtime.
	 */
	public function test_reads_environment(): void {
		$state = new WordPressSiteState();

		$this->assertSame( PHP_MAJOR_VERSION . '.' . PHP_MINOR_VERSION . '.' . PHP_RELEASE_VERSION, $state->php_version() );
		$this->assertSame( get_bloginfo( 'version' ), $state->wp_version() );
		$this->assertSame( is_multisite(), $state->multisite() );
		// wp_using_ext_object_cache() may return null before it is first set; the reader casts to bool.
		$this->assertSame( (bool) wp_using_ext_object_cache(), $state->object_cache() );
	}

	/**
	 * Slug derivation from plugin basenames.
	 */
	public function test_slug_from_file(): void {
		$this->assertSame( 'litespeed-cache', PluginInfo::slug_from_file( 'litespeed-cache/litespeed-cache.php' ) );
		$this->assertSame( 'hello', PluginInfo::slug_from_file( 'hello.php' ) );
	}
}

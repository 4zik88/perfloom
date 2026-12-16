<?php
/**
 * Tests for the cache-plugin settings readers.
 *
 * @package Perfloom
 */

namespace Perfloom\Tests\Unit;

use PHPUnit\Framework\TestCase;
use Perfloom\Detector\Detectors\CachePluginDetector;
use Perfloom\Detector\Detectors\CacheSettings\CacheSettings;
use Perfloom\Tests\Support\FixtureSiteState;

/**
 * Whitelisted settings per cache plugin.
 */
final class CacheSettingsTest extends TestCase {

	/**
	 * LiteSpeed: '' and '1' strings become booleans; js_defer 2 means delay.
	 */
	public function test_litespeed_cache(): void {
		$this->assertSame(
			array(
				'page_cache'         => true,
				'css_minify'         => true,
				'css_combine'        => false,
				'js_minify'          => false,
				'js_combine'         => false,
				'unused_css_removal' => false,
				'lazy_load_images'   => true,
				'js_defer'           => false,
				'js_delay'           => true,
			),
			CacheSettings::read( 'litespeed-cache', FixtureSiteState::load( 'elementor-litespeed-woo' ) )
		);
	}

	/**
	 * WP Rocket: only whitelisted keys, never licence keys or CDN hostnames.
	 */
	public function test_wp_rocket(): void {
		$settings = CacheSettings::read( 'wp-rocket', FixtureSiteState::load( 'divi-child-rocket' ) );

		$this->assertSame(
			array(
				'css_minify'         => true,
				'js_minify'          => false,
				'js_combine'         => false,
				'js_defer'           => true,
				'js_delay'           => true,
				'unused_css_removal' => false,
				'lazy_load_images'   => true,
			),
			$settings
		);

		$json = (string) wp_json_encode( $settings );
		$this->assertStringNotContainsString( 'secret', $json );
		$this->assertStringNotContainsString( 'acme', $json );
	}

	/**
	 * W3TC: minification only counts when the minify module itself is on.
	 */
	public function test_w3_total_cache(): void {
		$this->assertSame(
			array(
				'page_cache'       => true,
				'lazy_load_images' => false,
				'css_minify'       => false,
				'js_minify'        => false,
			),
			CacheSettings::read( 'w3-total-cache', FixtureSiteState::load( 'classic-editor-astra' ) )
		);
	}

	/**
	 * Plugins without a reader get null; a supported plugin with nothing stored gets an empty map.
	 */
	public function test_unsupported_and_unconfigured(): void {
		$empty = FixtureSiteState::load( 'block-theme-vanilla' );

		$this->assertNull( CacheSettings::read( 'perfmatters', $empty ) );
		$this->assertSame( array(), CacheSettings::read( 'litespeed-cache', $empty ) );
		$this->assertSame( array(), CacheSettings::read( 'wp-rocket', $empty ) );
		$this->assertSame( array(), CacheSettings::read( 'w3-total-cache', $empty ) );
	}

	/**
	 * Unexpected stored types never break a reader or produce non-boolean values.
	 */
	public function test_odd_option_types(): void {
		$state = FixtureSiteState::load( 'block-theme-vanilla' );

		$litespeed = CacheSettings::read(
			'litespeed-cache',
			$state->with(
				array(
					'options' => array(
						'litespeed.conf.cache'         => '0',
						'litespeed.conf.media-lazy'    => array( 'x' ),
						'litespeed.conf.optm-js_defer' => '2',
					),
				)
			)
		);
		$this->assertSame(
			array(
				'page_cache'       => false,
				'lazy_load_images' => true,
				'js_defer'         => false,
				'js_delay'         => true,
			),
			$litespeed
		);

		$object_defer = CacheSettings::read(
			'litespeed-cache',
			$state->with( array( 'options' => array( 'litespeed.conf.optm-js_defer' => new \stdClass() ) ) )
		);
		$this->assertSame( array(), $object_defer, 'a non-scalar defer value is ignored' );

		$this->assertSame(
			array(),
			CacheSettings::read( 'wp-rocket', $state->with( array( 'options' => array( 'wp_rocket_settings' => 'corrupted' ) ) ) )
		);
	}

	/**
	 * WP Fastest Cache keeps one JSON option and stores only the boxes that are
	 * ticked. Without the premium add-on, its premium-only switches are unknown
	 * (the user cannot turn them on), so they are left out.
	 */
	public function test_wp_fastest_cache_free(): void {
		$state = FixtureSiteState::load( 'classic-editor-astra' )->with(
			array(
				'options' => array(
					'WpFastestCache' => '{"wpFastestCacheStatus":"on","wpFastestCacheMinifyCss":"on","wpFastestCacheCombineJs":"on","wpFastestCacheGzip":"on","wpFastestCacheLanguage":"eng"}',
				),
			)
		);

		$this->assertSame(
			array(
				'page_cache'  => true,
				'css_minify'  => true,
				'css_combine' => false,
				'js_combine'  => true,
			),
			CacheSettings::read( 'wp-fastest-cache', $state )
		);
	}

	/**
	 * With the premium add-on active, its switches are read too.
	 */
	public function test_wp_fastest_cache_premium(): void {
		$base  = FixtureSiteState::load( 'classic-editor-astra' );
		$state = $base->with(
			array(
				'plugins' => array(
					array( 'wp-fastest-cache/wpFastestCache.php', 'WP Fastest Cache', '1.5.7' ),
					array( 'wp-fastest-cache-premium/wpFastestCachePremium.php', 'WP Fastest Cache Premium', '1.7' ),
				),
				'options' => array(
					'WpFastestCache' => '{"wpFastestCacheStatus":"on","wpFastestCacheLazyLoad":"on","wpFastestCacheDelayJS":"on"}',
				),
			)
		);

		$this->assertSame(
			array(
				'page_cache'       => true,
				'css_minify'       => false,
				'css_combine'      => false,
				'js_minify'        => false,
				'js_combine'       => false,
				'js_delay'         => true,
				'lazy_load_images' => true,
			),
			CacheSettings::read( 'wp-fastest-cache', $state )
		);
	}

	/**
	 * A missing or unreadable WP Fastest Cache option says nothing.
	 */
	public function test_wp_fastest_cache_without_usable_settings(): void {
		$base = FixtureSiteState::load( 'classic-editor-astra' );
		foreach ( array( null, '', 'corrupted', '"text"', '[]' ) as $stored ) {
			$options = null === $stored ? array() : array( 'WpFastestCache' => $stored );
			$this->assertSame(
				array(),
				CacheSettings::read( 'wp-fastest-cache', $base->with( array( 'options' => $options ) ) ),
				(string) wp_json_encode( $stored )
			);
		}
	}

	/**
	 * WP Super Cache only reports whether caching is on; its config file also
	 * holds paths and e-mail addresses that are never read.
	 */
	public function test_wp_super_cache(): void {
		$base = FixtureSiteState::load( 'classic-editor-astra' );

		$this->assertSame(
			array( 'page_cache' => true ),
			CacheSettings::read( 'wp-super-cache', $base->with( array( 'wpsc' => array( 'cache_enabled' => true ) ) ) )
		);
		$this->assertSame(
			array( 'page_cache' => false ),
			CacheSettings::read( 'wp-super-cache', $base->with( array( 'wpsc' => array( 'cache_enabled' => false ) ) ) )
		);
		$this->assertSame(
			array( 'page_cache' => false ),
			CacheSettings::read( 'wp-super-cache', $base->with( array( 'wpsc' => array( 'cache_enabled' => 0 ) ) ) ),
			'a numeric zero is off'
		);
		$this->assertSame(
			array(),
			CacheSettings::read( 'wp-super-cache', $base ),
			'a plugin that is not loaded says nothing'
		);
		$this->assertSame(
			array(),
			CacheSettings::read( 'wp-super-cache', $base->with( array( 'wpsc' => array( 'cache_enabled' => array( 'x' ) ) ) ) ),
			'a non-scalar value is ignored'
		);
	}

	/**
	 * Every reader returns only whitelisted keys with boolean values.
	 */
	public function test_readers_stay_inside_the_whitelist(): void {
		$cases = array(
			'litespeed-cache' => 'elementor-litespeed-woo',
			'wp-rocket'       => 'divi-child-rocket',
			'w3-total-cache'  => 'classic-editor-astra',
		);
		foreach ( $cases as $slug => $fixture ) {
			$settings = CacheSettings::read( $slug, FixtureSiteState::load( $fixture ) );
			$this->assertNotEmpty( $settings, $slug );
			foreach ( (array) $settings as $key => $value ) {
				$this->assertContains( $key, CacheSettings::KEYS, $slug );
				$this->assertIsBool( $value, $slug . ':' . $key );
			}
		}
	}

	/**
	 * Autoptimize falls back to its own defaults for options that were never saved:
	 * minify on, merging and lazy-load off, separate scripts deferred.
	 */
	public function test_autoptimize_defaults(): void {
		$this->assertSame(
			array(
				'css_minify'       => true,
				'css_combine'      => false,
				'js_minify'        => true,
				'js_combine'       => false,
				'js_defer'         => true,
				'lazy_load_images' => false,
			),
			CacheSettings::read( 'autoptimize', FixtureSiteState::load( 'block-theme-vanilla' ) )
		);
	}

	/**
	 * Saved switches win over the defaults, and JavaScript and CSS switches only
	 * count while their main switch is on.
	 */
	public function test_autoptimize_saved_options(): void {
		$base = FixtureSiteState::load( 'block-theme-vanilla' );

		$all_off = $base->with(
			array(
				'options' => array(
					'autoptimize_css'                    => '',
					'autoptimize_css_aggregate'          => 'on',
					'autoptimize_js'                     => '',
					'autoptimize_js_aggregate'           => 'on',
					'autoptimize_js_defer_not_aggregate' => 'on',
				),
			)
		);
		$this->assertSame(
			array(
				'css_minify'       => false,
				'css_combine'      => false,
				'js_minify'        => false,
				'js_combine'       => false,
				'js_defer'         => false,
				'lazy_load_images' => false,
			),
			CacheSettings::read( 'autoptimize', $all_off )
		);

		$merged = $base->with(
			array(
				'options' => array(
					'autoptimize_css_aggregate'          => 'on',
					'autoptimize_js_aggregate'           => 'on',
					'autoptimize_js_defer_not_aggregate' => '',
					'autoptimize_imgopt_settings'        => array( 'autoptimize_imgopt_checkbox_field_3' => '1' ),
				),
			)
		);
		$this->assertSame(
			array(
				'css_minify'       => true,
				'css_combine'      => true,
				'js_minify'        => true,
				'js_combine'       => true,
				'js_defer'         => true,
				'lazy_load_images' => true,
			),
			CacheSettings::read( 'autoptimize', $merged )
		);

		$forced_head = $base->with(
			array(
				'options' => array(
					'autoptimize_js_aggregate' => 'on',
					'autoptimize_js_forcehead' => 'on',
				),
			)
		);
		$this->assertFalse( CacheSettings::read( 'autoptimize', $forced_head )['js_defer'] );

		$not_merged = $base->with( array( 'options' => array( 'autoptimize_js_defer_not_aggregate' => '' ) ) );
		$this->assertFalse( CacheSettings::read( 'autoptimize', $not_merged )['js_defer'] );
	}

	/**
	 * Odd stored types fall back to the defaults, and a network install reports nothing.
	 */
	public function test_autoptimize_odd_types_and_multisite(): void {
		$base = FixtureSiteState::load( 'block-theme-vanilla' );

		$odd = CacheSettings::read(
			'autoptimize',
			$base->with(
				array(
					'options' => array(
						'autoptimize_css'             => array( 'x' ),
						'autoptimize_js'              => new \stdClass(),
						'autoptimize_imgopt_settings' => 'text',
					),
				)
			)
		);
		$this->assertTrue( $odd['css_minify'] );
		$this->assertTrue( $odd['js_minify'] );
		$this->assertFalse( $odd['lazy_load_images'] );

		$this->assertSame( array(), CacheSettings::read( 'autoptimize', $base->with( array( 'multisite' => true ) ) ) );
	}

	/**
	 * Speed Optimizer stores 1 or 0 per switch; page caching is on when either
	 * Dynamic or File-Based Caching is.
	 */
	public function test_siteground_optimizer(): void {
		$base = FixtureSiteState::load( 'block-theme-vanilla' );

		$state = $base->with(
			array(
				'options' => array(
					'siteground_optimizer_enable_cache'    => 0,
					'siteground_optimizer_file_caching'    => '1',
					'siteground_optimizer_optimize_css'    => 1,
					'siteground_optimizer_combine_css'     => 0,
					'siteground_optimizer_optimize_javascript_async' => 0,
					'siteground_optimizer_lazyload_images' => 1,
					'siteground_optimizer_dns_prefetch_urls' => array( 'https://example.org' ),
				),
			)
		);
		$this->assertSame(
			array(
				'page_cache'       => true,
				'css_minify'       => true,
				'css_combine'      => false,
				'js_defer'         => false,
				'lazy_load_images' => true,
			),
			CacheSettings::read( 'siteground-optimizer', $state )
		);

		$off = $base->with(
			array(
				'options' => array(
					'siteground_optimizer_enable_cache' => 0,
					'siteground_optimizer_file_caching' => 0,
				),
			)
		);
		$this->assertSame( array( 'page_cache' => false ), CacheSettings::read( 'siteground-optimizer', $off ) );

		// Nothing stored, or values of the wrong type: nothing is claimed.
		$this->assertSame( array(), CacheSettings::read( 'siteground-optimizer', $base ) );
		$odd = $base->with( array( 'options' => array( 'siteground_optimizer_optimize_css' => array( 1 ) ) ) );
		$this->assertSame( array(), CacheSettings::read( 'siteground-optimizer', $odd ) );
	}

	/**
	 * WP-Optimize merges two array options with its own defaults. Minify is off
	 * until its master switch is on, and only "defer all" counts as deferring.
	 */
	public function test_wp_optimize(): void {
		$base = FixtureSiteState::load( 'block-theme-vanilla' );

		// Nothing saved: the defaults apply (page cache and minify are off).
		$this->assertSame(
			array(
				'page_cache'  => false,
				'css_minify'  => false,
				'css_combine' => false,
				'js_minify'   => false,
				'js_combine'  => false,
				'js_defer'    => false,
			),
			CacheSettings::read( 'wp-optimize', $base )
		);

		$configured = $base->with(
			array(
				'options' => array(
					'wpo_cache_config'  => array(
						'enable_page_caching'  => true,
						'cache_exception_urls' => 'secret',
					),
					'wpo_minify_config' => array(
						'enabled'                 => true,
						'enable_merging_of_js'    => true,
						'enable_defer_js'         => 'all',
						'enable_css_minification' => false,
						'cdn_url'                 => 'https://cdn.example.org',
					),
				),
			)
		);
		$this->assertSame(
			array(
				'page_cache'  => true,
				'css_minify'  => false,
				'css_combine' => false,
				'js_minify'   => true,
				'js_combine'  => true,
				'js_defer'    => true,
			),
			CacheSettings::read( 'wp-optimize', $configured )
		);

		// "Defer selected files" is not deferring everything, and a module that is off disables its files.
		$individual = $base->with(
			array(
				'options' => array(
					'wpo_minify_config' => array(
						'enabled'         => true,
						'enable_js'       => false,
						'enable_defer_js' => 'individual',
					),
				),
			)
		);
		$settings   = CacheSettings::read( 'wp-optimize', $individual );
		$this->assertTrue( $settings['css_minify'] );
		$this->assertFalse( $settings['js_minify'] );
		$this->assertFalse( $settings['js_defer'] );
	}

	/**
	 * Wrong stored types claim nothing, and a network install reports nothing.
	 */
	public function test_wp_optimize_odd_types_and_multisite(): void {
		$base = FixtureSiteState::load( 'block-theme-vanilla' );

		$odd = $base->with(
			array(
				'options' => array(
					'wpo_cache_config'  => 'text',
					'wpo_minify_config' => 5,
				),
			)
		);
		$this->assertSame( array(), CacheSettings::read( 'wp-optimize', $odd ) );
		$this->assertSame( array(), CacheSettings::read( 'wp-optimize', $base->with( array( 'multisite' => true ) ) ) );
	}

	/**
	 * The detector attaches settings to supported plugins and null to the rest.
	 */
	public function test_detector_attaches_settings(): void {
		$by_slug = array();
		foreach ( ( new CachePluginDetector() )->detect( FixtureSiteState::load( 'divi-child-rocket' ) ) as $component ) {
			$by_slug[ $component->slug ] = $component;
		}

		$this->assertTrue( $by_slug['wp-rocket']->settings['lazy_load_images'] ?? null );
		$this->assertSame( true, $by_slug['autoptimize']->settings['css_minify'] ?? null );
	}
}

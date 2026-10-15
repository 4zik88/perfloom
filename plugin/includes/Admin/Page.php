<?php
/**
 * Admin page under Tools → Perfloom.
 *
 * @package Perfloom
 */

namespace Perfloom\Admin;

use Perfloom\Api\Payload;
use Perfloom\Audit\Runner;
use Perfloom\Detector\Family;
use Perfloom\Detector\HomePage;
use Perfloom\Detector\Snapshot;
use Perfloom\Detector\StackDetector;

use const Perfloom\PLUGIN_FILE;
use const Perfloom\VERSION;

defined( 'ABSPATH' ) || exit;

/**
 * Registers and renders the Perfloom admin page.
 */
final class Page {

	public const SLUG       = 'perfloom';
	public const CAPABILITY = 'manage_options';

	/**
	 * Hook suffix WordPress gives a Tools sub-page.
	 */
	public const HOOK = 'tools_page_perfloom';

	/**
	 * Hooks the page into the admin menu.
	 */
	public function register(): void {
		add_action( 'admin_menu', array( $this, 'add_menu' ) );
		add_action( 'admin_enqueue_scripts', array( $this, 'enqueue' ) );
	}

	/**
	 * Loads the page's script and styles, on this page only (ADR-010: plain
	 * JS and CSS, no build step).
	 *
	 * @param string $hook_suffix Current admin page.
	 */
	public function enqueue( string $hook_suffix ): void {
		if ( self::HOOK !== $hook_suffix || ! current_user_can( self::CAPABILITY ) ) {
			return;
		}
		$base = plugin_dir_url( PLUGIN_FILE ) . 'assets/';
		wp_enqueue_style( 'perfloom-admin', $base . 'admin.css', array(), self::asset_version( 'admin.css' ) );
		wp_enqueue_script( 'perfloom-admin', $base . 'admin.js', array(), self::asset_version( 'admin.js' ), true );
		wp_localize_script(
			'perfloom-admin',
			'perfloomAdmin',
			array(
				'root'    => esc_url_raw( rest_url( RestController::NAMESPACE . '/' ) ),
				'nonce'   => wp_create_nonce( 'wp_rest' ),
				// Dates in the admin's WordPress language, not the browser's.
				'locale'  => str_replace( '_', '-', get_user_locale() ),
				'state'   => RestController::state(),
				'strings' => Strings::all(),
			)
		);
	}

	/**
	 * The plugin version plus the file's modification time: hosts cache static
	 * files for days, and an update that keeps the version number would
	 * otherwise leave the old script running in the admin's browser.
	 *
	 * @param string $file File name under assets/.
	 */
	private static function asset_version( string $file ): string {
		$mtime = filemtime( dirname( PLUGIN_FILE ) . '/assets/' . $file );
		return false === $mtime ? VERSION : VERSION . '.' . $mtime;
	}

	/**
	 * Adds the page under Tools.
	 */
	public function add_menu(): void {
		add_management_page(
			__( 'Perfloom', 'perfloom' ),
			__( 'Perfloom', 'perfloom' ),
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

		$snapshot  = StackDetector::for_current_site()->snapshot();
		$consented = Runner::consented();
		?>
		<div class="wrap perfloom">
			<div class="perfloom-header">
				<h1><?php esc_html_e( 'Perfloom', 'perfloom' ); ?></h1>
				<span class="perfloom-version">
					<?php
					echo esc_html(
						sprintf(
							/* translators: %s: plugin version number. */
							__( 'Version %s', 'perfloom' ),
							VERSION
						)
					);
					?>
				</span>
			</div>
			<p class="perfloom-tagline"><?php esc_html_e( 'Speed audit and step-by-step advice for the theme, page builder and plugins this site actually uses.', 'perfloom' ); ?></p>
			<noscript><div class="notice notice-error inline"><p><?php esc_html_e( 'Audits need JavaScript in this browser.', 'perfloom' ); ?></p></div></noscript>

			<?php $this->render_opt_in( $consented ); ?>
			<?php $this->render_audit_panel( $consented ); ?>

			<details class="perfloom-card perfloom-stack">
				<summary><?php esc_html_e( 'What Perfloom detected on this site', 'perfloom' ); ?></summary>
				<?php $this->render_snapshot( $snapshot ); ?>
			</details>
		</div>
		<?php
	}

	/**
	 * The opt-in screen: what is sent, to whom, and the one button that agrees
	 * (ADR-013). The field list comes from Payload::fields(), so it is always
	 * exactly what the plugin sends.
	 *
	 * @param bool $consented Whether the admin already agreed.
	 */
	private function render_opt_in( bool $consented ): void {
		?>
		<div class="perfloom-card perfloom-opt-in" <?php echo $consented ? 'hidden' : ''; ?>>
			<h2><?php esc_html_e( 'Before the first audit', 'perfloom' ); ?></h2>
			<p><?php esc_html_e( 'An audit sends a description of this site to the Perfloom service, which measures its speed and returns recommendations for the tools it uses. Nothing is sent until you agree below.', 'perfloom' ); ?></p>
			<ul class="perfloom-recipients">
				<li><strong><?php esc_html_e( 'Perfloom service (api.perfloom.com):', 'perfloom' ); ?></strong> <?php esc_html_e( 'this site\'s address and the technical list below.', 'perfloom' ); ?></li>
				<li><strong><?php esc_html_e( 'Google PageSpeed Insights:', 'perfloom' ); ?></strong> <?php esc_html_e( 'only the site address, sent by the Perfloom service; Google loads the public home page to measure it.', 'perfloom' ); ?></li>
				<li><strong><?php esc_html_e( 'The AI model that ranks the advice:', 'perfloom' ); ?></strong> <?php esc_html_e( 'the technical list without the site address, with versions shortened and speed numbers as ratings only.', 'perfloom' ); ?></li>
				<li><strong><?php esc_html_e( 'Never sent:', 'perfloom' ); ?></strong> <?php esc_html_e( 'posts, pages, users, e-mail addresses, the site title, passwords, licence keys or visitor data. Custom theme and plugin names are hidden.', 'perfloom' ); ?></li>
			</ul>
			<details class="perfloom-fields">
				<summary><?php esc_html_e( 'The technical list, field by field', 'perfloom' ); ?></summary>
				<table class="widefat striped">
					<tbody>
						<?php foreach ( Payload::fields() as $path => $description ) : ?>
							<tr><td><code><?php echo esc_html( $path ); ?></code></td><td><?php echo esc_html( $description ); ?></td></tr>
						<?php endforeach; ?>
					</tbody>
				</table>
			</details>
			<p>
				<button type="button" class="button button-primary perfloom-agree"><?php esc_html_e( 'Agree and run first audit', 'perfloom' ); ?></button>
			</p>
		</div>
		<?php
	}

	/**
	 * The two audit buttons with when to use each, and the areas the script fills.
	 *
	 * @param bool $consented Whether the admin already agreed.
	 */
	private function render_audit_panel( bool $consented ): void {
		?>
		<div class="perfloom-audit" <?php echo $consented ? '' : 'hidden'; ?>>
			<div class="perfloom-card perfloom-actions">
				<div class="perfloom-action">
					<button type="button" class="button button-primary button-large perfloom-run" data-fresh="0"><?php esc_html_e( 'Run audit', 'perfloom' ); ?></button>
					<p class="description"><?php esc_html_e( 'A full check of the site. If Google PageSpeed measured it in the last 24 hours, those numbers are reused.', 'perfloom' ); ?></p>
				</div>
				<div class="perfloom-action">
					<button type="button" class="button button-large perfloom-run" data-fresh="1"><?php esc_html_e( 'Re-check after a fix', 'perfloom' ); ?></button>
					<p class="description"><?php esc_html_e( 'Use it after you changed something from the recommendations: PageSpeed measures the site again, so you see whether the fix helped. Purge your page cache first.', 'perfloom' ); ?></p>
				</div>
				<p class="perfloom-limit"><span class="dashicons dashicons-info-outline" aria-hidden="true"></span> <?php esc_html_e( 'Each site can run 3 audits in 24 hours, re-checks included.', 'perfloom' ); ?></p>
			</div>
			<div class="perfloom-status" role="status" aria-live="polite"></div>
			<div class="perfloom-result"></div>
			<div class="perfloom-history"></div>
		</div>
		<?php
	}

	/**
	 * Renders the detected stack as two tables.
	 *
	 * @param Snapshot $snapshot Detector result.
	 */
	private function render_snapshot( Snapshot $snapshot ): void {
		$env = $snapshot->environment;
		?>
		<h2><?php esc_html_e( 'Detected stack', 'perfloom' ); ?></h2>
		<table class="widefat striped perfloom-components">
			<thead>
				<tr>
					<th scope="col"><?php esc_html_e( 'Family', 'perfloom' ); ?></th>
					<th scope="col"><?php esc_html_e( 'Name', 'perfloom' ); ?></th>
					<th scope="col"><?php esc_html_e( 'Version', 'perfloom' ); ?></th>
					<th scope="col"><?php esc_html_e( 'Details', 'perfloom' ); ?></th>
					<th scope="col"><?php esc_html_e( 'Settings', 'perfloom' ); ?></th>
				</tr>
			</thead>
			<tbody>
				<?php if ( array() === $snapshot->components ) : ?>
					<tr><td colspan="5"><?php esc_html_e( 'Nothing detected.', 'perfloom' ); ?></td></tr>
				<?php endif; ?>
				<?php foreach ( $snapshot->components as $component ) : ?>
					<tr data-slug="<?php echo esc_attr( $component->slug ); ?>">
						<td><?php echo esc_html( self::label_for_family( $component->family ) ); ?></td>
						<td><?php echo esc_html( $component->name ); ?></td>
						<td><?php echo esc_html( $component->version ?? '—' ); ?></td>
						<td><?php echo esc_html( self::format_meta( $component->meta ) ); ?></td>
						<td><?php echo esc_html( self::format_settings( $component->settings ) ); ?></td>
					</tr>
				<?php endforeach; ?>
			</tbody>
		</table>

		<h2><?php esc_html_e( 'Environment', 'perfloom' ); ?></h2>
		<table class="widefat striped perfloom-environment">
			<tbody>
				<tr><th scope="row"><?php esc_html_e( 'PHP', 'perfloom' ); ?></th><td><?php echo esc_html( $env->php_version ); ?></td></tr>
				<tr><th scope="row"><?php esc_html_e( 'WordPress', 'perfloom' ); ?></th><td><?php echo esc_html( $env->wp_version ); ?></td></tr>
				<tr><th scope="row"><?php esc_html_e( 'Server', 'perfloom' ); ?></th><td><?php echo esc_html( $env->server_software ); ?></td></tr>
				<tr><th scope="row"><?php esc_html_e( 'Persistent object cache', 'perfloom' ); ?></th><td><?php echo esc_html( $env->object_cache ? __( 'Yes', 'perfloom' ) : __( 'No', 'perfloom' ) ); ?></td></tr>
				<tr><th scope="row"><?php esc_html_e( 'Multisite', 'perfloom' ); ?></th><td><?php echo esc_html( $env->multisite ? __( 'Yes', 'perfloom' ) : __( 'No', 'perfloom' ) ); ?></td></tr>
				<tr><th scope="row"><?php esc_html_e( 'Active plugins', 'perfloom' ); ?></th><td><?php echo esc_html( (string) $env->active_plugin_count ); ?></td></tr>
			</tbody>
		</table>
		<?php $this->render_home_page( $snapshot->home_page ); ?>
		<p class="description">
			<?php
			echo esc_html(
				sprintf(
					/* translators: %s: REST route path. */
					__( 'The same data as JSON: %s', 'perfloom' ),
					'/wp-json/' . RestController::NAMESPACE . '/stack'
				)
			);
			?>
		</p>
		<?php
	}

	/**
	 * Renders the home-page fetch result: counts, or why they are missing.
	 *
	 * @param HomePage $page Home-page fetch result.
	 */
	private function render_home_page( HomePage $page ): void {
		?>
		<h2><?php esc_html_e( 'Home page', 'perfloom' ); ?></h2>
		<?php if ( ! $page->fetched ) : ?>
			<p class="perfloom-home-page-error">
				<?php
				echo esc_html(
					sprintf(
						/* translators: %s: short error code such as "timeout" or "http_403". */
						__( 'The home page could not be fetched from the server (%s), so asset counts are unavailable. Perfloom retries in a few minutes.', 'perfloom' ),
						(string) $page->error
					)
				);
				?>
			</p>
			<?php
			return;
		endif;
		$rows = array(
			__( 'HTML size', 'perfloom' )            => sprintf( '%d KB', $page->html_kb ),
			__( 'Elements on the page', 'perfloom' ) => (string) $page->dom_nodes,
			__( 'External scripts', 'perfloom' )     => (string) $page->scripts,
			__( 'Delayed scripts', 'perfloom' )      => (string) $page->delayed_scripts,
			__( 'Inline scripts', 'perfloom' )       => (string) $page->inline_scripts,
			__( 'External stylesheets', 'perfloom' ) => (string) $page->styles,
			__( 'Inline style blocks', 'perfloom' )  => (string) $page->inline_styles,
		);
		?>
		<table class="widefat striped perfloom-home-page">
			<tbody>
				<?php foreach ( $rows as $label => $value ) : ?>
					<tr><th scope="row"><?php echo esc_html( $label ); ?></th><td><?php echo esc_html( $value ); ?></td></tr>
				<?php endforeach; ?>
			</tbody>
		</table>
		<?php
	}

	/**
	 * Translated label for a component family.
	 *
	 * @param Family $family Family to label.
	 */
	public static function label_for_family( Family $family ): string {
		return match ( $family ) {
			Family::Theme       => __( 'Theme', 'perfloom' ),
			Family::ParentTheme => __( 'Parent theme', 'perfloom' ),
			Family::PageBuilder => __( 'Page builder / editor', 'perfloom' ),
			Family::CachePlugin => __( 'Cache / optimisation', 'perfloom' ),
			Family::ImageOptimizer => __( 'Image optimisation', 'perfloom' ),
			Family::KeyPlugin => __( 'Key plugin', 'perfloom' ),
			Family::Cdn => __( 'CDN', 'perfloom' ),
		};
	}

	/**
	 * Formats component meta as "key: value" pairs.
	 *
	 * @param array<string, bool|int|string> $meta Component meta.
	 */
	private static function format_meta( array $meta ): string {
		$parts = array();
		foreach ( $meta as $key => $value ) {
			if ( is_bool( $value ) ) {
				$value = $value ? 'yes' : 'no';
			}
			$parts[] = $key . ': ' . $value;
		}
		return implode( ', ', $parts );
	}

	/**
	 * Formats whitelisted settings as "key: on/off" pairs, sorted by key; a dash
	 * when there is no reader or nothing is stored.
	 *
	 * @param array<string, bool>|null $settings Component settings, null when there is no reader.
	 */
	public static function format_settings( ?array $settings ): string {
		if ( null === $settings || array() === $settings ) {
			return '—';
		}
		ksort( $settings );
		$parts = array();
		foreach ( $settings as $key => $value ) {
			$parts[] = $key . ': ' . ( $value ? 'on' : 'off' );
		}
		return implode( ', ', $parts );
	}
}

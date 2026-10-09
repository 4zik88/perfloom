<?php
/**
 * Admin page under Tools → Perfloom.
 *
 * @package Perfloom
 */

namespace Perfloom\Admin;

use Perfloom\Detector\Family;
use Perfloom\Detector\HomePage;
use Perfloom\Detector\Snapshot;
use Perfloom\Detector\StackDetector;

use const Perfloom\VERSION;

defined( 'ABSPATH' ) || exit;

/**
 * Registers and renders the Perfloom admin page.
 */
final class Page {

	public const SLUG       = 'perfloom';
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

		$snapshot = StackDetector::for_current_site()->snapshot();
		?>
		<div class="wrap">
			<h1><?php esc_html_e( 'Perfloom', 'perfloom' ); ?></h1>
			<p class="perfloom-version">
				<?php
				echo esc_html(
					sprintf(
						/* translators: %s: plugin version number. */
						__( 'Perfloom %s', 'perfloom' ),
						VERSION
					)
				);
				?>
			</p>
			<p><?php esc_html_e( 'Audits arrive in the next releases. Below is what Perfloom detects on this site today; nothing is sent anywhere.', 'perfloom' ); ?></p>
			<?php $this->render_snapshot( $snapshot ); ?>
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
						__( 'The home page could not be fetched from the server (%s). Asset counts and CDN headers are unavailable; Perfloom retries in a few minutes.', 'perfloom' ),
						(string) $page->error
					)
				);
				?>
			</p>
			<?php
			return;
		endif;
		$rows = array(
			__( 'HTML size', 'perfloom' )                 => sprintf( '%d KB', $page->html_kb ),
			__( 'Elements on the page', 'perfloom' )      => (string) $page->dom_nodes,
			__( 'External scripts', 'perfloom' )          => (string) $page->scripts,
			__( 'Delayed until interaction', 'perfloom' ) => (string) $page->delayed_scripts,
			__( 'Inline scripts', 'perfloom' )            => (string) $page->inline_scripts,
			__( 'External stylesheets', 'perfloom' )      => (string) $page->styles,
			__( 'Inline style blocks', 'perfloom' )       => (string) $page->inline_styles,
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

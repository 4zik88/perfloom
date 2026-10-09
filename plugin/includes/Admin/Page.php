<?php
/**
 * Admin page under Tools → Stackbeam.
 *
 * @package Stackbeam
 */

namespace Stackbeam\Admin;

use Stackbeam\Detector\Family;
use Stackbeam\Detector\Snapshot;
use Stackbeam\Detector\StackDetector;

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

		$snapshot = StackDetector::for_current_site()->snapshot();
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
			<p><?php esc_html_e( 'Audits arrive in the next releases. Below is what Stackbeam detects on this site today; nothing is sent anywhere.', 'stackbeam' ); ?></p>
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
		<h2><?php esc_html_e( 'Detected stack', 'stackbeam' ); ?></h2>
		<table class="widefat striped stackbeam-components">
			<thead>
				<tr>
					<th scope="col"><?php esc_html_e( 'Family', 'stackbeam' ); ?></th>
					<th scope="col"><?php esc_html_e( 'Name', 'stackbeam' ); ?></th>
					<th scope="col"><?php esc_html_e( 'Version', 'stackbeam' ); ?></th>
					<th scope="col"><?php esc_html_e( 'Details', 'stackbeam' ); ?></th>
				</tr>
			</thead>
			<tbody>
				<?php if ( array() === $snapshot->components ) : ?>
					<tr><td colspan="4"><?php esc_html_e( 'Nothing detected.', 'stackbeam' ); ?></td></tr>
				<?php endif; ?>
				<?php foreach ( $snapshot->components as $component ) : ?>
					<tr data-slug="<?php echo esc_attr( $component->slug ); ?>">
						<td><?php echo esc_html( self::label_for_family( $component->family ) ); ?></td>
						<td><?php echo esc_html( $component->name ); ?></td>
						<td><?php echo esc_html( $component->version ?? '—' ); ?></td>
						<td><?php echo esc_html( self::format_meta( $component->meta ) ); ?></td>
					</tr>
				<?php endforeach; ?>
			</tbody>
		</table>

		<h2><?php esc_html_e( 'Environment', 'stackbeam' ); ?></h2>
		<table class="widefat striped stackbeam-environment">
			<tbody>
				<tr><th scope="row"><?php esc_html_e( 'PHP', 'stackbeam' ); ?></th><td><?php echo esc_html( $env->php_version ); ?></td></tr>
				<tr><th scope="row"><?php esc_html_e( 'WordPress', 'stackbeam' ); ?></th><td><?php echo esc_html( $env->wp_version ); ?></td></tr>
				<tr><th scope="row"><?php esc_html_e( 'Server', 'stackbeam' ); ?></th><td><?php echo esc_html( $env->server_software ); ?></td></tr>
				<tr><th scope="row"><?php esc_html_e( 'Persistent object cache', 'stackbeam' ); ?></th><td><?php echo esc_html( $env->object_cache ? __( 'Yes', 'stackbeam' ) : __( 'No', 'stackbeam' ) ); ?></td></tr>
				<tr><th scope="row"><?php esc_html_e( 'Multisite', 'stackbeam' ); ?></th><td><?php echo esc_html( $env->multisite ? __( 'Yes', 'stackbeam' ) : __( 'No', 'stackbeam' ) ); ?></td></tr>
				<tr><th scope="row"><?php esc_html_e( 'Active plugins', 'stackbeam' ); ?></th><td><?php echo esc_html( (string) $env->active_plugin_count ); ?></td></tr>
			</tbody>
		</table>
		<p class="description">
			<?php
			echo esc_html(
				sprintf(
					/* translators: %s: REST route path. */
					__( 'The same data as JSON: %s', 'stackbeam' ),
					'/wp-json/' . RestController::NAMESPACE . '/stack'
				)
			);
			?>
		</p>
		<?php
	}

	/**
	 * Translated label for a component family.
	 *
	 * @param Family $family Family to label.
	 */
	public static function label_for_family( Family $family ): string {
		return match ( $family ) {
			Family::Theme       => __( 'Theme', 'stackbeam' ),
			Family::ParentTheme => __( 'Parent theme', 'stackbeam' ),
			Family::PageBuilder => __( 'Page builder / editor', 'stackbeam' ),
			Family::CachePlugin => __( 'Cache / optimisation', 'stackbeam' ),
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
}

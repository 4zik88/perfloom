<?php
/**
 * The Perfloom admin page: its own top-level menu, content split into tabs.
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

use const Perfloom\DONATE_URL;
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
	 * Hook suffix WordPress gives a top-level page.
	 */
	public const HOOK = 'toplevel_page_perfloom';

	/**
	 * Tab slugs in display order; the first one opens by default.
	 */
	public const TABS = array( 'audit', 'history', 'stack', 'privacy' );

	/**
	 * Hooks the page into the admin menu.
	 */
	public function register(): void {
		add_action( 'admin_menu', array( $this, 'add_menu' ) );
		add_action( 'admin_init', array( $this, 'redirect_old_address' ) );
		add_action( 'admin_enqueue_scripts', array( $this, 'enqueue' ) );
		add_filter( 'plugin_action_links_' . plugin_basename( PLUGIN_FILE ), array( $this, 'action_links' ) );
		add_filter( 'plugin_row_meta', array( $this, 'row_meta' ), 10, 2 );
	}

	/**
	 * The page's address, optionally on a given tab.
	 *
	 * @param string $tab Tab slug, or '' for the default tab.
	 */
	public static function url( string $tab = '' ): string {
		$url = admin_url( 'admin.php?page=' . self::SLUG );
		return '' === $tab ? $url : add_query_arg( 'tab', $tab, $url );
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
	 * Adds the page as its own top-level menu, so it can be found without
	 * knowing it exists.
	 */
	public function add_menu(): void {
		add_menu_page(
			__( 'Perfloom', 'perfloom' ),
			__( 'Perfloom', 'perfloom' ),
			self::CAPABILITY,
			self::SLUG,
			array( $this, 'render' ),
			'dashicons-performance'
		);
	}

	/**
	 * Sends the old Tools → Perfloom address (0.0.1 builds, bookmarks) to the
	 * new page instead of WordPress's "not allowed" screen.
	 */
	public function redirect_old_address(): void {
		global $pagenow;
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- read-only redirect, nothing is changed.
		if ( 'tools.php' === $pagenow && isset( $_GET['page'] ) && self::SLUG === $_GET['page'] ) {
			wp_safe_redirect( self::url() );
			exit;
		}
	}

	/**
	 * Adds an "Open" link to the plugin's row on the Plugins screen.
	 *
	 * @param array<int|string, string> $links Existing action links.
	 * @return array<int|string, string>
	 */
	public function action_links( array $links ): array {
		if ( current_user_can( self::CAPABILITY ) ) {
			array_unshift( $links, '<a href="' . esc_url( self::url() ) . '">' . esc_html__( 'Open', 'perfloom' ) . '</a>' );
		}
		return $links;
	}

	/**
	 * Adds a donation link under the plugin's description on the Plugins screen.
	 *
	 * @param array<int|string, string> $meta Existing row meta links.
	 * @param string                    $file Plugin file of the row being rendered.
	 * @return array<int|string, string>
	 */
	public function row_meta( array $meta, string $file ): array {
		if ( plugin_basename( PLUGIN_FILE ) === $file ) {
			$meta[] = self::donate_link( __( 'Donate', 'perfloom' ) );
		}
		return $meta;
	}

	/**
	 * A link to the donation page that opens in a new tab.
	 *
	 * @param string $label     Visible link text.
	 * @param string $css_class Optional class list for the link.
	 */
	private static function donate_link( string $label, string $css_class = '' ): string {
		$class_attr = '' === $css_class ? '' : ' class="' . esc_attr( $css_class ) . '"';
		return '<a href="' . esc_url( DONATE_URL ) . '"' . $class_attr . ' target="_blank" rel="noopener noreferrer">' . esc_html( $label )
			. '<span class="screen-reader-text"> ' . esc_html__( '(opens in a new tab)', 'perfloom' ) . '</span></a>';
	}

	/**
	 * Tab labels by slug.
	 *
	 * @return array<string, string>
	 */
	private static function tab_labels(): array {
		return array(
			'audit'   => __( 'Audit', 'perfloom' ),
			'history' => __( 'History', 'perfloom' ),
			'stack'   => __( 'Site stack', 'perfloom' ),
			'privacy' => __( 'Data & privacy', 'perfloom' ),
		);
	}

	/**
	 * The tab named in the address, or the first one. The script switches
	 * tabs without a reload; the address keeps a reload or a shared link on
	 * the same tab.
	 */
	private static function current_tab(): string {
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- read-only: only picks the tab shown first.
		$tab = isset( $_GET['tab'] ) ? sanitize_key( wp_unslash( $_GET['tab'] ) ) : '';
		return in_array( $tab, self::TABS, true ) ? $tab : self::TABS[0];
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
		$current   = self::current_tab();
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
			<hr class="wp-header-end">
			<p class="perfloom-tagline"><?php esc_html_e( 'Speed audit and step-by-step advice for the theme, page builder and plugins this site actually uses.', 'perfloom' ); ?></p>
			<noscript><div class="notice notice-error inline"><p><?php esc_html_e( 'Audits need JavaScript in this browser.', 'perfloom' ); ?></p></div></noscript>

			<nav class="nav-tab-wrapper perfloom-tabs" aria-label="<?php esc_attr_e( 'Perfloom sections', 'perfloom' ); ?>">
				<?php foreach ( self::tab_labels() as $tab => $label ) : ?>
					<a href="<?php echo esc_url( self::url( $tab ) ); ?>" class="nav-tab<?php echo $tab === $current ? ' nav-tab-active' : ''; ?>" data-tab="<?php echo esc_attr( $tab ); ?>"<?php echo $tab === $current ? ' aria-current="page"' : ''; ?>><?php echo esc_html( $label ); ?></a>
				<?php endforeach; ?>
			</nav>

			<?php $this->open_panel( 'audit', $current ); ?>
				<?php $this->render_opt_in( $consented ); ?>
				<?php $this->render_audit_panel( $consented ); ?>
			</div>

			<?php $this->open_panel( 'history', $current ); ?>
				<div class="perfloom-history"></div>
			</div>

			<?php $this->open_panel( 'stack', $current ); ?>
				<div class="perfloom-card perfloom-stack">
					<?php $this->render_snapshot( $snapshot ); ?>
				</div>
			</div>

			<?php $this->open_panel( 'privacy', $current ); ?>
				<div class="perfloom-card perfloom-privacy">
					<h2><?php esc_html_e( 'What an audit sends', 'perfloom' ); ?></h2>
					<p><?php esc_html_e( 'Each audit sends the same description of this site that you agreed to before the first audit. Nothing else leaves the site.', 'perfloom' ); ?></p>
					<?php $this->render_disclosure( true ); ?>
					<p>
						<a href="https://perfloom.com/privacy" target="_blank" rel="noopener noreferrer"><?php esc_html_e( 'Privacy policy', 'perfloom' ); ?><span class="screen-reader-text"> <?php esc_html_e( '(opens in a new tab)', 'perfloom' ); ?></span></a>
					</p>
				</div>
			</div>

			<div class="perfloom-donate">
				<span class="perfloom-donate-icon dashicons dashicons-coffee" aria-hidden="true"></span>
				<div class="perfloom-donate-text">
					<h2><?php esc_html_e( 'Perfloom is free, with no paid version', 'perfloom' ); ?></h2>
					<p><?php esc_html_e( 'No locked features and no upsells. If the advice saved you time or a client invoice, a donation towards the server keeps the knowledge base growing.', 'perfloom' ); ?></p>
				</div>
				<?php echo self::donate_link( __( 'Support Perfloom', 'perfloom' ), 'button button-primary perfloom-donate-button' ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- built from escaped parts in donate_link(). ?>
			</div>
		</div>
		<?php
	}

	/**
	 * Opens a tab's panel; the template closes the div. Panels other than the
	 * current one start hidden.
	 *
	 * @param string $tab     Tab slug.
	 * @param string $current The tab shown first.
	 */
	private function open_panel( string $tab, string $current ): void {
		printf(
			'<div class="perfloom-panel" id="%s" data-tab="%s"%s>',
			esc_attr( 'perfloom-panel-' . $tab ),
			esc_attr( $tab ),
			$tab === $current ? '' : ' hidden'
		);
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
			<?php $this->render_disclosure( false ); ?>
			<p>
				<button type="button" class="button button-primary perfloom-agree"><?php esc_html_e( 'Agree and run first audit', 'perfloom' ); ?></button>
			</p>
		</div>
		<?php
	}

	/**
	 * Who receives what, and the field-by-field list. The opt-in shows it
	 * before the first audit, the Data & privacy tab at any time.
	 *
	 * @param bool $open Whether the field list starts expanded.
	 */
	private function render_disclosure( bool $open ): void {
		?>
		<ul class="perfloom-recipients">
			<li><strong><?php esc_html_e( 'Perfloom service (api.perfloom.com):', 'perfloom' ); ?></strong> <?php esc_html_e( 'this site\'s address and the technical list below.', 'perfloom' ); ?></li>
			<li><strong><?php esc_html_e( 'Google PageSpeed Insights:', 'perfloom' ); ?></strong> <?php esc_html_e( 'only the site address, sent by the Perfloom service; Google loads the public home page to measure it.', 'perfloom' ); ?></li>
			<li><strong><?php esc_html_e( 'The AI model that ranks the advice:', 'perfloom' ); ?></strong> <?php esc_html_e( 'the technical list without the site address, with versions shortened and speed numbers as ratings only.', 'perfloom' ); ?></li>
			<li><strong><?php esc_html_e( 'Never sent:', 'perfloom' ); ?></strong> <?php esc_html_e( 'posts, pages, users, e-mail addresses, the site title, passwords, licence keys or visitor data. Custom theme and plugin names are hidden.', 'perfloom' ); ?></li>
		</ul>
		<details class="perfloom-fields"<?php echo $open ? ' open' : ''; ?>>
			<summary><?php esc_html_e( 'The technical list, field by field', 'perfloom' ); ?></summary>
			<table class="widefat striped">
				<tbody>
					<?php foreach ( Payload::fields() as $path => $description ) : ?>
						<tr><td><code><?php echo esc_html( $path ); ?></code></td><td><?php echo esc_html( $description ); ?></td></tr>
					<?php endforeach; ?>
				</tbody>
			</table>
		</details>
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

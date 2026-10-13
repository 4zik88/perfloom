<?php
/**
 * The last audits, kept on the site.
 *
 * @package Perfloom
 */

namespace Perfloom\Audit;

use Perfloom\Settings;

defined( 'ABSPATH' ) || exit;

/**
 * The last 10 audits in `{$wpdb->prefix}perfloom_audits` (ARCHITECTURE.md §3):
 * status, the API's result and this site's votes, so the page can show the
 * last result when the API is unreachable. The table is created on first use
 * and dropped on uninstall.
 */
final class History {

	/**
	 * Audits kept.
	 */
	public const KEEP = 10;

	/**
	 * Bump when the table changes; dbDelta applies the difference.
	 */
	private const DB_VERSION = 1;

	/**
	 * Statuses after which an audit no longer changes.
	 */
	public const FINAL_STATUSES = array( 'done', 'degraded', 'failed' );

	/**
	 * Whether this request already checked the table.
	 *
	 * @var bool
	 */
	private static bool $ready = false;

	/**
	 * Table name with the site's prefix.
	 */
	public static function table(): string {
		global $wpdb;
		return $wpdb->prefix . 'perfloom_audits';
	}

	/**
	 * Creates or upgrades the table when its version is behind.
	 */
	public static function install(): void {
		if ( self::$ready ) {
			return;
		}
		if ( self::DB_VERSION !== Settings::get( 'db_version' ) ) {
			global $wpdb;
			require_once ABSPATH . 'wp-admin/includes/upgrade.php';
			$table   = self::table();
			$charset = $wpdb->get_charset_collate();
			dbDelta(
				"CREATE TABLE {$table} (
				id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
				audit_id char(36) NOT NULL,
				status varchar(16) NOT NULL,
				fresh tinyint(1) NOT NULL DEFAULT 0,
				created_at datetime NOT NULL,
				finished_at datetime NULL,
				error varchar(64) NULL,
				result longtext NULL,
				votes text NULL,
				PRIMARY KEY  (id),
				UNIQUE KEY audit_id (audit_id)
				) {$charset};"
			);
			Settings::set( array( 'db_version' => self::DB_VERSION ) );
		}
		self::$ready = true;
	}

	/**
	 * Drops the table (uninstall).
	 */
	public static function drop(): void {
		global $wpdb;
		$wpdb->query( 'DROP TABLE IF EXISTS ' . self::table() ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.DirectDatabaseQuery.SchemaChange, WordPress.DB.PreparedSQL.NotPrepared -- our own table name.
		self::$ready = false;
	}

	/**
	 * Records a queued audit and keeps only the newest KEEP.
	 *
	 * @param string $audit_id API audit id.
	 * @param bool   $fresh    Re-check after a fix.
	 */
	public static function add( string $audit_id, bool $fresh ): void {
		global $wpdb;
		self::install();
		$wpdb->insert( // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- our own table.
			self::table(),
			array(
				'audit_id'   => $audit_id,
				'status'     => 'queued',
				'fresh'      => $fresh ? 1 : 0,
				'created_at' => gmdate( 'Y-m-d H:i:s' ),
			),
			array( '%s', '%s', '%d', '%s' )
		);

		$table = self::table();
		$keep  = $wpdb->get_col( $wpdb->prepare( "SELECT id FROM {$table} ORDER BY id DESC LIMIT %d", self::KEEP ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- our own table.
		if ( count( $keep ) === self::KEEP ) {
			$wpdb->query( $wpdb->prepare( "DELETE FROM {$table} WHERE id < %d", min( array_map( 'intval', $keep ) ) ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- our own table.
		}
	}

	/**
	 * Stores what a poll returned.
	 *
	 * @param string                    $audit_id API audit id.
	 * @param string                    $status   API status.
	 * @param array<string, mixed>|null $result   API result, once there is one.
	 * @param string|null               $error    API error code of a failed audit.
	 */
	public static function update( string $audit_id, string $status, ?array $result, ?string $error ): void {
		global $wpdb;
		self::install();
		$final = in_array( $status, self::FINAL_STATUSES, true );
		$wpdb->update( // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- our own table.
			self::table(),
			array(
				'status'      => substr( $status, 0, 16 ),
				'finished_at' => $final ? gmdate( 'Y-m-d H:i:s' ) : null,
				'error'       => null === $error ? null : substr( $error, 0, 64 ),
				'result'      => null === $result ? null : wp_json_encode( $result ),
			),
			array( 'audit_id' => $audit_id )
		);
	}

	/**
	 * Remembers this site's vote on one recommendation.
	 *
	 * @param string $audit_id          API audit id.
	 * @param string $recommendation_id Knowledge-base rule id.
	 * @param string $vote              "up" or "down".
	 */
	public static function vote( string $audit_id, string $recommendation_id, string $vote ): void {
		global $wpdb;
		$entry = self::find( $audit_id );
		if ( null === $entry ) {
			return;
		}
		$votes                       = $entry['votes'];
		$votes[ $recommendation_id ] = $vote;
		$wpdb->update( // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- our own table.
			self::table(),
			array( 'votes' => wp_json_encode( $votes ) ),
			array( 'audit_id' => $audit_id )
		);
	}

	/**
	 * One audit, or null.
	 *
	 * @param string $audit_id API audit id.
	 * @return array{audit_id: string, status: string, fresh: bool, created_at: string, finished_at: string|null, error: string|null, result: array<string, mixed>|null, votes: array<string, string>}|null
	 */
	public static function find( string $audit_id ): ?array {
		global $wpdb;
		self::install();
		$table = self::table();
		$row   = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$table} WHERE audit_id = %s", $audit_id ), ARRAY_A ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- our own table.
		return is_array( $row ) ? self::entry( $row ) : null;
	}

	/**
	 * The kept audits, newest first.
	 *
	 * @return list<array{audit_id: string, status: string, fresh: bool, created_at: string, finished_at: string|null, error: string|null, result: array<string, mixed>|null, votes: array<string, string>}>
	 */
	public static function latest(): array {
		global $wpdb;
		self::install();
		$table = self::table();
		$rows  = $wpdb->get_results( $wpdb->prepare( "SELECT * FROM {$table} ORDER BY id DESC LIMIT %d", self::KEEP ), ARRAY_A ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- our own table.
		return array_map( array( self::class, 'entry' ), is_array( $rows ) ? $rows : array() );
	}

	/**
	 * A row as the REST routes return it; times in ISO 8601 UTC.
	 *
	 * @param array<string, mixed> $row Database row.
	 * @return array{audit_id: string, status: string, fresh: bool, created_at: string, finished_at: string|null, error: string|null, result: array<string, mixed>|null, votes: array<string, string>}
	 */
	private static function entry( array $row ): array {
		$iso    = static fn( mixed $time ): ?string => is_string( $time ) && '' !== $time ? str_replace( ' ', 'T', $time ) . 'Z' : null;
		$result = is_string( $row['result'] ?? null ) ? json_decode( $row['result'], true ) : null;
		$votes  = is_string( $row['votes'] ?? null ) ? json_decode( $row['votes'], true ) : null;
		return array(
			'audit_id'    => (string) $row['audit_id'],
			'status'      => (string) $row['status'],
			'fresh'       => '1' === (string) $row['fresh'],
			'created_at'  => (string) $iso( $row['created_at'] ),
			'finished_at' => $iso( $row['finished_at'] ?? null ),
			'error'       => is_string( $row['error'] ?? null ) ? $row['error'] : null,
			'result'      => is_array( $result ) ? $result : null,
			'votes'       => is_array( $votes ) ? array_filter( $votes, 'is_string' ) : array(),
		);
	}
}

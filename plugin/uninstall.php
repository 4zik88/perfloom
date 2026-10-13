<?php
/**
 * Removes all plugin data on uninstall.
 *
 * @package Perfloom
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

global $wpdb;
$wpdb->query( "DROP TABLE IF EXISTS {$wpdb->prefix}perfloom_audits" ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.DirectDatabaseQuery.SchemaChange -- the plugin's own history table.
delete_option( 'perfloom_settings' );
delete_transient( 'perfloom_home_page' );

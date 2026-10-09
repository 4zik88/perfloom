<?php
/**
 * Removes all plugin data on uninstall.
 *
 * @package Perfloom
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

delete_option( 'perfloom_settings' );
delete_transient( 'perfloom_home_page' );

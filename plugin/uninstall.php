<?php
/**
 * Removes all plugin data on uninstall.
 *
 * @package Stackbeam
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

delete_option( 'stackbeam_settings' );

<?php
/**
 * Plugin Name:       Perfloom
 * Plugin URI:        https://perfloom.com
 * Description:       Stack-aware WordPress performance audits: detects your theme, page builder, cache and optimisation plugins and explains what to change.
 * Version:           0.0.1
 * Requires at least: 6.6
 * Requires PHP:      8.1
 * Author:            Viacheslav Tykhenkyi
 * Author URI:        https://perfloom.com
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       perfloom
 * Domain Path:       /languages
 *
 * @package Perfloom
 */

namespace Perfloom;

defined( 'ABSPATH' ) || exit;

const VERSION     = '0.0.1';
const PLUGIN_FILE = __FILE__;
const DONATE_URL  = 'https://send.monobank.ua/jar/6TzE22DVW1';

require_once __DIR__ . '/includes/Autoloader.php';
Autoloader::register( __DIR__ . '/includes' );

add_action( 'plugins_loaded', array( new Plugin(), 'register_hooks' ) );

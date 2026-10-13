<?php
/**
 * Older blog: Astra + Classic Editor + W3 Total Cache + WP Super Cache (two page caches).
 *
 * @package Perfloom
 */

return array(
	'theme'     => array(
		'slug'    => 'astra',
		'name'    => 'Astra',
		'version' => '4.11.10',
	),
	'plugins'   => array(
		array( 'classic-editor/classic-editor.php', 'Classic Editor', '1.6.7' ),
		array( 'w3-total-cache/w3-total-cache.php', 'W3 Total Cache', '2.8.13' ),
		array( 'wp-super-cache/wp-cache.php', 'WP Super Cache', '3.0.1' ),
		array( 'hello.php', 'Hello Dolly', '1.7.2' ),
	),
	'w3tc'      => array(
		'pgcache.enabled'   => true,
		'minify.enabled'    => false,
		'minify.css.enable' => true,
		'minify.js.enable'  => true,
		'lazyload.enabled'  => false,
	),
	'directory' => array(
		'plugins' => array( 'classic-editor', 'w3-total-cache', 'wp-super-cache', 'hello' ),
		'themes'  => array( 'astra' ),
	),
);

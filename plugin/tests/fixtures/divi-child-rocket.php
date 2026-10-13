<?php
/**
 * Agency brochure site: Divi child theme + WP Rocket + Autoptimize on nginx.
 *
 * @package Perfloom
 */

return array(
	'theme'        => array(
		'slug'    => 'divi-child',
		'name'    => 'Divi Child',
		'version' => '1.0.0',
	),
	'parent_theme' => array(
		'slug'    => 'Divi',
		'name'    => 'Divi',
		'version' => '4.27.4',
	),
	'plugins'      => array(
		array( 'wp-rocket/wp-rocket.php', 'WP Rocket', '3.19.4' ),
		array( 'autoptimize/autoptimize.php', 'Autoptimize', '3.1.13' ),
		array( 'contact-form-7/wp-contact-form-7.php', 'Contact Form 7', '6.1.1' ),
	),
	'php'          => '8.1.33',
	'wp'           => '6.7.2',
	'server'       => 'nginx/1.27.4',
	'options'      => array(
		'wp_rocket_settings' => array(
			'minify_css'            => 1,
			'minify_js'             => 0,
			'minify_concatenate_js' => 0,
			'defer_all_js'          => 1,
			'delay_js'              => 1,
			'remove_unused_css'     => 0,
			'lazyload'              => 1,
			'cache_mobile'          => 1,
			'consumer_key'          => 'abc123secret',
			'cdn_cnames'            => array( 'cdn.acme-dental.example' ),
		),
	),
	'directory'    => array(
		'plugins' => array( 'autoptimize', 'contact-form-7' ),
		'themes'  => array(),
	),
);

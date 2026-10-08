<?php
/**
 * Agency brochure site: Divi child theme + WP Rocket + Autoptimize on nginx.
 *
 * @package Stackbeam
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
);

<?php
/**
 * Performance-minded build: Bricks theme + FlyingPress + Perfmatters on Apache.
 *
 * @package Perfloom
 */

return array(
	'theme'     => array(
		'slug'    => 'bricks',
		'name'    => 'Bricks',
		'version' => '2.0.2',
	),
	'plugins'   => array(
		array( 'flying-press/flying-press.php', 'FlyingPress', '5.1.2' ),
		array( 'perfmatters/perfmatters.php', 'Perfmatters', '2.4.9' ),
		array( 'shortpixel-image-optimiser/wp-shortpixel.php', 'ShortPixel Image Optimizer', '6.3.4' ),
	),
	'server'    => 'Apache/2.4.62 (Debian)',
	'directory' => array(
		'plugins' => array( 'shortpixel-image-optimiser' ),
		'themes'  => array(),
	),
);

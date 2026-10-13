<?php
/**
 * Fresh install: block theme, no builder, no cache plugin.
 *
 * @package Perfloom
 */

return array(
	'theme'     => array(
		'slug'        => 'twentytwentyfive',
		'name'        => 'Twenty Twenty-Five',
		'version'     => '1.3',
		'block_theme' => true,
	),
	'server'    => '',
	'directory' => array(
		'plugins' => array(),
		'themes'  => array( 'twentytwentyfive' ),
	),
);

<?php
/**
 * Typical WooCommerce shop: Hello Elementor + Elementor Pro + LiteSpeed Cache on a LiteSpeed host.
 *
 * @package Perfloom
 */

return array(
	'theme'        => array(
		'slug'    => 'hello-elementor',
		'name'    => 'Hello Elementor',
		'version' => '3.4.4',
	),
	'plugins'      => array(
		array( 'woocommerce/woocommerce.php', 'WooCommerce', '10.2.1' ),
		array( 'elementor/elementor.php', 'Elementor', '3.32.2' ),
		array( 'elementor-pro/elementor-pro.php', 'Elementor Pro', '3.32.1' ),
		array( 'litespeed-cache/litespeed-cache.php', 'LiteSpeed Cache', '7.5.0.1' ),
		array( 'wordpress-seo/wp-seo.php', 'Yoast SEO', '26.1' ),
	),
	'php'          => '8.2.29',
	'wp'           => '6.8.3',
	'server'       => 'LiteSpeed',
	'object_cache' => true,
	'options'      => array(
		'litespeed.conf.cache'         => '1',
		'litespeed.conf.optm-css_min'  => '1',
		'litespeed.conf.optm-css_comb' => '',
		'litespeed.conf.optm-js_min'   => '',
		'litespeed.conf.optm-js_comb'  => '',
		'litespeed.conf.optm-js_defer' => 2,
		'litespeed.conf.optm-ucss'     => '',
		'litespeed.conf.media-lazy'    => '1',
		'litespeed.conf.img_optm-auto' => '',
		'litespeed.conf.img_optm-webp' => 0,
	),
	'directory'    => array(
		'plugins' => array( 'woocommerce', 'elementor', 'litespeed-cache', 'wordpress-seo' ),
		'themes'  => array( 'hello-elementor' ),
	),
);

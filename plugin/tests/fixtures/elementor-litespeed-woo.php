<?php
/**
 * Typical WooCommerce shop: Hello Elementor + Elementor Pro + LiteSpeed Cache on a LiteSpeed host.
 *
 * @package Stackbeam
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
);

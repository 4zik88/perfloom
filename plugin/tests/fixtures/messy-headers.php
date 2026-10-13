<?php
/**
 * Headers as real sites write them: a custom child theme with a capitalised
 * folder, free-text versions, a plugin folder with a space, a long server
 * product name. The payload must still pass the API's schema and hide the
 * client's own names.
 *
 * @package Perfloom
 */

return array(
	'theme'        => array(
		'slug'    => 'Acme-Dental-Child',
		'name'    => 'Acme Dental Child',
		'version' => '1.0 beta',
	),
	'parent_theme' => array(
		'slug'    => 'Astra',
		'name'    => 'Astra',
		'version' => ' 4.11.1 ',
	),
	'plugins'      => array(
		array( 'Acme-Site-Functions/acme-site-functions.php', 'Acme Site Functions', '1.0 beta' ),
		array( 'my plugin/main.php', 'My Plugin', '2' ),
		array( 'contact-form-7/wp-contact-form-7.php', 'Contact Form 7', '6.1 (beta)' ),
		array( 'hello.php', 'Hello Dolly', '1.7.2' ),
	),
	'php'          => '8.3.6',
	'wp'           => '6.9-RC2',
	'server'       => 'Exceptionally-Long-Web-Server-Product-Name-Shipped-By-A-Hosting-Control-Panel/2.4.62 (Unix)',
	'directory'    => array(
		'plugins' => array( 'contact-form-7', 'hello' ),
		'themes'  => array( 'astra' ),
	),
);

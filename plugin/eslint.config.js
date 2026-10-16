/**
 * WordPress JavaScript coding standards for the plugin's admin script.
 * Plain browser JS, no build step (ADR-010).
 */
const wordpress = require( '@wordpress/eslint-plugin' );

module.exports = [
	{ ignores: [ 'node_modules/**', 'vendor/**' ] },
	...wordpress.configs[ 'recommended-with-formatting' ],
	{
		files: [ 'assets/**/*.js' ],
		languageOptions: {
			sourceType: 'script',
			globals: { window: 'readonly', document: 'readonly' },
		},
	},
];

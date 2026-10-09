<?php
/**
 * Turns a home-page HTTP response into a HomePage.
 *
 * @package Perfloom
 */

namespace Perfloom\Detector;

defined( 'ABSPATH' ) || exit;

/**
 * Pure parsing: no requests, no WordPress calls. Counts what PageSpeed
 * Insights would also see, but only as numbers (PSI stays the real lab source).
 */
final class HomePageParser {

	/**
	 * Script types that are JavaScript. Anything else (ld+json, templates) is data.
	 */
	private const JS_TYPES = array( '', 'text/javascript', 'application/javascript', 'module', 'text/ecmascript', 'application/ecmascript' );

	/**
	 * Parses a response.
	 *
	 * @param int                  $status       HTTP status.
	 * @param string               $content_type Content-Type header value.
	 * @param array<string, mixed> $headers      Response headers (any case); only CDN_HEADERS are kept.
	 * @param string               $body         Response body.
	 */
	public static function parse( int $status, string $content_type, array $headers, string $body ): HomePage {
		$kept = self::cdn_headers( $headers );

		if ( $status < 200 || $status >= 300 ) {
			return HomePage::failed( 'http_' . $status, $status, $kept );
		}
		if ( '' !== $content_type && false === stripos( $content_type, 'html' ) ) {
			return HomePage::failed( 'not_html', $status, $kept );
		}
		if ( '' === trim( $body ) ) {
			return HomePage::failed( 'empty_body', $status, $kept );
		}
		if ( ! class_exists( \DOMDocument::class ) ) {
			return HomePage::failed( 'no_dom_extension', $status, $kept );
		}

		$dom      = new \DOMDocument();
		$previous = libxml_use_internal_errors( true );
		// The XML declaration makes libxml read the body as UTF-8 instead of Latin-1.
		$dom->loadHTML( '<?xml encoding="utf-8" ?>' . $body, LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING );
		libxml_clear_errors();
		libxml_use_internal_errors( $previous );

		$scripts        = 0;
		$inline_scripts = 0;
		foreach ( $dom->getElementsByTagName( 'script' ) as $script ) {
			if ( '' !== trim( $script->getAttribute( 'src' ) ) ) {
				++$scripts;
			} elseif ( in_array( strtolower( trim( $script->getAttribute( 'type' ) ) ), self::JS_TYPES, true ) ) {
				++$inline_scripts;
			}
		}

		$styles = 0;
		foreach ( $dom->getElementsByTagName( 'link' ) as $link ) {
			$rel = preg_split( '/\s+/', strtolower( trim( $link->getAttribute( 'rel' ) ) ) );
			if ( is_array( $rel ) && in_array( 'stylesheet', $rel, true ) && '' !== trim( $link->getAttribute( 'href' ) ) ) {
				++$styles;
			}
		}

		return new HomePage(
			true,
			null,
			$status,
			(int) ceil( strlen( $body ) / 1024 ),
			$dom->getElementsByTagName( '*' )->length,
			$scripts,
			$inline_scripts,
			$styles,
			$dom->getElementsByTagName( 'style' )->length,
			$kept
		);
	}

	/**
	 * Keeps only the CDN-relevant headers, with lower-case names and string values.
	 *
	 * @param array<string, mixed> $headers Response headers.
	 * @return array<string, string>
	 */
	private static function cdn_headers( array $headers ): array {
		$kept = array();
		foreach ( $headers as $name => $value ) {
			$name = strtolower( (string) $name );
			if ( ! in_array( $name, HomePage::CDN_HEADERS, true ) ) {
				continue;
			}
			if ( is_array( $value ) ) {
				$value = implode( ', ', array_filter( $value, 'is_string' ) );
			}
			if ( is_string( $value ) ) {
				$kept[ $name ] = $value;
			}
		}
		ksort( $kept );
		return $kept;
	}
}

<?php
/**
 * What one server-side fetch of the home page revealed.
 *
 * @package Perfloom
 */

namespace Perfloom\Detector;

defined( 'ABSPATH' ) || exit;

/**
 * Counts from the home page and the few response headers the CDN detector
 * needs. Only the counts are serialised; headers stay on the site (ADR-011).
 */
final class HomePage {

	/**
	 * Response headers kept for CDN detection (lower-case). Everything else is dropped.
	 */
	public const CDN_HEADERS = array( 'server', 'cf-ray', 'cdn-pullzone', 'x-qc-pop', 'x-qc-cache' );

	/**
	 * Constructor.
	 *
	 * @param bool                  $fetched        Whether the HTML was fetched and parsed.
	 * @param string|null           $error          Short error code when not fetched, e.g. "timeout", "http_403".
	 * @param int                   $status         HTTP status (0 when no response).
	 * @param int                   $html_kb        HTML size in KB, rounded up.
	 * @param int                   $dom_nodes      Number of elements.
	 * @param int                   $scripts        External scripts, including delayed ones.
	 * @param int                   $delayed_scripts External scripts delayed until interaction (LiteSpeed / WP Rocket data-src).
	 * @param int                   $inline_scripts Inline JavaScript blocks.
	 * @param int                   $styles         External stylesheets.
	 * @param int                   $inline_styles  Inline <style> blocks.
	 * @param array<string, string> $headers        CDN-relevant response headers, see CDN_HEADERS.
	 */
	public function __construct(
		public readonly bool $fetched,
		public readonly ?string $error = null,
		public readonly int $status = 0,
		public readonly int $html_kb = 0,
		public readonly int $dom_nodes = 0,
		public readonly int $scripts = 0,
		public readonly int $delayed_scripts = 0,
		public readonly int $inline_scripts = 0,
		public readonly int $styles = 0,
		public readonly int $inline_styles = 0,
		public readonly array $headers = array(),
	) {}

	/**
	 * A page that could not be fetched or parsed.
	 *
	 * @param string                $error   Short error code.
	 * @param int                   $status  HTTP status, if any.
	 * @param array<string, string> $headers CDN-relevant response headers, if any.
	 */
	public static function failed( string $error, int $status = 0, array $headers = array() ): self {
		return new self( false, $error, $status, 0, 0, 0, 0, 0, 0, 0, $headers );
	}

	/**
	 * Serialisable form for the snapshot. Keys are part of the snapshot schema.
	 *
	 * @return array<string, bool|int|string>
	 */
	public function to_array(): array {
		if ( ! $this->fetched ) {
			return array(
				'fetched' => false,
				'error'   => (string) $this->error,
			);
		}
		return array(
			'fetched'         => true,
			'status'          => $this->status,
			'html_kb'         => $this->html_kb,
			'dom_nodes'       => $this->dom_nodes,
			'scripts'         => $this->scripts,
			'delayed_scripts' => $this->delayed_scripts,
			'inline_scripts'  => $this->inline_scripts,
			'styles'          => $this->styles,
			'inline_styles'   => $this->inline_styles,
		);
	}

	/**
	 * Form stored in the transient: counts plus the CDN headers, never the HTML.
	 *
	 * @return array<string, mixed>
	 */
	public function to_cache(): array {
		return array(
			'fetched'         => $this->fetched,
			'error'           => $this->error,
			'status'          => $this->status,
			'html_kb'         => $this->html_kb,
			'dom_nodes'       => $this->dom_nodes,
			'scripts'         => $this->scripts,
			'delayed_scripts' => $this->delayed_scripts,
			'inline_scripts'  => $this->inline_scripts,
			'styles'          => $this->styles,
			'inline_styles'   => $this->inline_styles,
			'headers'         => $this->headers,
		);
	}

	/**
	 * Rebuilds a page from the transient, or null when the stored value is not usable.
	 *
	 * @param mixed $data Value read from the transient.
	 */
	public static function from_cache( mixed $data ): ?self {
		if ( ! is_array( $data ) || ! is_bool( $data['fetched'] ?? null ) || ! is_array( $data['headers'] ?? null ) ) {
			return null;
		}
		$ints = array();
		foreach ( array( 'status', 'html_kb', 'dom_nodes', 'scripts', 'delayed_scripts', 'inline_scripts', 'styles', 'inline_styles' ) as $key ) {
			if ( ! is_int( $data[ $key ] ?? null ) ) {
				return null;
			}
			$ints[ $key ] = $data[ $key ];
		}
		$headers = array();
		foreach ( $data['headers'] as $name => $value ) {
			if ( in_array( $name, self::CDN_HEADERS, true ) && is_string( $value ) ) {
				$headers[ $name ] = $value;
			}
		}
		$error = $data['error'] ?? null;

		return new self(
			$data['fetched'],
			is_string( $error ) ? $error : null,
			$ints['status'],
			$ints['html_kb'],
			$ints['dom_nodes'],
			$ints['scripts'],
			$ints['delayed_scripts'],
			$ints['inline_scripts'],
			$ints['styles'],
			$ints['inline_styles'],
			$headers
		);
	}
}

<?php
/**
 * One answer from the Perfloom API.
 *
 * @package Perfloom
 */

namespace Perfloom\Api;

defined( 'ABSPATH' ) || exit;

/**
 * Status and decoded body of an API call. Status 0 means no answer at all
 * (network error, time-out, DNS): the API is unreachable, and WordPress's
 * reason is kept so the admin can see why.
 */
final class Response {

	/**
	 * Constructor.
	 *
	 * @param int                  $status      HTTP status, or 0 without an answer.
	 * @param array<string, mixed> $body        Decoded JSON body; empty when there was none.
	 * @param int|null             $retry_after Seconds from the Retry-After header, if any.
	 * @param string|null          $transport   Why there was no answer, as WordPress reports it
	 *                                          (e.g. "cURL error 28: Operation timed out").
	 * @param string|null          $transport_code WordPress's error code for it (e.g. http_request_failed).
	 */
	public function __construct(
		public readonly int $status,
		public readonly array $body = array(),
		public readonly ?int $retry_after = null,
		public readonly ?string $transport = null,
		public readonly ?string $transport_code = null,
	) {}

	/**
	 * A 2xx answer.
	 */
	public function ok(): bool {
		return $this->status >= 200 && $this->status < 300;
	}

	/**
	 * No answer at all.
	 */
	public function unreachable(): bool {
		return 0 === $this->status;
	}

	/**
	 * The API's short error code (`daily_limit`, `unauthorized`…), if any.
	 */
	public function error(): ?string {
		$error = $this->body['error'] ?? null;
		return is_string( $error ) ? $error : null;
	}
}

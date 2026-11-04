<?php
/**
 * Translated strings for the admin script.
 *
 * @package Perfloom
 */

namespace Perfloom\Admin;

defined( 'ABSPATH' ) || exit;

/**
 * Everything admin.js shows, translated in PHP and handed over with
 * wp_localize_script (no build step, so no JSON translation files). `%s`
 * and `%d` are filled in by the script.
 */
final class Strings {

	/**
	 * All strings, by key.
	 *
	 * @return array<string, string>
	 */
	public static function all(): array {
		return array(
			'starting'          => __( 'Starting the audit…', 'perfloom' ),
			'queued'            => __( 'Waiting for a free slot…', 'perfloom' ),
			'running'           => __( 'Measuring with Google PageSpeed and writing recommendations. This usually takes one to three minutes; you can leave this page and come back.', 'perfloom' ),
			'slow'              => __( 'The audit is taking longer than usual. It keeps running on the Perfloom service; reload this page in a few minutes.', 'perfloom' ),
			'requestFailed'     => __( 'The request failed. Reload the page and try again.', 'perfloom' ),
			/* translators: %s: a duration such as "about 3 hours". */
			'retryIn'           => __( 'The next audit is possible in %s.', 'perfloom' ),
			/* translators: %s: the connection error, as WordPress or the service reported it. */
			'details'           => __( 'Details: %s', 'perfloom' ),
			/* translators: %d: number of hours. */
			'hours'             => __( 'about %d h', 'perfloom' ),
			/* translators: %d: number of minutes. */
			'minutes'           => __( 'about %d min', 'perfloom' ),
			/* translators: %s: date and time of the audit. */
			'resultTitle'       => __( 'Audit of %s', 'perfloom' ),
			'freshBadge'        => __( 'Re-check after a fix', 'perfloom' ),
			/* translators: %s: short error code. */
			'failed'            => __( 'This audit could not be completed (%s). It does not count toward the daily limit; try again later.', 'perfloom' ),
			'rulesOnly'         => __( 'The AI ranking was unavailable this time, so the recommendations are in the knowledge base\'s order and their explanations are general.', 'perfloom' ),
			'localMode'         => __( 'This site\'s address cannot be reached from the internet (a local or private address), so Google PageSpeed cannot measure it. The recommendations are based on the detected setup only.', 'perfloom' ),
			'notConfigured'     => __( 'Speed measurements are unavailable right now; the recommendations are based on the detected setup only.', 'perfloom' ),
			/* translators: %s: date and time of the measurement. */
			'cached'            => __( 'Speed numbers from %s, reused because they are less than 24 hours old. Use "Re-check after a fix" to measure again.', 'perfloom' ),
			/* translators: 1: "Mobile" or "Desktop", 2: short error code. */
			'strategyError'     => __( 'PageSpeed could not measure %1$s (%2$s).', 'perfloom' ),
			'metricsTitle'      => __( 'Core Web Vitals', 'perfloom' ),
			'mobile'            => __( 'Mobile', 'perfloom' ),
			'desktop'           => __( 'Desktop', 'perfloom' ),
			'lcp'               => __( 'Largest Contentful Paint (LCP)', 'perfloom' ),
			'inp'               => __( 'Interaction to Next Paint (INP)', 'perfloom' ),
			'tbt'               => __( 'Total Blocking Time (lab stand-in for INP)', 'perfloom' ),
			'cls'               => __( 'Cumulative Layout Shift (CLS)', 'perfloom' ),
			'score'             => __( 'PageSpeed performance score', 'perfloom' ),
			'scoreShort'        => __( 'PageSpeed score', 'perfloom' ),
			'fieldNote'         => __( 'Core Web Vitals from real visitors over the last 28 days.', 'perfloom' ),
			'labNote'           => __( 'Not enough real-visitor data yet: values from a lab test.', 'perfloom' ),
			'good'              => __( 'Good', 'perfloom' ),
			'needs_improvement' => __( 'Needs improvement', 'perfloom' ),
			'poor'              => __( 'Poor', 'perfloom' ),
			'lab'               => __( 'lab test', 'perfloom' ),
			'summaryTitle'      => __( 'Where to start', 'perfloom' ),
			'recommendations'   => __( 'Recommendations', 'perfloom' ),
			'noRecommendations' => __( 'Nothing in the knowledge base applies to this site right now.', 'perfloom' ),
			'impact_high'       => __( 'High impact', 'perfloom' ),
			'impact_medium'     => __( 'Medium impact', 'perfloom' ),
			'impact_low'        => __( 'Low impact', 'perfloom' ),
			'effort_minutes'    => __( 'Takes minutes', 'perfloom' ),
			'effort_hours'      => __( 'Takes hours', 'perfloom' ),
			'steps'             => __( 'Steps', 'perfloom' ),
			'caveats'           => __( 'Watch out', 'perfloom' ),
			'voteQuestion'      => __( 'Was this useful?', 'perfloom' ),
			'helpful'           => __( 'Helpful', 'perfloom' ),
			'notHelpful'        => __( 'Not helpful', 'perfloom' ),
			'voteThanks'        => __( 'Thanks, noted.', 'perfloom' ),
			'noAudits'          => __( 'No audits yet. Run the first one on the Audit tab.', 'perfloom' ),
			'show'              => __( 'Show', 'perfloom' ),
			'shown'             => __( 'Shown on the Audit tab', 'perfloom' ),
			'date'              => __( 'Date', 'perfloom' ),
			'type'              => __( 'Type', 'perfloom' ),
			'status'            => __( 'Status', 'perfloom' ),
			'typeAudit'         => __( 'Audit', 'perfloom' ),
			'statusQueued'      => __( 'In progress', 'perfloom' ),
			'statusDone'        => __( 'Done', 'perfloom' ),
			'statusDegraded'    => __( 'Done, limited', 'perfloom' ),
			'statusFailed'      => __( 'Failed', 'perfloom' ),
		);
	}
}

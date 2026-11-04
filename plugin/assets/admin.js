/**
 * Perfloom admin page: tabs, opt-in, run, poll, render, vote (ADR-010: plain JS, no build).
 *
 * Talks only to the plugin's own REST routes (perfloom/v1), never to the
 * Perfloom API. Every text from the API is inserted with textContent.
 */
( function() {
	'use strict';

	const config = window.perfloomAdmin;
	const wrap = document.querySelector( '.wrap.perfloom' );
	if ( ! config || ! wrap ) {
		return;
	}

	const S = config.strings;
	const POLL_MS = 3000;
	// The API gives a job 7 minutes; past that the page stops asking.
	const MAX_POLL_MS = 7 * 60 * 1000;
	const FINAL = [ 'done', 'degraded', 'failed' ];

	const optIn = wrap.querySelector( '.perfloom-opt-in' );
	const panel = wrap.querySelector( '.perfloom-audit' );
	const statusArea = wrap.querySelector( '.perfloom-status' );
	const resultArea = wrap.querySelector( '.perfloom-result' );
	const historyArea = wrap.querySelector( '.perfloom-history' );
	const tabs = wrap.querySelectorAll( '.perfloom-tabs .nav-tab' );
	const panels = wrap.querySelectorAll( '.perfloom-panel' );

	let audits = config.state.audits || [];
	let shown = null;
	let pollTimer = null;

	/* Helpers ------------------------------------------------------------ */

	function format( text, ...values ) {
		let next = 0;
		return text.replace( /%(?:(\d)\$)?[sd]/g, ( match, position ) =>
			String( position ? values[ Number( position ) - 1 ] : values[ next++ ] ),
		);
	}

	function el( tag, attributes, children ) {
		const node = document.createElement( tag );
		Object.entries( attributes || {} ).forEach( ( [ name, value ] ) => {
			if ( value === false || value === null || value === undefined ) {
				return;
			}
			if ( name === 'text' ) {
				node.textContent = value;
			} else if ( name === 'class' ) {
				node.className = value;
			} else {
				node.setAttribute( name, value === true ? '' : value );
			}
		} );
		( children || [] ).forEach( ( child ) => {
			if ( child ) {
				node.append( child );
			}
		} );
		return node;
	}

	function notice( type, text ) {
		return el( 'div', { class: 'notice notice-' + type + ' inline' }, [ el( 'p', { text } ) ] );
	}

	function when( iso ) {
		const date = new Date( iso );
		if ( isNaN( date ) ) {
			return iso;
		}
		try {
			return date.toLocaleString( config.locale, { dateStyle: 'medium', timeStyle: 'short' } );
		} catch {
			return date.toLocaleString( undefined, { dateStyle: 'medium', timeStyle: 'short' } );
		}
	}

	function duration( seconds ) {
		return seconds >= 3600
			? format( S.hours, Math.round( seconds / 3600 ) )
			: format( S.minutes, Math.max( 1, Math.ceil( seconds / 60 ) ) );
	}

	function request( method, path, body ) {
		let url = config.root + path;
		// A unique query string keeps page caches that ignore the no-cache
		// headers, or still hold an old answer, from replaying a poll.
		if ( method === 'GET' ) {
			url += ( url.includes( '?' ) ? '&' : '?' ) + '_=' + Date.now();
		}
		return window
			.fetch( url, {
				method,
				credentials: 'same-origin',
				headers: {
					Accept: 'application/json',
					'Content-Type': 'application/json',
					'X-WP-Nonce': config.nonce,
				},
				body: body ? JSON.stringify( body ) : undefined,
			} )
			.catch( () => {
				throw { message: S.requestFailed };
			} )
			.then( ( response ) =>
				response
					.json()
					.catch( () => null )
					.then( ( data ) => {
						if ( ! response.ok ) {
							throw errorFrom( data );
						}
						return data;
					} ),
			);
	}

	function errorFrom( data ) {
		let message = data && typeof data.message === 'string' ? data.message : S.requestFailed;
		const retry = data && data.data && data.data.retry_after;
		if ( data && data.code === 'perfloom_daily_limit' && retry ) {
			message += ' ' + format( S.retryIn, duration( retry ) );
		}
		const detail = data && data.data && data.data.detail;
		if ( detail ) {
			message += ' ' + format( S.details, detail );
		}
		return { message, code: data && data.code };
	}

	function setBusy( busy ) {
		wrap.querySelectorAll( '.perfloom-run, .perfloom-agree' ).forEach( ( button ) => {
			button.disabled = busy;
		} );
	}

	function showStatus( text, spinning ) {
		statusArea.replaceChildren();
		if ( text ) {
			statusArea.append(
				el( 'p', { class: 'perfloom-progress' }, [
					spinning ? el( 'span', { class: 'spinner is-active' } ) : null,
					el( 'span', { text } ),
				] ),
			);
		}
	}

	function showError( error ) {
		statusArea.replaceChildren( notice( 'error', error.message || S.requestFailed ) );
	}

	function remember( entry ) {
		audits = [ entry ].concat( audits.filter( ( audit ) => audit.audit_id !== entry.audit_id ) ).slice( 0, 10 );
	}

	/* Tabs ----------------------------------------------------------------- */

	/**
	 * Shows one tab's panel and keeps its name in the address, so a reload
	 * opens the same tab.
	 *
	 * @param {string} name Tab slug, e.g. `history`.
	 */
	function showTab( name ) {
		tabs.forEach( ( tab ) => {
			const active = tab.getAttribute( 'data-tab' ) === name;
			tab.classList.toggle( 'nav-tab-active', active );
			if ( active ) {
				tab.setAttribute( 'aria-current', 'page' );
				window.history.replaceState( null, '', tab.href );
			} else {
				tab.removeAttribute( 'aria-current' );
			}
		} );
		panels.forEach( ( tabPanel ) => {
			tabPanel.hidden = tabPanel.getAttribute( 'data-tab' ) !== name;
		} );
	}

	/* Running and polling ----------------------------------------------- */

	function start( body, before ) {
		setBusy( true );
		showStatus( S.starting, true );
		request( 'POST', 'audits', body )
			.then( ( started ) => {
				if ( before ) {
					before();
				}
				remember( {
					audit_id: started.audit_id,
					status: 'queued',
					fresh: started.fresh,
					created_at: new Date().toISOString(),
					finished_at: null,
					error: null,
					result: null,
					votes: {},
				} );
				renderHistory();
				follow( started.audit_id, Date.now() );
			} )
			.catch( ( error ) => {
				setBusy( false );
				showError( error );
			} );
	}

	function follow( auditId, since ) {
		setBusy( true );
		showStatus( S.running, true );
		window.clearTimeout( pollTimer );
		pollTimer = window.setTimeout( () => {
			request( 'GET', 'audits/' + auditId )
				.then( ( entry ) => {
					remember( entry );
					if ( FINAL.includes( entry.status ) ) {
						setBusy( false );
						showStatus( '' );
						renderResult( entry );
						renderHistory();
					} else if ( Date.now() - since > MAX_POLL_MS ) {
						setBusy( false );
						statusArea.replaceChildren( notice( 'warning', S.slow ) );
					} else {
						follow( auditId, since );
					}
				} )
				.catch( ( error ) => {
					setBusy( false );
					showError( error );
				} );
		}, POLL_MS );
	}

	/* Rendering ---------------------------------------------------------- */

	function rating( value ) {
		// Class names use hyphens (WordPress CSS standards); the API's ratings use underscores.
		return el( 'span', { class: 'perfloom-rating perfloom-rating-' + String( value ).replace( /_/g, '-' ), text: S[ value ] || value } );
	}

	function scoreRating( score ) {
		if ( score >= 90 ) {
			return 'good';
		}
		return score >= 50 ? 'needs_improvement' : 'poor';
	}

	function formatValue( key, value ) {
		if ( key === 'cls' ) {
			return value.toFixed( 2 );
		}
		return value >= 1000 ? ( value / 1000 ).toFixed( 1 ) + ' s' : Math.round( value ) + ' ms';
	}

	/**
	 * A metric from real users when PageSpeed has them, else from the lab run.
	 *
	 * @param {Object} strategy One strategy's metrics from the API (mobile or desktop).
	 * @param {string} key      Metric key, e.g. `lcp_ms`.
	 * @return {?Object} The metric, its source (`field` or `lab`) and the key it was found under.
	 */
	function metricOf( strategy, key ) {
		const field = strategy.field && strategy.field[ key ];
		if ( field ) {
			return { metric: field, source: 'field', key };
		}
		const labKey = key === 'inp_ms' ? 'tbt_ms' : key;
		const lab = strategy.lab && strategy.lab[ labKey ];
		return lab ? { metric: lab, source: 'lab', key: labKey } : null;
	}

	/**
	 * The score as a ring coloured by its rating, the way PageSpeed shows it.
	 *
	 * @param {?number} score PageSpeed performance score, 0–100.
	 * @return {HTMLElement} The ring.
	 */
	function gauge( score ) {
		const value = typeof score === 'number' ? Math.max( 0, Math.min( 100, Math.round( score ) ) ) : null;
		const node = el(
			'div',
			{
				class: 'perfloom-gauge perfloom-gauge-' + ( value === null ? 'none' : scoreRating( value ).replace( /_/g, '-' ) ),
				role: 'img',
				'aria-label': S.score + ': ' + ( value === null ? '—' : value ),
			},
			[ el( 'span', { class: 'perfloom-gauge-value', text: value === null ? '—' : String( value ) } ) ],
		);
		node.style.setProperty( '--perfloom-score', String( value || 0 ) );
		return node;
	}

	function strategyTile( name, strategy ) {
		const heading = el( 'h3', { class: 'perfloom-tile-title' }, [
			el( 'span', { class: 'dashicons dashicons-' + ( name === 'mobile' ? 'smartphone' : 'desktop' ), 'aria-hidden': 'true' } ),
			S[ name ],
		] );
		if ( ! strategy || strategy.error ) {
			return el( 'div', { class: 'perfloom-tile' }, [ heading, el( 'p', { class: 'description', text: '—' } ) ] );
		}
		const fromField = [ 'lcp_ms', 'inp_ms', 'cls' ].some( ( key ) => strategy.field && strategy.field[ key ] );
		const rows = [
			[ 'lcp_ms', 'LCP', S.lcp ],
			[ 'inp_ms', 'INP', S.inp ],
			[ 'cls', 'CLS', S.cls ],
		].map( ( [ key, short, long ] ) => {
			const found = metricOf( strategy, key );
			const label = found && found.key === 'tbt_ms' ? 'TBT' : short;
			return el( 'li', { class: 'perfloom-vital' }, [
				el( 'abbr', { class: 'perfloom-vital-name', title: found && found.key === 'tbt_ms' ? S.tbt : long, text: label } ),
				el( 'strong', { class: 'perfloom-vital-value', text: found ? formatValue( found.key, found.metric.value ) : '—' } ),
				found ? rating( found.metric.rating ) : null,
				// Marked per row only when real-visitor and lab values are mixed; the note covers the rest.
				fromField && found && found.source === 'lab' ? el( 'span', { class: 'perfloom-vital-source', text: S.lab } ) : null,
			] );
		} );
		return el( 'div', { class: 'perfloom-tile' }, [
			heading,
			el( 'div', { class: 'perfloom-tile-body' }, [
				el( 'div', { class: 'perfloom-tile-score' }, [ gauge( strategy.lab && strategy.lab.score ), el( 'span', { class: 'perfloom-tile-caption', text: S.scoreShort } ) ] ),
				el( 'div', { class: 'perfloom-tile-vitals' }, [
					el( 'ul', {}, rows ),
					el( 'p', { class: 'perfloom-tile-note', text: fromField ? S.fieldNote : S.labNote } ),
				] ),
			] ),
		] );
	}

	function renderMetrics( result ) {
		const metrics = result.metrics;
		const nodes = [];
		if ( result.psi_skipped === 'local_mode' ) {
			nodes.push( notice( 'info', S.localMode ) );
		} else if ( result.psi_skipped === 'not_configured' ) {
			nodes.push( notice( 'info', S.notConfigured ) );
		}
		if ( ! metrics ) {
			return nodes;
		}

		const strategies = [ 'mobile', 'desktop' ];
		const cachedAt = strategies
			.map( ( name ) => metrics[ name ] )
			.filter( ( entry ) => entry && entry.cached && entry.fetched_at )
			.map( ( entry ) => entry.fetched_at )
			.sort()[ 0 ];
		if ( cachedAt ) {
			nodes.push( notice( 'info', format( S.cached, when( cachedAt ) ) ) );
		}
		strategies.forEach( ( name ) => {
			if ( metrics[ name ] && metrics[ name ].error ) {
				nodes.push( notice( 'warning', format( S.strategyError, S[ name ], metrics[ name ].error ) ) );
			}
		} );
		nodes.push(
			el( 'section', { class: 'perfloom-metrics', 'aria-label': S.metricsTitle }, [
				strategyTile( 'mobile', metrics.mobile ),
				strategyTile( 'desktop', metrics.desktop ),
			] ),
		);
		return nodes;
	}

	function voteButtons( entry, recommendation ) {
		const thanks = el( 'span', { class: 'perfloom-vote-note', 'aria-live': 'polite' } );
		const buttons = [ [ 'up', S.helpful, 'thumbs-up' ], [ 'down', S.notHelpful, 'thumbs-down' ] ].map( ( [ vote, label, icon ] ) =>
			el(
				'button',
				{
					type: 'button',
					class: 'button button-small perfloom-vote',
					'data-vote': vote,
					'aria-pressed': entry.votes && entry.votes[ recommendation.id ] === vote ? 'true' : 'false',
				},
				[ el( 'span', { class: 'dashicons dashicons-' + icon, 'aria-hidden': 'true' } ), label ],
			),
		);
		buttons.forEach( ( button ) => {
			button.addEventListener( 'click', () => {
				const vote = button.getAttribute( 'data-vote' );
				buttons.forEach( ( other ) => {
					other.disabled = true;
				} );
				request( 'POST', 'audits/' + entry.audit_id + '/feedback', { recommendation_id: recommendation.id, vote } )
					.then( () => {
						entry.votes = Object.assign( {}, entry.votes, { [ recommendation.id ]: vote } );
						buttons.forEach( ( other ) => {
							other.setAttribute( 'aria-pressed', other === button ? 'true' : 'false' );
						} );
						thanks.textContent = S.voteThanks;
					} )
					.catch( ( error ) => {
						thanks.textContent = error.message;
					} )
					.finally( () => {
						buttons.forEach( ( other ) => {
							other.disabled = false;
						} );
					} );
			} );
		} );
		return el( 'div', { class: 'perfloom-votes' }, [ el( 'span', { class: 'perfloom-votes-question', text: S.voteQuestion } ) ].concat( buttons, [ thanks ] ) );
	}

	function recommendationCard( entry, recommendation, index ) {
		const impact = [ 'high', 'medium', 'low' ].includes( recommendation.impact ) ? recommendation.impact : 'low';
		const tags = [
			el( 'span', { class: 'perfloom-tag perfloom-impact-' + impact, text: S[ 'impact_' + recommendation.impact ] || recommendation.impact } ),
			el( 'span', { class: 'perfloom-tag perfloom-tag-effort' }, [
				el( 'span', { class: 'dashicons dashicons-clock', 'aria-hidden': 'true' } ),
				S[ 'effort_' + recommendation.effort ] || recommendation.effort,
			] ),
			recommendation.component ? el( 'span', { class: 'perfloom-tag perfloom-tag-component', text: recommendation.component } ) : null,
		];
		const steps = ( recommendation.steps || [] ).map( ( step ) => el( 'li', { text: step } ) );
		const caveats = ( recommendation.caveats || [] ).map( ( caveat ) => el( 'li', { text: caveat } ) );
		return el( 'li', { class: 'perfloom-card perfloom-recommendation perfloom-recommendation-' + impact, 'data-id': recommendation.id }, [
			el( 'div', { class: 'perfloom-recommendation-head' }, [
				el( 'span', { class: 'perfloom-number', 'aria-hidden': 'true', text: String( index + 1 ) } ),
				el( 'div', {}, [
					el( 'h4', { text: recommendation.title } ),
					el( 'p', { class: 'perfloom-tags' }, tags ),
				] ),
			] ),
			el( 'div', { class: 'perfloom-recommendation-body' }, [
				el( 'p', { class: 'perfloom-why', text: recommendation.why } ),
				steps.length
					? el( 'details', { class: 'perfloom-steps', open: index < 3 }, [ el( 'summary', { text: S.steps } ), el( 'ol', {}, steps ) ] )
					: null,
				caveats.length
					? el( 'div', { class: 'perfloom-caveats' }, [
						el( 'strong', {}, [ el( 'span', { class: 'dashicons dashicons-warning', 'aria-hidden': 'true' } ), S.caveats ] ),
						el( 'ul', {}, caveats ),
					] )
					: null,
			] ),
			voteButtons( entry, recommendation ),
		] );
	}

	function renderResult( entry ) {
		shown = entry.audit_id;
		resultArea.replaceChildren();
		const heading = el( 'h2', { class: 'perfloom-result-title' }, [
			format( S.resultTitle, when( entry.created_at ) ),
			entry.fresh ? el( 'span', { class: 'perfloom-tag perfloom-tag-fresh', text: S.freshBadge } ) : null,
		] );
		resultArea.append( heading );

		if ( entry.status === 'failed' ) {
			resultArea.append( notice( 'error', format( S.failed, entry.error || 'error' ) ) );
			return;
		}
		const result = entry.result || {};
		const recommendations = result.recommendations || [];

		renderMetrics( result ).forEach( ( node ) => resultArea.append( node ) );
		if ( result.source === 'rules' && recommendations.length ) {
			resultArea.append( notice( 'warning', S.rulesOnly ) );
		}
		if ( result.summary ) {
			resultArea.append(
				el( 'div', { class: 'perfloom-card perfloom-summary' }, [
					el( 'span', { class: 'dashicons dashicons-lightbulb', 'aria-hidden': 'true' } ),
					el( 'div', {}, [ el( 'h3', { class: 'perfloom-summary-title', text: S.summaryTitle } ), el( 'p', { text: result.summary } ) ] ),
				] ),
			);
		}
		resultArea.append(
			el( 'h3', { class: 'perfloom-section-title' }, [
				S.recommendations,
				recommendations.length ? el( 'span', { class: 'perfloom-count', text: String( recommendations.length ) } ) : null,
			] ),
		);
		resultArea.append(
			recommendations.length
				? el(
					'ol',
					{ class: 'perfloom-recommendations' },
					recommendations.map( ( recommendation, index ) => recommendationCard( entry, recommendation, index ) ),
				)
				: el( 'p', { text: S.noRecommendations } ),
		);
		if ( result.attribution ) {
			resultArea.append( el( 'p', { class: 'description perfloom-attribution', text: result.attribution } ) );
		}
	}

	function statusLabel( status ) {
		return (
			{ done: S.statusDone, degraded: S.statusDegraded, failed: S.statusFailed }[ status ] || S.statusQueued
		);
	}

	function renderHistory() {
		historyArea.replaceChildren();
		if ( ! audits.length ) {
			historyArea.append( el( 'p', { class: 'perfloom-history-empty', text: S.noAudits } ) );
			return;
		}
		const rows = audits.map( ( entry ) => {
			const current = entry.audit_id === shown;
			const button = el( 'button', { type: 'button', class: 'button-link', text: S.show } );
			button.disabled = ! FINAL.includes( entry.status );
			button.addEventListener( 'click', () => {
				renderResult( entry );
				renderHistory();
				showTab( 'audit' );
				wrap.scrollIntoView( { block: 'start' } );
			} );
			const status = FINAL.includes( entry.status ) ? entry.status : 'queued';
			return el( 'tr', { class: current ? 'perfloom-history-current' : null }, [
				el( 'td', { text: when( entry.created_at ) } ),
				el( 'td', { text: entry.fresh ? S.freshBadge : S.typeAudit } ),
				el( 'td', {}, [ el( 'span', { class: 'perfloom-status-pill perfloom-status-pill-' + status, text: statusLabel( entry.status ) } ) ] ),
				el( 'td', { class: 'perfloom-history-action' }, [ current ? el( 'span', { class: 'description', text: S.shown } ) : button ] ),
			] );
		} );
		historyArea.append(
			el( 'table', { class: 'widefat perfloom-history-table' }, [
				el( 'thead', {}, [
					el( 'tr', {}, [
						el( 'th', { scope: 'col', text: S.date } ),
						el( 'th', { scope: 'col', text: S.type } ),
						el( 'th', { scope: 'col', text: S.status } ),
						el( 'th', { scope: 'col' }, [ el( 'span', { class: 'screen-reader-text', text: S.show } ) ] ),
					] ),
				] ),
				el( 'tbody', {}, rows ),
			] ),
		);
	}

	/* Wiring --------------------------------------------------------------- */

	tabs.forEach( ( tab ) => {
		tab.addEventListener( 'click', ( event ) => {
			// Ctrl/Cmd/Shift-click still opens the tab's address in a new browser tab.
			if ( event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ) {
				return;
			}
			event.preventDefault();
			showTab( tab.getAttribute( 'data-tab' ) );
		} );
	} );

	const agree = wrap.querySelector( '.perfloom-agree' );
	if ( agree ) {
		agree.addEventListener( 'click', () =>
			start( { consent: true }, () => {
				optIn.hidden = true;
				panel.hidden = false;
				panel.querySelector( '.perfloom-actions' ).after( statusArea );
			} ),
		);
	}
	wrap.querySelectorAll( '.perfloom-run' ).forEach( ( button ) => {
		button.addEventListener( 'click', () => start( { fresh: button.getAttribute( 'data-fresh' ) === '1' } ) );
	} );

	// Before the opt-in the status line sits under the opt-in button.
	if ( ! config.state.consented && optIn ) {
		optIn.append( statusArea );
	}

	const latest = audits[ 0 ];
	if ( config.state.consented && latest ) {
		if ( FINAL.includes( latest.status ) ) {
			renderResult( latest );
		} else {
			const previous = audits.find( ( entry ) => FINAL.includes( entry.status ) );
			if ( previous ) {
				renderResult( previous );
			}
			follow( latest.audit_id, Date.now() );
		}
	}
	renderHistory();
}() );

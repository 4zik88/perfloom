// Perfloom landing: stack tabs, the two signup forms, anonymous counters. No cookies, no storage.
(() => {
  'use strict';

  const local = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  const metaApi = document.querySelector('meta[name="perfloom-api"]');
  const API = local ? 'http://localhost:3100' : (metaApi && metaApi.content) || 'https://api.perfloom.com';

  const post = (path, body, options = {}) =>
    fetch(API + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      ...options,
    });

  /** Adds one to today's anonymous counter. Failures are ignored on purpose. */
  const count = (event) => {
    post('/v1/landing/events', { event }, { keepalive: true }).catch(() => {});
  };

  count('view');

  // Stack tabs (WAI-ARIA tabs pattern: arrow keys move between tabs).
  const tabs = Array.from(document.querySelectorAll('.stack-picker [role="tab"]'));
  const select = (tab) => {
    for (const other of tabs) {
      const selected = other === tab;
      other.setAttribute('aria-selected', String(selected));
      other.tabIndex = selected ? 0 : -1;
      document.getElementById(other.getAttribute('aria-controls')).hidden = !selected;
    }
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', (event) => {
      const targets = {
        ArrowRight: tabs[(index + 1) % tabs.length],
        ArrowLeft: tabs[(index - 1 + tabs.length) % tabs.length],
        Home: tabs[0],
        End: tabs[tabs.length - 1],
      };
      const next = targets[event.key];
      if (!next) return;
      event.preventDefault();
      select(next);
      next.focus();
    });
  });

  // Signup forms.
  const MESSAGES = {
    plugin: 'You are on the early-access list. We will email you when the beta opens.',
    agency: 'You are on the agency waitlist. We will be in touch before anything goes on sale.',
    email: 'Enter a valid email address.',
    sites_bucket: 'Choose how many sites you maintain.',
    rate_limited: 'Too many attempts from your network. Try again in a few minutes.',
    network: 'The server could not be reached. Check your connection and try again, or email hello@perfloom.com.',
  };

  for (const form of document.querySelectorAll('.signup-form')) {
    const interest = form.dataset.interest;
    const status = form.querySelector('.status');
    const button = form.querySelector('button[type="submit"]');
    let counted = false;

    const show = (state, message) => {
      status.dataset.state = state;
      status.textContent = message;
    };

    const markInvalid = (fields) => {
      for (const control of form.querySelectorAll('input, select')) {
        control.setAttribute('aria-invalid', String(fields.includes(control.name)));
      }
      const first = form.querySelector('[aria-invalid="true"]');
      if (first) first.focus();
    };

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      // One click per form per visit, so retries after a typo do not inflate the fake-door ratio.
      if (!counted) {
        counted = true;
        count(interest === 'agency' ? 'cta_agency' : 'cta_plugin');
      }

      const data = new FormData(form);
      const body = { email: String(data.get('email') || '').trim(), interest, hp_ref: String(data.get('hp_ref') || '') };
      if (interest === 'agency') body.sites_bucket = String(data.get('sites_bucket') || '');

      const invalid = [];
      if (interest === 'agency' && !body.sites_bucket) invalid.push('sites_bucket');
      if (!form.querySelector('input[type="email"]').checkValidity() || body.email === '') invalid.push('email');
      if (invalid.length) {
        // Message first, so the field's description is filled in when focus lands on it.
        show('error', MESSAGES[invalid[0]]);
        markInvalid(invalid);
        return;
      }
      if (body.sites_bucket === '') delete body.sites_bucket;

      button.disabled = true;
      show('pending', 'Sending…');
      try {
        const response = await post('/v1/waitlist', body);
        if (response.status === 202) {
          markInvalid([]);
          form.reset();
          show('ok', MESSAGES[interest]);
        } else if (response.status === 429) {
          show('error', MESSAGES.rate_limited);
        } else {
          const fields = ((await response.json().catch(() => ({}))).fields || []).filter((f) => f in MESSAGES);
          show('error', MESSAGES[fields[0]] || MESSAGES.network);
          markInvalid(fields);
        }
      } catch {
        show('error', MESSAGES.network);
      } finally {
        button.disabled = false;
      }
    });
  }
})();

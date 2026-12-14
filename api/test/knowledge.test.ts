import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadKnowledge } from '../src/advice/knowledge.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A knowledge directory with the given files, relative path → YAML text. */
const kbDir = (files: Record<string, string>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'perfloom-kb-'));
  dirs.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
};

const rule = (id: string, when: string, extra = '') => `
  - id: ${id}
    when:
      ${when}
${extra}    recommendation:
      title: A title
      why: A reason.
      impact: medium
      effort: minutes
      steps:
        - A step.
`;

describe('loadKnowledge', () => {
  it('loads the real knowledge base', () => {
    const kb = loadKnowledge();
    expect(kb.rules.length).toBeGreaterThanOrEqual(30);
    expect(kb.version).toMatch(/^[0-9a-f]{12}$/);
    expect(new Set(kb.rules.map((entry) => entry.id)).size).toBe(kb.rules.length);
    // Every file from the week-5 list is there, with 3 to 12 rules each.
    const perFile = new Map<string, number>();
    for (const entry of kb.rules) perFile.set(entry.file, (perFile.get(entry.file) ?? 0) + 1);
    expect([...perFile.keys()].sort()).toEqual([
      'cache-plugins/autoptimize.yaml',
      'cache-plugins/litespeed-cache.yaml',
      'cache-plugins/siteground-optimizer.yaml',
      'cache-plugins/w3-total-cache.yaml',
      'cache-plugins/wp-fastest-cache.yaml',
      'cache-plugins/wp-optimize.yaml',
      'cache-plugins/wp-rocket.yaml',
      'cache-plugins/wp-super-cache.yaml',
      'generic/core-web-vitals.yaml',
      'generic/site.yaml',
      'key-plugins/woocommerce.yaml',
      'page-builders/elementor.yaml',
    ]);
    for (const count of perFile.values()) {
      expect(count).toBeGreaterThanOrEqual(3);
      expect(count).toBeLessThanOrEqual(12);
    }
  });

  it('compiles conditions and keeps the file component', () => {
    const kb = loadKnowledge(
      kbDir({
        'a.yaml': `component: wp-rocket\nrules:${rule(
          'r1',
          'settings.js_delay: false\n      metrics.any.tbt_ms: [poor]\n      environment.php_below: "8.2"',
        )}`,
      }),
    );
    expect(kb.rules).toEqual([
      expect.objectContaining({
        id: 'r1',
        file: 'a.yaml',
        component: 'wp-rocket',
        supersedes: [],
        conditions: [
          { kind: 'setting', key: 'js_delay', value: false },
          { kind: 'metric', strategy: 'any', metric: 'tbt_ms', ratings: ['poor'] },
          { kind: 'php_below', version: [8, 2] },
        ],
      }),
    ]);
    expect(kb.rules[0]?.recommendation.caveats).toEqual([]);
  });

  it('versions the content, not the formatting', () => {
    const text = `rules:${rule('r1', 'environment.object_cache: false')}`;
    const a = loadKnowledge(kbDir({ 'a.yaml': text })).version;
    expect(loadKnowledge(kbDir({ 'a.yaml': `# A comment\n${text}` })).version).toBe(a);
    expect(
      loadKnowledge(kbDir({ 'a.yaml': text.replace('A step.', 'Another step.') })).version,
    ).not.toBe(a);
  });

  it.each([
    ['an unknown condition', rule('r1', 'home_page.images_over: 3'), 'unknown condition'],
    [
      'a typo in a condition family',
      rule('r1', 'enviroment.object_cache: false'),
      'unknown condition',
    ],
    [
      'a setting without a component',
      rule('r1', 'settings.js_delay: false'),
      'file-level component',
    ],
    ['a wrong rating', rule('r1', 'metrics.mobile.lcp_ms: [bad]'), 'r1: metrics.mobile.lcp_ms'],
    [
      'a metric that does not exist',
      rule('r1', 'metrics.mobile.speed: [poor]'),
      'r1: metrics.mobile.speed',
    ],
    [
      'a rule with no conditions',
      rule('r1', '{}').replace('when:\n      {}', 'when: {}'),
      'at least one condition',
    ],
    [
      'a step YAML reads as a key and value',
      rule('r1', 'environment.object_cache: false').replace('A step.', 'Check this: it breaks'),
      'steps.0',
    ],
    [
      'an unknown rule field',
      rule('r1', 'environment.object_cache: false', '    note: hi\n'),
      'Unrecognized key',
    ],
    [
      'a superseded rule that does not exist',
      rule('r1', 'environment.object_cache: false', '    supersedes: [r9]\n'),
      'supersedes unknown rule "r9"',
    ],
    ['an upper-case id', rule('R1', 'environment.object_cache: false'), 'rules.0.id'],
  ])('refuses %s', (_name, rules, message) => {
    expect(() => loadKnowledge(kbDir({ 'a.yaml': `rules:${rules}` }))).toThrow(message);
  });

  it('refuses a setting the plugin never reports', () => {
    expect(() =>
      loadKnowledge(
        kbDir({
          'a.yaml': `component: wp-rocket\nrules:${rule('r1', 'settings.page_speed: true')}`,
        }),
      ),
    ).toThrow('a.yaml: r1: settings.page_speed: Invalid option');
  });

  it('reports every problem at once, with the file it is in', () => {
    const load = () =>
      loadKnowledge(
        kbDir({
          'a.yaml': `rules:${rule('r1', 'environment.object_cache: false')}`,
          'sub/b.yaml': `rules:${rule('r1', 'environment.object_cache: true')}${rule('r2', 'bogus: 1')}`,
          'c.yaml': 'rules: [',
        }),
      );
    expect(load).toThrow(/sub\/b\.yaml: r1: duplicate rule id/);
    expect(load).toThrow(/sub\/b\.yaml: r2: bogus: unknown condition/);
    expect(load).toThrow(/c\.yaml: /);
  });

  it('refuses an empty knowledge base', () => {
    expect(() => loadKnowledge(kbDir({ 'readme.txt': 'not yaml' }))).toThrow('no rules found');
  });
});

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { Snapshot } from '../src/audits/snapshot.js';

/** Snapshots the plugin produces for its fixtures (plugin/tests/Unit/SnapshotContractTest.php). */
const DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../plugin/tests/fixtures/snapshots',
);
const files = readdirSync(DIR).filter((name) => name.endsWith('.json'));

describe('snapshot contract with the plugin', () => {
  it('has the plugin fixtures to check', () => {
    expect(files.length).toBeGreaterThanOrEqual(6);
  });

  it.each(files)('accepts %s', (name) => {
    const result = Snapshot.safeParse(JSON.parse(readFileSync(resolve(DIR, name), 'utf8')));
    expect(result.success ? [] : result.error.issues).toEqual([]);
  });
});

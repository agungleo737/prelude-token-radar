import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';

const main = resolve('main.ts');
function fixture() {
  return { as_of: '2026-11-14', source: 'Synthetic CLI test fixture', floor_usd: 50_000_000, watchlist: ['test-0'], protocols: Array.from({ length: 110 }, (_, i) => ({ slug: `test-${i}`, name: `Test protocol ${i}`, category: 'Lending', chains: ['Base'], tvl_usd: 10_000_000 + 3_000_000 * i, change_7d: i % 25, mcap_usd: null, listed_at: '2025-01-01', gecko_id: null, symbol: null })) };
}

test('CLI data-only build writes a real offline board twice with identical bytes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prelude-test-'));
  try {
    const input = join(dir, 'input.json'); writeFileSync(input, JSON.stringify(fixture()));
    const dirs = [join(dir, 'one'), join(dir, 'two')];
    for (const out of dirs) {
      const run = spawnSync(process.execPath, [main, '--input', input, '--output', out, '--data-only'], { encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
      const board = JSON.parse(readFileSync(join(out, 'board.json'), 'utf8'));
      assert.equal(board.rows.length, 110);
      assert.ok(statSync(join(out, 'dashboard', 'index.html')).isFile());
      assert.ok(readFileSync(join(out, 'data.js'), 'utf8').startsWith('globalThis.PRELUDE_DATA='));
      const context={}; runInNewContext(readFileSync(join(out,'data.js'),'utf8'),context);
      assert.ok(context.PRELUDE_DATA.input,'browser reranking inputs are missing');
      assert.deepEqual(JSON.parse(JSON.stringify(context.PRELUDE_DATA.input)),fixture(),'the browser must carry the actual sealed inputs for live reranking');
    }
    for (const file of ['board.json', 'data.js', 'dashboard/index.html', 'dashboard/model.js']) {
      assert.deepEqual(readFileSync(join(dirs[0], file)), readFileSync(join(dirs[1], file)), file);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('missing input and absent screenshots fail closed with useful errors', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prelude-test-'));
  try {
    let run = spawnSync(process.execPath, [main, '--input', join(dir, 'missing.json'), '--output', join(dir, 'out')], { encoding: 'utf8' });
    assert.notEqual(run.status, 0); assert.match(run.stderr, /snapshot|input/i);
    const input = join(dir, 'input.json'); writeFileSync(input, JSON.stringify(fixture()));
    run = spawnSync(process.execPath, [main, '--input', input, '--output', join(dir, 'strict'), '--screenshots', join(dir, 'no-screenshots')], { encoding: 'utf8' });
    assert.notEqual(run.status, 0); assert.match(run.stderr, /screenshots/i);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

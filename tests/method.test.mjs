import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import '../dashboard/model.js';

const model = globalThis.PreludeModel;
function fixture(peers) {
  const protocol = i => ({ slug: 'synthetic-' + i, name: 'Synthetic protocol ' + i, category: 'Lending', chains: ['Base'], tvl_usd: 10_000_000 + i * 1_000_000, change_7d: 5, listed_at: '2025-01-01', symbol: 'P' + i, gecko_id: 'coin-' + i, mcap_usd: 5_000_000 + i * 800_000 });
  return { as_of: '2026-11-14', source: 'Synthetic method-page fixture', floor_usd: 50_000_000, watchlist: ['candidate'], protocols: [ { ...protocol(-1), slug: 'candidate', symbol: null, gecko_id: null, mcap_usd: null }, ...Array.from({ length: peers }, (_, i) => protocol(i)) ] };
}

// Exercise the actual page renderer; this is not a browser/layout test.
function renderMethod(data, script) {
  const elements = Object.fromEntries(['#app', '#main', '#crumb', '.skip'].map(key => [key, { innerHTML: '', textContent: '', addEventListener() {} }]));
  const context = {
    PRELUDE_DATA: data, PreludeModel: model, URLSearchParams,
    document: { querySelector(selector) { assert.ok(elements[selector], selector); return elements[selector]; } },
    location: { hash: '#view=method', pathname: '/dashboard/index.html' },
    history: { state: null, replaceState() {} },
    localStorage: { getItem() { return null; } },
    window: { addEventListener() {} }
  };
  runInNewContext(readFileSync(script, 'utf8'), context, { timeout: 2000 });
  return elements['#main'].innerHTML;
}

test('method page explains peer-driven fallback rather than claiming a fitted model', () => {
  for (const n of [0, 8]) {
    const data = model.buildRadar(fixture(n));
    assert.equal(data.calibration.kind, 'fallback');
    for (const script of ['src/app.js', 'dashboard/app.js']) {
      const html = renderMethod(data, script);
      assert.match(html, /heuristic|fallback/i);
      assert.match(html, /shrunken peer multiple/i);
      assert.doesNotMatch(html, /peers are context/i);
      assert.match(html, /no launch probability or reward/i);
    }
  }
});

test('method page keeps final fitted evidence separate from peer context', () => {
  const data = model.buildRadar(fixture(30));
  assert.equal(data.calibration.kind, 'calibrated');
  for (const script of ['src/app.js', 'dashboard/app.js']) {
    const html = renderMethod(data, script);
    assert.ok(html.includes('data-final-fit="' + data.calibration.fit.kind + '"'));
    assert.match(html, /outer.fold choices/i);
    assert.match(html, /peers are context/i);
  }
});

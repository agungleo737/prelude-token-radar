import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../dashboard/model.js';
const m = globalThis.PreludeModel;
const p = overrides => ({ slug: 'synthetic', name: 'Synthetic Lending', category: 'Lending', chains: ['Base'], tvl_usd: 50000000, change_7d: 12, listed_at: '2025-01-01', symbol: null, gecko_id: null, mcap_usd: null, ...overrides });

test('playbooks disclose setup and full active time without duplicating gas or principal', () => {
  const result = m.farmPlan(p({}), [], { peer_count: 8, watchlist: true });
  assert.equal(result.plan.total_minutes, result.step_meta.reduce((sum, s) => sum + s.minutes, 0));
  assert.equal(result.plan.minutes, result.step_meta.slice(0, 3).reduce((sum, s) => sum + s.minutes, 0));
  for (const key of ['gas_low_usd', 'gas_high_usd', 'capital_low_usd', 'capital_high_usd']) {
    assert.ok(Math.abs(result.step_meta.reduce((sum, s) => sum + s[key], 0) - result.plan[key]) < 1e-8, key);
  }
  assert.ok(result.plan.cost_hurdle_usd >= result.plan.gas_high_usd);
  assert.match(result.plan.hurdle_note, /assumption/i);
  assert.match(result.plan.hurdle_note, /exclud/i);
  assert.match(result.plan.hurdle_note, /not.*reward/i);
});

test('a protocol with no listed chain stays research-only with zero transaction budget', () => {
  const result = m.farmPlan(p({ chains: [] }), [], { peer_count: 8 });
  assert.equal(result.plan.capital_high_usd, 0);
  assert.equal(result.plan.gas_high_usd, 0);
  assert.match(result.decision.status, /research/i);
  assert.match(result.decision.reason, /chain/i);
  assert.match(result.farm_steps.join(' '), /no chain|chain.*unverified/i);
  assert.doesNotMatch(result.farm_steps.join(' '), /which the snapshot actually lists/);
});

test('farm decisions explain the actual record rather than only its category', () => {
  const a = m.farmPlan(p({}), [], { peer_count: 8, watchlist: true });
  const b = m.farmPlan(p({ tvl_usd: 8000000, change_7d: null }), ['7-day change missing', 'Thin category comparables'], { peer_count: 1 });
  assert.ok(a.decision?.reason);
  assert.notEqual(a.decision.reason, b.decision.reason);
  assert.match(b.decision.reason, /missing|thin|verify/i);
  assert.ok(a.decision.evidence.some(s => s.includes('50000000')));
  assert.ok(b.decision.evidence.some(s => /missing/i.test(s)));
});

test('restricted access and asset identity never become confirmed farming opportunities', () => {
  for (const category of ['RWA', 'CeDeFi', 'CDP', 'Payments']) {
    const result = m.farmPlan(p({ category }), ['Verify issuer and existing assets'], { peer_count: 2 });
    assert.match(result.decision.status, /research|verify|access/i);
    assert.match(result.plan.caveat, /unconfirmed/i);
    assert.equal(result.farm_steps.length, 6);
    for (const step of result.farm_steps) assert.ok(step.trim().length >= 20 && step.trim().length <= 600);
  }
});

test('pilot prose uses the reduced budget for small-TVL records', () => {
  for (const category of ['Lending', 'Risk Curators', 'Yield', 'RWA']) {
    const result = m.farmPlan(p({ category, tvl_usd: 10_000_000 }), [], { peer_count: 6 });
    const expected = category === 'RWA' ? [0, 100] : [50, 100];
    assert.deepEqual([result.plan.capital_low_usd, result.plan.capital_high_usd], expected);
    const ranges = [...result.farm_steps[2].matchAll(/\$(\d+)–(\d+)/g)].map(x => [Number(x[1]), Number(x[2])]);
    assert.ok(ranges.some(x => x[0] === expected[0] && x[1] === expected[1]), category + ': pilot must state its final capital range');
    for (const range of ranges) assert.ok(range[1] <= 100, category + ': stale higher budget in prose');
  }
});

test('Ethereum gas never raises category principal safety caps', () => {
  for (const [category, expected] of [['Derivatives', [10, 25]], ['Collateral Markets', [50, 100]], ['Yield', [75, 150]], ['Dexs', [20, 100]]]) {
    const result = m.farmPlan(p({ category, chains: ['Ethereum'], tvl_usd: 120_000_000 }), [], { peer_count: 6 });
    assert.deepEqual([result.plan.capital_low_usd, result.plan.capital_high_usd], expected, category);
    assert.equal(result.step_meta[2].capital_high_usd, expected[1]);
    assert.equal(result.plan.gas_high_usd, 45);
    assert.ok(result.farm_steps[2].includes('$' + expected[0] + '–' + expected[1]), category + ': prose must share the category cap');
  }
});

test('shortened review windows agree with exit prose without promising liquidity', () => {
  for (const category of ['Lending', 'Risk Curators', 'Yield', 'Collateral Markets', 'RWA']) {
    const result = m.farmPlan(p({ category, change_7d: -15.4 }), [], { peer_count: 6 });
    assert.equal(result.plan.hold_days, 7);
    assert.match(result.farm_steps[4], /7.day|7 days/i, category);
    assert.doesNotMatch(result.farm_steps[4], /14.day|14 days|30.day|30 days/i, category);
    assert.match(result.plan.caveat, /estimate/i);
  }
});

test('farm plans adapt capital, prep time and review window to chain, TVL and 7d momentum', () => {
  const ethHigh = m.farmPlan(p({ chains: ['Ethereum'], tvl_usd: 120_000_000 }), [], { peer_count: 6 });
  const smallTvl = m.farmPlan(p({ chains: ['Base'], tvl_usd: 10_000_000 }), [], { peer_count: 6 });
  const outflow = m.farmPlan(p({ chains: ['Base', 'Arbitrum', 'Optimism', 'Solana'], tvl_usd: 80_000_000, change_7d: -15.4 }), [], { peer_count: 6 });
  assert.ok(ethHigh.plan.capital_high_usd >= 250 && ethHigh.plan.gas_high_usd === 45);
  assert.ok(smallTvl.plan.capital_high_usd <= 100);
  assert.equal(outflow.plan.hold_days, 7);
  assert.equal(outflow.step_meta[1].minutes, 10);
  assert.match(outflow.farm_steps[3], /-15\.4%/);
  assert.equal(outflow.plan.minutes, outflow.step_meta.slice(0, 3).reduce((s, x) => s + x.minutes, 0));
});

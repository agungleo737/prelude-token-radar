import { test } from 'node:test';
import assert from 'node:assert/strict';

let model;
try {
  await import('../dashboard/model.js');
  model = globalThis.PreludeModel;
} catch { /* A missing implementation must fail an assertion, not discovery. */ }

const protocol = (overrides = {}) => ({ slug: 'sample', name: 'Sample', category: 'Lending', chains: ['Base'], tvl_usd: 10_000_000, change_7d: 5, mcap_usd: null, listed_at: '2025-11-14', gecko_id: null, symbol: null, ...overrides });
const snapshot = () => ({ as_of: '2026-11-14', source: 'Synthetic unit-test fixture, not market data', floor_usd: 50_000_000, watchlist: ['candidate-0', 'explicit-wrapper'], protocols: [
  ...Array.from({ length: 120 }, (_, i) => protocol({ slug: `candidate-${i}`, name: `Candidate ${i}`, tvl_usd: 10_000_000 + i * 2_000_000 })),
  protocol({ slug: 'explicit-wrapper', name: 'Explicit Wrapper', category: 'Stablecoin Wrapper' }),
  protocol({ slug: 'wrapped', name: 'Wrapped Existing', category: 'Liquid Staking' }),
  protocol({ slug: 'version', name: 'Parent V2' }),
  ...Array.from({ length: 8 }, (_, i) => protocol({ slug: `peer-${i}`, name: `Peer ${i}`, gecko_id: `coin-${i}`, symbol: `P${i}`, mcap_usd: 8_000_000 + i * 2_000_000 })),
  protocol({ slug: 'duplicate-peer', name: 'Peer duplicate', gecko_id: 'coin-0', symbol: 'P0', tvl_usd: 2_000_000, mcap_usd: 8_000_000 }),
  protocol({ slug: 'missing', name: 'Unknown inputs', listed_at: null, change_7d: null }),
] });

function ready() { assert.equal(typeof model?.buildRadar, 'function', 'buildRadar must be implemented'); return model; }

test('covers the watchlist and ranks only plausible no-token records', () => {
  const m = ready(); const board = m.buildRadar(snapshot());
  assert.ok(board.rows.length >= 100);
  const slugs = new Set(board.rows.map(r => r.slug));
  for (const slug of snapshot().watchlist) assert.ok(slugs.has(slug), `missing ${slug}`);
  assert.ok(!slugs.has('wrapped')); assert.ok(!slugs.has('version'));
  assert.ok(!slugs.has('peer-0')); assert.ok(!slugs.has('duplicate-peer'));
  assert.ok(board.live.some(r => r.slug === 'peer-0'));
  assert.equal(board.coverage.covered, 2);
});

test('uses contiguous ranks and descending positive integer values', () => {
  const rows = ready().buildRadar(snapshot()).rows;
  assert.equal(new Set(rows.map(r => r.slug)).size, rows.length);
  rows.forEach((r, i) => {
    assert.equal(r.rank, i + 1); assert.ok(Number.isSafeInteger(r.implied_value_usd));
    assert.ok(r.implied_value_usd > 0 && r.implied_value_usd <= 100_000_000_000_000);
    if (i) assert.ok(rows[i - 1].implied_value_usd >= r.implied_value_usd);
    assert.ok(r.value_low_usd <= r.implied_value_usd && r.value_high_usd >= r.implied_value_usd);
  });
});

test('responds to TVL, growth and tracking age, never protocol names', () => {
  const m = ready(); const base = snapshot();
  const value = (overrides) => {
    const changed = structuredClone(base);
    changed.protocols[0] = { ...changed.protocols[0], ...overrides };
    return m.buildRadar(changed).rows.find(r => r.slug === 'candidate-0').implied_value_usd;
  };
  const v = value({});
  assert.ok(value({ tvl_usd: 20_000_000 }) > v);
  assert.ok(value({ change_7d: 20 }) > v);
  assert.ok(value({ listed_at: '2023-11-14' }) > v);
  assert.equal(value({ name: 'Renamed protocol' }), v);
  assert.equal(value({ change_7d: 1e9 }), value({ change_7d: 50 }));
});

test('uses distinct token peers and keeps missing inputs explicit', () => {
  const board = ready().buildRadar(snapshot());
  const row = board.rows.find(r => r.slug === 'candidate-0');
  assert.equal(row.model.peer_count, 8);
  assert.equal(new Set(row.model.peers.map(p => p.token_id)).size, row.model.peers.length);
  const unknown = board.rows.find(r => r.slug === 'missing');
  assert.equal(unknown.age_days, null); assert.equal(unknown.change_7d, null);
  assert.ok(unknown.flags.includes('Tracking date missing'));
  assert.ok(unknown.flags.includes('7-day change missing'));
  assert.equal(unknown.model.growth_factor, 1); assert.equal(unknown.model.age_factor, 1);
});

test('plans are bounded, protocol-specific, costed and do not promise rewards', () => {
  for (const row of ready().buildRadar(snapshot()).rows) {
    assert.ok(row.farm_steps.length >= 3 && row.farm_steps.length <= 12);
    for (const step of row.farm_steps) assert.ok(step.trim().length >= 20 && step.trim().length <= 600);
    assert.ok(row.farm_steps.join(' ').includes(row.name));
    assert.ok(row.plan.gas_high_usd >= row.plan.gas_low_usd);
    assert.ok(row.plan.minutes > 0); assert.ok(row.plan.capital_high_usd >= 0);
    assert.match(row.plan.caveat, /estimate/i);
  }
});

test('all output is deterministic, including when input order changes', () => {
  const m = ready(); const input = snapshot(); const a = m.buildRadar(input);
  assert.deepEqual(m.buildRadar(input), a);
  input.protocols.reverse(); input.watchlist.reverse();
  assert.deepEqual(m.buildRadar(input), a);
});

test('rejects duplicate slugs and dates instead of silently producing a board', () => {
  const m = ready(); let input = snapshot(); input.protocols.push(input.protocols[0]);
  assert.throws(() => m.buildRadar(input), /duplicate/i);
  input = snapshot(); input.as_of = 'not-a-date';
  assert.throws(() => m.buildRadar(input), /date/i);
});

test('an empty peer cohort gets a disclosed prior, not a fabricated comparable', () => {
  const input = snapshot(); input.protocols = input.protocols.filter(p => !p.symbol && !p.gecko_id);
  const row = ready().buildRadar(input).rows[0];
  assert.equal(row.model.peer_count, 0); assert.equal(row.model.peers.length, 0);
  assert.match(row.model.peer_source, /prior/i);
  assert.ok(Number.isFinite(row.implied_value_usd));
});


test('model lab recomputes and reranks from the same sealed inputs', () => {
  const m=ready(), input=snapshot();
  Object.assign(input.protocols[0],{tvl_usd:100_000_000,change_7d:50,listed_at:'2023-11-14'});
  Object.assign(input.protocols[1],{tvl_usd:110_000_000,change_7d:-50,listed_at:'2026-11-01'});
  const baseline=m.buildRadar(input), neutral=m.buildRadar(input,{growthWeight:0,ageWeight:0,peerStrength:5});
  assert.ok(baseline.rows.find(r=>r.slug==='candidate-0').rank<baseline.rows.find(r=>r.slug==='candidate-1').rank);
  assert.ok(neutral.rows.find(r=>r.slug==='candidate-0').rank>neutral.rows.find(r=>r.slug==='candidate-1').rank);
  for(const row of neutral.rows){assert.equal(row.model.growth_factor,1);assert.equal(row.model.age_factor,1);}
  assert.deepEqual(m.buildRadar(input,{growthWeight:1,ageWeight:1,peerStrength:5}),baseline);
  assert.deepEqual(m.buildRadar(input),baseline,'scenario must not mutate baseline inputs');
});

test('model lab validates tuning and exposes exact peer shrinkage', () => {
  const m=ready(), input=snapshot();
  const peers=m.makePeers(input.protocols), peer=m.peerModel(input.protocols[0],peers,0);
  assert.equal(peer.shrinkage_weight,1);
  assert.equal(peer.multiple,peer.raw_median);
  for(const tuning of [{peerStrength:-1},{peerStrength:21},{growthWeight:NaN},{ageWeight:3}]) assert.throws(()=>m.buildRadar(input,tuning),/tuning|weight|strength/i);
});

test('farm step metadata allocates one gas budget and never duplicates principal', () => {
  for(const row of ready().buildRadar(snapshot()).rows){
    assert.equal(row.step_meta?.length,6,'every plan step needs a time/cost label');
    assert.ok(Math.abs(row.step_meta.reduce((s,x)=>s+x.gas_low_usd,0)-row.plan.gas_low_usd)<1e-8);
    assert.ok(Math.abs(row.step_meta.reduce((s,x)=>s+x.gas_high_usd,0)-row.plan.gas_high_usd)<1e-8);
    assert.equal(row.step_meta.reduce((s,x)=>s+x.capital_high_usd,0),row.plan.capital_high_usd);
    assert.equal(row.step_meta.slice(0,3).reduce((s,x)=>s+x.minutes,0),row.plan.minutes);
    row.step_meta.forEach(x=>{assert.ok(x.label);assert.ok(x.minutes>0);});
  }
});

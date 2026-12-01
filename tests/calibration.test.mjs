import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../dashboard/model.js';
const m = globalThis.PreludeModel;
const asOf = '2026-11-14';
const peers = (n = 40) => Array.from({ length: n }, (_, i) => {
  const tvl = Math.round(1e6 * Math.exp(i / 7));
  return { slug: 'peer-' + i, name: 'Synthetic Peer ' + i, category: i % 2 ? 'Lending' : 'Dexs', chains: ['Base'], tvl_usd: tvl, mcap_usd: Math.round(Math.exp(8 + 0.55 * Math.log(tvl))), change_7d: (i % 7 - 3) * 10, listed_at: '2025-01-01', gecko_id: 'coin-' + i, symbol: 'P' + i };
});
function ready() { assert.equal(typeof m.calibrateModel, 'function', 'calibrateModel must fit and validate the real model'); return m; }

test('calibration learns a size relationship and reports independently held-out error', () => {
  const fit = ready().calibrateModel(peers(), asOf);
  assert.equal(fit.kind, 'calibrated');
  assert.equal(fit.sample_size, 40);
  assert.equal(fit.validation.folds, 5);
  assert.equal(fit.validation.rows.length, 40);
  assert.ok(fit.validation.mean_absolute_log_error < 0.2);
  assert.ok(fit.validation.mean_absolute_log_error < fit.validation.baseline_mean_absolute_log_error);
  assert.match(fit.note, /cross.sectional/i);
  assert.match(fit.note, /not.*launch/i);
});

test('a held-out token cannot influence its own outer prediction through model selection', () => {
  const input = peers(), original = structuredClone(input);
  const a = ready().calibrateModel(input, asOf);
  input[7].mcap_usd *= 1000;
  const b = m.calibrateModel(input, asOf);
  const get = c => c.validation.rows.find(r => r.token_id === 'coin-7');
  assert.equal(get(a).predicted_usd, get(b).predicted_usd);
  assert.notEqual(get(a).actual_usd, get(b).actual_usd);
  assert.deepEqual(original[0], input[0]);
});

test('duplicate token records cannot leak across folds or increase sample size', () => {
  const input = peers();
  input.push({ ...input[0], slug: 'duplicate-product', tvl_usd: input[0].tvl_usd - 1 });
  const fit = ready().calibrateModel(input, asOf);
  assert.equal(fit.sample_size, 40);
  assert.equal(new Set(fit.validation.rows.map(r => r.token_id)).size, 40);
});


test('symbol-only aliases are excluded from every held-out training pool', () => {
  const input = peers();
  input.push({ ...input[0], slug: 'unknown-alias', gecko_id: null, tvl_usd: input[0].tvl_usd + 1 });
  const a = ready().calibrateModel(input, asOf);
  assert.equal(a.sample_size, 40, 'A ticker without a canonical ID must not create a new token');
  input[0].mcap_usd *= 1000;
  input.at(-1).mcap_usd *= 1000;
  const b = m.calibrateModel(input, asOf);
  const prediction = fit => fit.validation.rows.find(r => r.token_id === 'coin-0').predicted_usd;
  assert.equal(prediction(a), prediction(b), 'Neither copy of a held-out token may enter training');
});

test('ticker collisions never merge different canonical token IDs', () => {
  const input = peers();
  input[1].symbol = input[0].symbol;
  input.push({ ...input[0], slug: 'ambiguous-ticker', gecko_id: null });
  const distinct = ready().makePeers(input);
  assert.equal(distinct.length, 40);
  assert.ok(distinct.some(r => r.token_id === 'coin-0'));
  assert.ok(distinct.some(r => r.token_id === 'coin-1'));
});

test('symbol-only cohorts disclose no identified peers rather than guessing token identities', () => {
  const input = peers(8).map(p => ({ ...p, gecko_id: null }));
  const fit = ready().calibrateModel(input, asOf);
  assert.equal(fit.kind, 'fallback');
  assert.equal(fit.sample_size, 0);
  assert.equal(fit.validation, null);
});

test('calibration is deterministic under input permutation and does not mutate inputs', () => {
  const input = peers(), before = structuredClone(input), a = ready().calibrateModel(input, asOf);
  assert.deepEqual(input, before);
  assert.deepEqual(m.calibrateModel([...input].reverse(), asOf), a);
});

test('small samples disclose fallback instead of invented validation', () => {
  const fit = ready().calibrateModel(peers(8), asOf);
  assert.equal(fit.kind, 'fallback');
  assert.equal(fit.sample_size, 8);
  assert.equal(fit.validation, null);
});

test('calibrated predictions handle missing inputs and exactly explain their value factors', () => {
  const fit = ready().calibrateModel(peers(), asOf);
  assert.equal(typeof m.predictCalibration, 'function');
  const p = { ...peers(1)[0], listed_at: null, change_7d: null };
  const result = m.predictCalibration(p, fit, asOf, { growthWeight: 1, ageWeight: 1, peerStrength: 5 });
  assert.ok(Number.isSafeInteger(result.value) && result.value > 0);
  assert.equal(result.growth_factor, 1);
  assert.equal(result.age_factor, 1);
  assert.equal(Math.round(p.tvl_usd * result.multiple * result.growth_factor * result.age_factor), result.value);
  assert.ok(result.low <= result.value && result.high >= result.value);
  const future = m.predictCalibration({ ...p, listed_at: '2030-01-01' }, fit, asOf, { growthWeight: 1, ageWeight: 1, peerStrength: 5 });
  assert.equal(future.age_factor, 1);
});

test('buildRadar consumes the calibrated fit rather than merely reporting a side calculation', () => {
  const candidate = { ...peers(1)[0], slug: 'candidate', name: 'Synthetic Candidate', gecko_id: null, symbol: null, mcap_usd: null };
  const board = ready().buildRadar({ as_of: asOf, source: 'Synthetic calibration fixture', protocols: [...peers(), candidate], watchlist: ['candidate'], floor_usd: 50000000 });
  assert.equal(board.calibration.kind, 'calibrated');
  const predicted = m.predictCalibration(candidate, board.calibration, asOf, board.tuning);
  assert.equal(board.rows[0].implied_value_usd, predicted.value);
  assert.match(board.rows[0].model.peer_source, /fitted/i);
});

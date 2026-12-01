import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
const sha = p => createHash('sha256').update(readFileSync(p)).digest('hex');

test('packed dashboard is bound to its readable sources without a runtime dependency', () => {
  assert.ok(existsSync('src/pack-manifest.json'), 'Reproducible pack manifest is required');
  const manifest = JSON.parse(readFileSync('src/pack-manifest.json', 'utf8'));
  for (const [name, hashes] of Object.entries(manifest.files)) {
    assert.equal(sha('src/' + name + '.js'), hashes.source);
    assert.equal(sha('dashboard/' + name + '.js'), hashes.packed);
  }
  const source = {}, packed = {};
  runInNewContext(readFileSync('src/model.js', 'utf8'), source);
  runInNewContext(readFileSync('dashboard/model.js', 'utf8'), packed);
  const snapshotPath = process.env.RADAR_INPUT || '../token-radar-01-kit/input/snapshot.json';
  const snapshot = existsSync(snapshotPath)
    ? JSON.parse(readFileSync(snapshotPath, 'utf8'))
    : {
        as_of: '2026-11-14',
        watchlist: ['alpha-proto'],
        protocols: [
          { slug: 'alpha-proto', name: 'Alpha', category: 'Lending', chains: ['Ethereum'], tvl_usd: 50_000_000, change_7d: 5, listed_at: '2025-01-01', has_token: false },
          { slug: 'peer-one', name: 'Peer One', category: 'Lending', chains: ['Ethereum'], tvl_usd: 100_000_000, change_7d: 2, listed_at: '2024-01-01', has_token: true, mcap_usd: 80_000_000, gecko_id: 'peer-one' },
        ],
      };
  assert.equal(JSON.stringify(source.PreludeModel.buildRadar(snapshot)), JSON.stringify(packed.PreludeModel.buildRadar(snapshot)));
});

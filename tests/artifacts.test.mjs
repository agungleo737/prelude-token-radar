import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { buildDossier } from '../vendor/makefun-board.ts';

const enabled = Boolean(process.env.RADAR_ARTIFACTS);
function files(root) {
  return readdirSync(root).sort().flatMap(name => {
    const path = join(root, name), stat = lstatSync(path);
    assert.ok(!stat.isSymbolicLink(), 'No symlink artifacts');
    assert.match(name, /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/);
    return stat.isDirectory() ? files(path) : [path];
  });
}

test('sealed-snapshot artifacts meet all seven public gate shapes and agree with the page', { skip: !enabled }, () => {
  const out = resolve(process.env.RADAR_ARTIFACTS);
  const input = JSON.parse(readFileSync(process.env.RADAR_INPUT || '../token-radar-01-kit/input/snapshot.json', 'utf8'));
  const { rows } = JSON.parse(readFileSync(join(out, 'board.json'), 'utf8'));
  const known = new Set(input.protocols.map(r => r.slug));
  assert.ok(rows.length >= 100 && rows.length <= 4000);
  assert.equal(new Set(rows.map(r => r.slug)).size, rows.length);
  assert.ok(readFileSync(join(out, 'board.json')).length <= 8 * 1024 * 1024);
  for (const [i, r] of rows.entries()) {
    assert.ok(known.has(r.slug)); assert.ok(r.name.trim()); assert.equal(r.rank, i + 1);
    assert.ok(Number.isSafeInteger(r.implied_value_usd) && r.implied_value_usd > 0 && r.implied_value_usd <= 100_000_000_000_000);
    if (i) assert.ok(rows[i - 1].implied_value_usd >= r.implied_value_usd);
    assert.ok(r.farm_steps.length >= 3 && r.farm_steps.length <= 12);
    r.farm_steps.forEach(s => assert.ok(s.trim().length >= 20 && s.trim().length <= 600));
  }
  assert.ok(new Set(rows.map(r => r.implied_value_usd)).size > 1);
  for (const slug of input.watchlist) assert.ok(rows.some(r => r.slug === slug));
  const dashboard = files(join(out, 'dashboard'));
  assert.ok(dashboard.length <= 400 && dashboard.reduce((s, p) => s + lstatSync(p).size, 0) <= 4 * 1024 * 1024);
  assert.ok(dashboard.some(p => p.endsWith('index.html')));
  assert.ok(dashboard.some(p => p.endsWith('.js')) && dashboard.some(p => p.endsWith('.css')));
  for (const p of dashboard) {
    const text = readFileSync(p, 'utf8');
    if (p.endsWith('.css')) assert.ok(!/https?:\/\//i.test(text), 'No network CSS: ' + p);
    if (p.endsWith('.html')) assert.ok(!/=\s*["']https?:\/\//i.test(text), 'No network HTML attributes: ' + p);
    if (p.endsWith('.js')) assert.ok(!/(?:import\s*\(|from\s*|require\s*\()\s*["']https?:\/\//i.test(text), 'No network module imports: ' + p);
  }
  const images = files(join(out, 'screenshots'));
  assert.ok(images.length >= 3 && images.length <= 4);
  for (const p of images) {
    const png = readFileSync(p);
    assert.ok(png.length <= 524_288); assert.equal(png.subarray(1, 4).toString(), 'PNG');
    const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
    assert.ok(Math.max(width, height) <= 1440 && Math.min(width, height) >= 800);
  }
  const dossier = readFileSync(join(out, 'dossier.json'));
  assert.ok(dossier.length <= 1.5 * 1024 * 1024);
  assert.deepEqual(dossier, Buffer.from(buildDossier(out, { text_max_bytes: 65_536 })));
  const parsed = JSON.parse(dossier);
  const sourceBytes = Buffer.byteLength(parsed.text), sourceHeadroom = 65_536 - sourceBytes;
  assert.ok(sourceHeadroom >= 2_048, 'Dossier needs at least 2,048 spare UTF-8 bytes; remaining: ' + sourceHeadroom);
  for (const p of dashboard) assert.ok(parsed.text.includes(readFileSync(p, 'utf8').trimEnd()), 'Whole dashboard file appears in dossier: ' + relative(out, p));
  const sandbox = {}; runInNewContext(readFileSync(join(out, 'data.js'), 'utf8'), sandbox, { timeout: 2000 });
  assert.equal(JSON.stringify(sandbox.PRELUDE_DATA.rows), JSON.stringify(rows));
  assert.equal(sandbox.PRELUDE_DATA.coverage.covered, input.watchlist.length);
  const vendorHash = createHash('sha256').update(readFileSync('vendor/makefun-board.ts')).digest('hex');
  assert.equal(vendorHash, '9ca51b6e5cd84fe46cb0efa61e2ea99365a1fb0e21f2b75e6007f977f0dc326e');
  console.log(JSON.stringify({ candidates: rows.length, watchlist: input.watchlist.length, source_text_bytes: sourceBytes, source_headroom_bytes: sourceHeadroom, dossier_bytes: dossier.length, screenshots: images.length, public_shape_checks: 7 }));
});

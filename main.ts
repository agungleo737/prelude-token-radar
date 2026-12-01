import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import './dashboard/model.js';
import { buildDossier } from './vendor/makefun-board.ts';

const root = dirname(fileURLToPath(import.meta.url));
const model = (globalThis as any).PreludeModel;
const PLAIN_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function option(name: string, fallback: string): string {
  const i = process.argv.indexOf('--' + name);
  if (i >= 0) {
    if (!process.argv[i + 1] || process.argv[i + 1].startsWith('--')) throw new Error('Missing value for --' + name);
    return process.argv[i + 1];
  }
  const equal = process.argv.find(a => a.startsWith('--' + name + '='));
  return equal ? equal.slice(name.length + 3) : fallback;
}

function copyDirectory(from: string, to: string): void {
  if (!existsSync(from)) return;
  mkdirSync(to, { recursive: true, mode: 0o755 });
  for (const item of readdirSync(from).sort()) {
    if (!PLAIN_NAME.test(item)) throw new Error('Unsafe dashboard or screenshot filename: ' + item);
    const source = join(from, item), destination = join(to, item), stat = lstatSync(source);
    if (stat.isSymbolicLink()) throw new Error('Symlinks are not shipped: ' + item);
    if (stat.isDirectory()) copyDirectory(source, destination);
    else if (stat.isFile()) { copyFileSync(source, destination); }
    else throw new Error('Only regular files can be shipped: ' + item);
  }
}

function validateBoard(board: any, snapshot: any): void {
  if (board.rows.length < 100 || board.rows.length > 4000) throw new Error('Board needs 100–4,000 eligible rows');
  const validSlugs = new Set(snapshot.protocols.map((p: any) => p.slug));
  const unique = new Set();
  let previous = Infinity;
  for (const [i, row] of board.rows.entries()) {
    if (!validSlugs.has(row.slug) || unique.has(row.slug)) throw new Error('Unknown or duplicate board slug: ' + row.slug);
    unique.add(row.slug);
    if (row.rank !== i + 1 || !Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd < 1 || row.implied_value_usd > 100_000_000_000_000 || row.implied_value_usd > previous) throw new Error('Invalid rank or value: ' + row.slug);
    previous = row.implied_value_usd;
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12 || row.farm_steps.some((s: any) => typeof s !== 'string' || s.trim().length < 20 || s.trim().length > 600)) throw new Error('Invalid farming plan: ' + row.slug);
  }
  if (new Set(board.rows.map((r: any) => r.implied_value_usd)).size < 2) throw new Error('The board must rank distinct implied values');
  for (const slug of snapshot.watchlist) if (!unique.has(slug)) throw new Error('Missing watchlist protocol: ' + slug);
}

try {
  if (process.argv.includes('--help')) {
    console.log('PRELUDE · node main.ts [--input snapshot.json|directory] [--output directory] [--data-only]');
    console.log('Defaults: /input/snapshot.json and MAKEFUN_OUTPUT_DIR or /output. --data-only is for screenshot preparation; normal entry runs require three screenshots.');
  } else {
    const inputArg = option('input', '/input');
    const input = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
    if (!existsSync(input)) throw new Error('Missing input snapshot: ' + input + '; pass --input snapshot.json');
    const output = resolve(option('output', process.env.MAKEFUN_OUTPUT_DIR || '/output'));
    const snapshot = JSON.parse(readFileSync(input, 'utf8'));
    const radar = model.buildRadar(snapshot);
    validateBoard(radar, snapshot);
    mkdirSync(output, { recursive: true, mode: 0o755 });
    writeFileSync(join(output, 'board.json'), JSON.stringify({ as_of: radar.as_of, units: radar.methodology.units, rows: radar.rows }) + '\n', { mode: 0o644 });
    const safeData = JSON.stringify({ ...radar, input: snapshot }).replace(/[<>&\u2028\u2029]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
    writeFileSync(join(output, 'data.js'), 'globalThis.PRELUDE_DATA=' + safeData + ';\n', { mode: 0o644 });
    copyDirectory(join(root, 'dashboard'), join(output, 'dashboard'));
    if (!process.argv.includes('--data-only')) {
      const screenshots = option('screenshots', join(root, 'screenshots'));
      const shots = existsSync(screenshots) ? readdirSync(screenshots).filter(n => /\.(png|jpe?g)$/i.test(n)) : [];
      if (shots.length < 3 || shots.length > 4) throw new Error('screenshots/ needs three or four real browser captures; first render a --data-only build');
      copyDirectory(screenshots, join(output, 'screenshots'));
      writeFileSync(join(output, 'dossier.json'), buildDossier(output, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }), { mode: 0o644 });
    }
    console.log(`PRELUDE: ${radar.rows.length} ranked candidates; ${radar.coverage.covered}/${radar.coverage.required} watchlist; ${radar.live.length} token-recorded records separated; ${radar.coverage.comparable_tokens} distinct comparable tokens. Output: ${output}`);
  }
} catch (error) {
  console.error('PRELUDE: ' + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
}

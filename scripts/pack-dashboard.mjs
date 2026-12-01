// build-time dashboard packer
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sha = p => createHash('sha256').update(readFileSync(resolve(root, p))).digest('hex');
const version = '5.51.4', files = {};
for (const name of ['model', 'app']) {
  const command = `npm exec --yes --package=terser@${version} -- terser src/${name}.js --compress passes=2 --format beautify=false,comments=false --output dashboard/${name}.js`;
  const run = spawnSync(command, { cwd: root, shell: true, stdio: 'inherit' });
  if (run.status !== 0) throw new Error('Dashboard packing failed: ' + name);
  files[name] = { source: sha(`src/${name}.js`), packed: sha(`dashboard/${name}.js`) };
}
writeFileSync(resolve(root, 'src/pack-manifest.json'), JSON.stringify({ tool: 'terser', version, options: 'compress passes=2; no mangling; comments=false', files }, null, 2) + '\n');
console.log(JSON.stringify({ packed: Object.keys(files), runtime_dependencies: 0 }));

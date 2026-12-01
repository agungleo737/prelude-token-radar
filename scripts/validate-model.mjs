import '../dashboard/model.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const inputIndex = process.argv.indexOf('--input'), outputIndex = process.argv.indexOf('--output');
const input = inputIndex < 0 ? '../token-radar-01-kit/input/snapshot.json' : process.argv[inputIndex + 1];
if (!input || (outputIndex >= 0 && !process.argv[outputIndex + 1])) throw new Error('Missing --input or --output value');
const data = JSON.parse(readFileSync(input, 'utf8'));
const calibration = globalThis.PreludeModel.calibrateModel(data.protocols, data.as_of);
const v = calibration.validation;
const report = {
  note: calibration.note,
  sample_size: calibration.sample_size,
  fit: calibration.fit,
  validation: v ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'rows')) : null,
  improvement_vs_previous_pct: v ? 100 * (1 - v.mean_absolute_log_error / v.previous_mean_absolute_log_error) : null,
  improvement_vs_global_baseline_pct: v ? 100 * (1 - v.mean_absolute_log_error / v.baseline_mean_absolute_log_error) : null,
  held_out_rows: v?.rows ?? []
};
const json = JSON.stringify(report, null, 2) + '\n';
if (outputIndex >= 0) writeFileSync(resolve(process.argv[outputIndex + 1]), json);
console.log(JSON.stringify({ ...report, held_out_rows: report.held_out_rows.length }, null, 2));

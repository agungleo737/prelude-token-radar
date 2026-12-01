# prelude-token-radar

Offline token-launch research dashboard and valuation model built for the make.fun `token-radar-01` bounty. Runs on Node 22+ with no runtime dependencies and no network access.

## What it does

- Reads a protocol snapshot JSON and separates pre-token candidates, token-recorded peers, and ambiguous records.
- Fits a cross-sectional circulating market-cap model from canonical token peers using TVL, bounded 7-day change, and tracking age.
- Generates a self-contained static dashboard (`out/dashboard/index.html`) with search, sorting, chain/category filters, local bookmarks, CSV export, a TVL scenario slider, and a 6-step costed farming plan per candidate.

## Requirements

- Node.js 22.18 or later

## Usage

```bash
node main.ts --input /path/to/snapshot.json --output out
```

Then open `out/dashboard/index.html` directly in a browser. It loads `out/data.js` from disk and works without a web server.

## Editing dashboard sources

Readable sources live in `src/model.js` and `src/app.js`. After editing them, rebuild the packed browser files and hash manifest:

```bash
npm run pack
```

## Tests

```bash
npm test
```

## Files

- `main.ts` - CLI entrypoint and output generator
- `src/` - readable model/UI sources and `pack-manifest.json`
- `dashboard/` - static HTML/CSS and packed browser scripts
- `screenshots/` - rendered page captures
- `scripts/` - build-time packing, validation, and browser check tools
- `vendor/makefun-board.ts` - competition board helper
- `tests/` - unit, calibration, CLI, and packing tests

## License

MIT. See [LICENSE](LICENSE).

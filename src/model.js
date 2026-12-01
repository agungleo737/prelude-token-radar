(() => {
	'use strict';
	const PRODUCT_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX', 'Staking Pool', 'Stablecoin Wrapper']);
	const PRODUCT_NAME = /\b(wrapped|staked|staking)\b|\s(?:[vV]\d+(?:\.\d+)?|\d+\.\d+)$|^(?:Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i;
	const CREDIT = new Set(['Lending', 'CDP', 'CDP Manager', 'Uncollateralized Lending', 'Collateral Markets']);
	const ALLOCATORS = new Set(['Risk Curators', 'Onchain Capital Allocator', 'Yield', 'Yield Aggregator', 'Liquidity Manager', 'Basis Trading', 'Leveraged Farming', 'Farm', 'Options Vault']);
	const MARKET = new Set(['Dexs', 'Derivatives', 'Interest Rate Derivatives', 'Prediction Market', 'OTC Marketplace']);
	const LOW_FEE = ['Base', 'Arbitrum', 'Optimism', 'Solana', 'Polygon', 'Sui', 'Avalanche', 'Monad', 'Ink', 'Unichain', 'Plasma', 'Algorand', 'Flare', 'Stellar', 'Hyperliquid L1'];
	const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
	const money = v => Math.round(clamp(v, 1, 100_000_000_000_000));
	const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
	const hasToken = p => Boolean(p.symbol || p.gecko_id);
	const isProduct = p => PRODUCT_CATEGORIES.has(p.category) || PRODUCT_NAME.test(p.name);
	const group = category => CREDIT.has(category) ? 'Credit' : ALLOCATORS.has(category) ? 'Yield and allocation' : MARKET.has(category) ? 'Trading' : category || 'Other';

	function quantile(values, q) {
		if (!values.length) return 0.5;
		const ordered = [...values].sort((a, b) => a - b);
		const x = (ordered.length - 1) * q, i = Math.floor(x);
		return ordered[i] + (ordered[Math.min(i + 1, ordered.length - 1)] - ordered[i]) * (x - i);
	}

	function dateValue(value) {
		if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
		const ms = Date.parse(value + 'T00:00:00.000Z');
		return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value ? ms : null;
	}

	function validateSnapshot(input) {
		if (!input || dateValue(input.as_of) === null) throw new Error('Snapshot date must be a real UTC YYYY-MM-DD date');
		if (!Array.isArray(input.protocols) || !Array.isArray(input.watchlist)) throw new Error('Snapshot protocols and watchlist must be arrays');
		const seen = new Set();
		for (const p of input.protocols) {
			if (!p || typeof p.slug !== 'string' || !/^[^\s]{1,128}$/.test(p.slug) || typeof p.name !== 'string' || !p.name.trim()) throw new Error('Malformed protocol identity');
			if (seen.has(p.slug)) throw new Error('Duplicate protocol slug: ' + p.slug);
			seen.add(p.slug);
			if (!Number.isSafeInteger(p.tvl_usd) || p.tvl_usd <= 0 || !Array.isArray(p.chains)) throw new Error('Invalid TVL or chains: ' + p.slug);
			if (p.change_7d !== null && !Number.isFinite(p.change_7d)) throw new Error('Invalid seven-day change: ' + p.slug);
		}
		for (const slug of input.watchlist) if (!seen.has(slug)) throw new Error('Unknown watchlist slug: ' + slug);
		return input;
	}

	function makePeers(protocols) {
		const unique = new Map();
		for (const p of [...protocols].sort((a, b) => b.tvl_usd - a.tvl_usd || cmp(a.slug, b.slug))) {
			if (typeof p.gecko_id !== 'string' || !p.gecko_id.trim() || isProduct(p) || !Number.isFinite(p.mcap_usd) || p.mcap_usd <= 0) continue;
			// A ticker is not a unique identity: exclude uncertain aliases rather than merge collisions.
			const token = p.gecko_id;
			if (unique.has(token)) continue;
			unique.set(token, { slug: p.slug, name: p.name, category: p.category, token_id: token, symbol: p.symbol, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, raw_ratio: p.mcap_usd / p.tvl_usd, ratio: clamp(p.mcap_usd / p.tvl_usd, 0.05, 8) });
		}
		return [...unique.values()].sort((a, b) => cmp(a.slug, b.slug));
	}

	function peerModel(p, peers, strength = 5) {
		const exact = peers.filter(x => x.category === p.category);
		const economic = peers.filter(x => group(x.category) === group(p.category));
		const pool = exact.length ? exact : economic.length ? economic : peers;
		const source = exact.length ? 'Same-category peers' : economic.length ? 'Related-category fallback' : peers.length ? 'Cross-category fallback' : 'Explicit 0.50x prior; no peers';
		const weight = pool.length ? pool.length / (pool.length + strength) : 0;
		const globalRatios = peers.map(x => x.ratio);
		const ratios = pool.map(x => x.ratio);
		const blend = q => quantile(ratios, q) * weight + quantile(globalRatios, q) * (1 - weight);
		return { peer_count: pool.length, exact_count: exact.length, peer_source: source, prior_median: quantile(globalRatios, 0.5), raw_median: quantile(ratios, 0.5), shrinkage_weight: weight, multiple: blend(0.5), ratio_low: blend(0.25), ratio_high: blend(0.75), peers: [...pool].sort((a, b) => b.tvl_usd - a.tvl_usd || cmp(a.slug, b.slug)).slice(0, 6) };
	}

	// Fixed transforms; every fold fits only its own training tokens.
	function signals(p, day) {
		const listed = dateValue(p.listed_at), age = listed === null || listed > day ? 0 : (day - listed) / 86400000;
		return [1, Math.log(p.tvl_usd / 1e8), p.change_7d == null ? 0 : clamp(p.change_7d / 100, -1, 1), Math.min(3, Math.log1p(age / 365))];
	}
	const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
	function fitLog(rows, kind) {
		if (kind === 'global') return { kind, coefficients: [Math.log(quantile(rows.map(r => r.ratio), .5) * 1e8), 1, 0, 0] };
		const n = kind === 'size' ? 2 : 4, pen = [1e-9, .5, 15, 15];
		let weights = rows.map(() => 1), coefficients = [0, 1, 0, 0];
		for (let iteration = 0; iteration < 8; iteration++) {
			const a = Array.from({ length: n }, (_, i) => Array.from({ length: n + 1 }, (_, j) => j === i ? pen[i] : 0));
			rows.forEach((r, k) => { for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) a[i][j] += weights[k] * r.x[i] * r.x[j]; a[i][n] += weights[k] * r.x[i] * r.y; } });
			for (let i = 0; i < n; i++) {
				let pivot = i; for (let j = i + 1; j < n; j++) if (Math.abs(a[j][i]) > Math.abs(a[pivot][i])) pivot = j;
				[a[i], a[pivot]] = [a[pivot], a[i]];
				const v = a[i][i] || 1e-9; for (let j = i; j <= n; j++) a[i][j] /= v;
				for (let k = 0; k < n; k++) if (k !== i) { const f = a[k][i]; for (let j = i; j <= n; j++) a[k][j] -= f * a[i][j]; }
			}
			coefficients = [a[0][n], clamp(a[1][n], .05, 1.5), n === 4 ? a[2][n] : 0, n === 4 ? a[3][n] : 0];
			coefficients[0] = quantile(rows.map(r => r.y - dot(r.x.slice(1), coefficients.slice(1))), .5);
			weights = rows.map(r => Math.min(1, 1.5 / Math.max(1e-9, Math.abs(r.y - dot(r.x, coefficients)))));
		}
		return { kind, coefficients };
	}
	function splitFolds(rows) {
		const hash = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
		return [...rows].sort((a, b) => hash(a.token_id) - hash(b.token_id) || cmp(a.token_id, b.token_id)).map((r, i) => ({ ...r, fold: i % 5 }));
	}
	const fitValue = (r, f) => money(Math.exp(dot(r.x, f.coefficients)));
	function chooseFit(rows) {
		const folds = splitFolds(rows), scores = [];
		for (const kind of ['global', 'size', 'signals']) {
			let error = 0;
			for (let k = 0; k < 5; k++) {
				const fit = fitLog(folds.filter(r => r.fold !== k), kind);
				for (const r of folds.filter(r => r.fold === k)) error += Math.abs(r.y - Math.log(fitValue(r, fit)));
			}
			scores.push({ kind, error: error / rows.length });
		}
		let best = scores[0]; for (const s of scores.slice(1)) if (s.error < best.error - .0005) best = s;
		return { ...fitLog(rows, best.kind), selection: scores };
	}
	function calibrateModel(protocols, asOf) {
		const day = dateValue(asOf); if (day === null) throw new Error('Calibration date is invalid');
		const bySlug = new Map(protocols.map(p => [p.slug, p]));
		const peers = makePeers(protocols).map(r => ({ ...bySlug.get(r.slug), ...r }));
		const note = 'Nested 5-fold cross-sectional cap proxy, not launch backtest/probability/reward. Holdouts excluded from fitting/selection. Gecko IDs only; symbol-only aliases excluded.';
		if (peers.length < 20) return { kind: 'fallback', sample_size: peers.length, validation: null, note: '<20 peers: heuristic fallback. ' + note };
		const data = peers.map(p => ({ ...p, x: signals(p, day), y: Math.log(p.mcap_usd) }));
		const folds = splitFolds(data), rows = [];
		for (let k = 0; k < 5; k++) {
			const train = folds.filter(r => r.fold !== k), selected = chooseFit(train), baseline = fitLog(train, 'global');
			for (const r of folds.filter(r => r.fold === k)) {
				const peer = peerModel(r, train), x = r.x;
				const old = money(r.tvl_usd * peer.multiple * clamp(1 + (r.change_7d || 0) / 200, .75, 1.25) * (dateValue(r.listed_at) === null || dateValue(r.listed_at) > day ? 1 : .85 + .3 * Math.min(((day - dateValue(r.listed_at)) / 86400000) / 1095, 1)));
				rows.push({ token_id: r.token_id, slug: r.slug, fold: k, actual_usd: r.mcap_usd, predicted_usd: fitValue(r, selected), baseline_usd: fitValue(r, baseline), previous_usd: old, selected: selected.kind });
			}
		}
		rows.sort((a, b) => cmp(a.token_id, b.token_id));
		const errors = key => rows.map(r => Math.abs(Math.log(r[key] / r.actual_usd)));
		const mean = a => a.reduce((s, v) => s + v, 0) / a.length, residuals = rows.map(r => Math.log(r.actual_usd / r.predicted_usd));
		return { kind: 'calibrated', sample_size: data.length, fit: chooseFit(data), validation: { folds: 5, rows, mean_absolute_log_error: mean(errors('predicted_usd')), baseline_mean_absolute_log_error: mean(errors('baseline_usd')), previous_mean_absolute_log_error: mean(errors('previous_usd')), median_factor: Math.exp(quantile(errors('predicted_usd'), .5)), baseline_median_factor: Math.exp(quantile(errors('baseline_usd'), .5)) }, residual_low: Math.min(0, quantile(residuals, .1)), residual_high: Math.max(0, quantile(residuals, .9)), note };
	}
	function predictCalibration(p, calibration, asOf, tuning = {}) {
		const x = signals(p, dateValue(asOf)), c = calibration.fit.coefficients;
		const growth_factor = Math.exp(clamp(c[2] * x[2] * (tuning.growthWeight ?? 1), -20, 20));
		const age_factor = Math.exp(clamp(c[3] * x[3] * (tuning.ageWeight ?? 1), -20, 20));
		const value = money(Math.exp(c[0] + c[1] * x[1]) * growth_factor * age_factor);
		const extra = (p.change_7d == null ? .2 : 0) + (dateValue(p.listed_at) === null || dateValue(p.listed_at) > dateValue(asOf) ? .2 : 0);
		return { value, multiple: value / (p.tvl_usd * growth_factor * age_factor), growth_factor, age_factor, low: Math.min(value, money(value * Math.exp(calibration.residual_low - extra))), high: Math.max(value, money(value * Math.exp(calibration.residual_high + extra))) };
	}

	function farmPlan(p, flags, evidence = {}) {
		const chains = [...p.chains].sort(cmp);
		const chain = LOW_FEE.find(c => chains.includes(c)) || chains[0] || 'Chain unverified';
		const lowFee = LOW_FEE.includes(chain);
		const gas = chain === 'Ethereum' ? [12, 45] : lowFee ? [1, 8] : [3, 20];
		const category = p.category || 'Unclassified';
		let capital = [75, 150], minutes = 25, hold = 14, action, unwind, risk, mode = 'Verify, then pilot';
		const budget = () => '$' + capital.join('–');
		if (category === 'Risk Curators' || category === 'Onchain Capital Allocator') {
			action = () => `Verify ${p.name}'s curator address on its host. Test a $5 deposit/withdrawal; only if both work, consider ${budget()} in one unlevered vault on ${chain}.`;
			unwind = () => `Review at ${hold} days; check redemption queues before withdrawing. Audit approvals. Curator need not be a separate app/token issuer.`;
			risk = 'Host-vault, curator, oracle and exit-queue risk; TVL may overlap.';
			capital = [100, 250];
		} else if (category === 'Lending') {
			action = () => `Verify ${p.name}'s ${chain} market. Test a $5 supply/withdrawal; if liquid, supply ${budget()} of an asset held. No borrowing, collateral loops or leverage.`;
			unwind = () => `Review at ${hold} days; withdraw if liquid. Save hashes; revoke unused approvals.`;
			risk = 'Contract, oracle, depeg and exit-liquidity risk; no borrowing.';
			capital = [100, 250];
		} else if (category === 'Dexs' || category === 'Liquidity Manager') {
			action = () => `On ${p.name}'s verified ${chain} app, try one genuine $5–20 swap with a slippage cap. Optional unlevered liquidity shares the ${budget()} exposure cap, including swap; no wash trading.`;
			unwind = () => `Review fees/pool at ${hold} days. Remove liquidity if permitted; audit token amounts. Transaction count proves no reward.`;
			risk = 'Slippage, MEV and impermanent loss; fees can exceed any reward.';
			capital = [20, 100]; hold = 7;
		} else if (category === 'RWA' || category === 'CeDeFi' || category === 'Uncollateralized Lending') {
			action = () => `For ${p.name}, verify jurisdiction, KYC, issuer and redemption. $0 until approved; only if access/minimums allow, consider ${budget()}. Otherwise research-only.`;
			unwind = () => `Verify redemption notice, settlement and counterparty before funding. Reassess at ${hold} days, not a promised exit. Deposit optional.`;
			risk = 'Eligibility, issuer, custody, credit and gated-exit risk.';
			capital = [0, 250]; hold = 30; minutes = 40; mode = 'Access check first';
		} else if (['Chain', 'Payments', 'Stablecoin Wrapper', 'Staking Pool', 'Governance Incentives', 'CDP', 'CDP Manager', 'Dual-Token Stablecoin'].includes(category)) {
			action = () => `Verify ${p.name}'s issuer/asset on ${chain}. A receipt/asset is not a new token. Keep $0; a separate eligible program needs official evidence.`;
			unwind = () => `Check official docs at ${hold} days. Existing asset/receipt or third-party incentive only? Close the thesis; never manufacture activity.`;
			risk = 'Asset/receipt identity is ambiguous; no new token is established.';
			capital = [0, 0]; minutes = 20; mode = 'Research only';
		} else if (['Derivatives', 'Interest Rate Derivatives', 'Prediction Market', 'OTC Marketplace'].includes(category)) {
			action = () => `Verify ${p.name}'s ${chain} fees, eligibility and withdrawals. Prefer an official testnet; otherwise cap a collateral exit test at ${budget()}. No leveraged farming.`;
			unwind = () => `Exit the same day if permitted; review at ${hold} day. Log fees/redemption. Never trade solely for volume or unconfirmed rewards.`;
			risk = 'Liquidation, counterparty and jurisdiction risk; no leverage.';
			capital = [10, 25]; hold = 1; mode = 'Testnet or exit test';
		} else if (['Restaking', 'Collateral Markets', 'Insurance', 'Anchor BTC', 'Decentralized BTC'].includes(category)) {
			action = () => `Check ${p.name}'s ${chain} collateral, slashing/coverage and unlocks. Understand loss/lock risks first; only if suitable and minimums allow, cap an unlevered pilot at ${budget()}.`;
			unwind = () => `Review at ${hold} days, not a promised exit. Follow withdrawal rules; stop if unbonding/redemption exceeds your horizon.`;
			risk = 'Slashing, collateral, bridge, denied claims and unbonding risk; yield is not an allocation.';
			capital = [50, 100]; minutes = 35;
		} else {
			action = () => `Verify ${p.name}'s ${category} on ${chain}. Test a $5 deposit/withdrawal. Only if both work, cap an unlevered liquid pilot at ${budget()}; otherwise stop.`;
			unwind = () => `Review fees/strategy/liquidity at ${hold} days. Redeem if permitted; stop if terms/risks change.`;
			risk = 'Contract, strategy, custody and asset risk; audits/fees/eligibility unknown.';
		}
		if (!chains.length) { capital = [0, 0]; mode = 'Research only'; action = () => 'No chain is listed. Verify deployment before any signing or deposit; spend $0.'; unwind = () => 'Revisit chain and issuer evidence before a pilot; no exit transaction is required.'; }
		const researchOnly = capital[1] === 0;
		if (!researchOnly) {
			if (p.tvl_usd < 25_000_000 && capital[1] > 100) capital = [Math.min(capital[0], 50), 100];
			if (p.change_7d != null && p.change_7d <= -10) hold = Math.min(hold, 7);
		}
		const prepMin = !researchOnly && chains.length >= 4 ? 10 : 5;
		minutes += prepMin - 5;
		const plan = { chain, mode, capital_low_usd: capital[0], capital_high_usd: capital[1], gas_low_usd: researchOnly ? 0 : gas[0], gas_high_usd: researchOnly ? 0 : gas[1], minutes, hold_days: hold, risk, caveat: 'Estimates, not fee quotes or verified incentives. Principal is at risk, not a fee. Launch/rewards unconfirmed.' };
		const dropNote = !researchOnly && p.change_7d != null && p.change_7d <= -10 ? ` Note the ${p.change_7d.toFixed(1)}% 7-day TVL decline and check exit liquidity early.` : '';
		const chainNote = `Listed ${chain}; heuristic choice, not a live fee quote.`;
		const steps = [
			`Research · 10 min · $0. Find ${p.name}'s site via its DefiLlama record; independently verify docs, contracts and issuer. No token recorded is not proof none exists.`,
			`Prepare · ${prepMin} min. ${chains.length ? chainNote : 'No chain listed: read-only.'} ${researchOnly ? 'Read-only: no signing/deposit.' : `Whole-pilot gas estimate $${gas[0]}–${gas[1]}; bridges, platform fees, approvals and price moves extra. Stop above cap.`}`,
			`Pilot · about ${Math.max(5, minutes - 10 - prepMin)} min. ${action()}`,
			`Observe · ${hold} day review. Log ${p.name}'s position, hashes and terms.${dropNote} No points/airdrop established; never simulate extra users.`,
			`Exit and audit. ${unwind()}`,
			`Decision gate · $0. ${flags.length ? flags.join('; ') + '. ' : ''}${risk} Failed identity/access/safety check: do not fund. No reward guaranteed.`
		];
		const cents = x => Math.round(x * 100) / 100;
		const pilotLow = cents(plan.gas_low_usd * 0.65), pilotHigh = cents(plan.gas_high_usd * 0.65);
		const labels = ['Verify identity','Prepare safely','Conditional pilot','Observe and record','Exit and audit','Decide or stop'];
		const times = [10,prepMin,Math.max(5,minutes-10-prepMin),5,5,5];
		const step_meta = labels.map((label,i) => ({ label, minutes:times[i], gas_low_usd:i===2?pilotLow:i===4?cents(plan.gas_low_usd-pilotLow):0, gas_high_usd:i===2?pilotHigh:i===4?cents(plan.gas_high_usd-pilotHigh):0, capital_low_usd:i===2?capital[0]:0, capital_high_usd:i===2?capital[1]:0 }));
		plan.total_minutes = step_meta.reduce((sum, s) => sum + s.minutes, 0);
		plan.cost_hurdle_usd = cents(plan.gas_high_usd + plan.total_minutes / 60 * 20);
		plan.hurdle_note = 'Assumption: $20/hour active time + upper gas. Excludes platform/bridge fees, opportunity cost and losses. Not an expected reward; principal at risk.';
		const checks = [!chains.length ? 'chain unverified' : '', flags.length ? flags.join('; ') : '', ['RWA','CeDeFi','Uncollateralized Lending'].includes(category) ? 'access and redemption approval required' : '', p.change_7d < -25 ? 'large observed TVL decline' : ''].filter(Boolean);
		const decision = { status: researchOnly ? 'Research only' : checks.length || (evidence.peer_count ?? 0) < 3 ? 'Verify before pilot' : 'Conditional pilot', reason: checks.length ? checks.join('; ') : 'Snapshot inputs support further research, not a verified incentive or reward.', evidence: ['TVL USD ' + p.tvl_usd, p.change_7d == null ? '7-day change missing' : '7-day TVL change ' + p.change_7d + '%', chains.length ? 'Listed chain: ' + chain : 'Listed chain missing', 'Same-category peers: ' + (evidence.peer_count ?? 'unknown')] };
		return { plan, decision, farm_steps: steps, step_meta };
	}

	function buildRadar(raw, options = {}) {
		const tuning = { peerStrength: options.peerStrength ?? 5, growthWeight: options.growthWeight ?? 1, ageWeight: options.ageWeight ?? 1 };
		for (const [key, max] of [["peerStrength",20],["growthWeight",2],["ageWeight",2]]) if (!Number.isFinite(tuning[key]) || tuning[key] < 0 || tuning[key] > max) throw new Error("Invalid model tuning: " + key);
		const input = validateSnapshot(raw);
		const asOf = dateValue(input.as_of), watch = new Set(input.watchlist);
		const protocols = [...input.protocols].sort((a, b) => cmp(a.slug, b.slug));
		const peers = makePeers(protocols), calibration = calibrateModel(protocols, input.as_of), live = [], rows = [], excluded = [];
		for (const p of protocols) {
			if (hasToken(p)) {
				live.push({ ...p, status: 'Token recorded', comparable: peers.some(x => x.slug === p.slug), ratio: p.mcap_usd > 0 ? p.mcap_usd / p.tvl_usd : null });
				continue;
			}
			if (!watch.has(p.slug) && isProduct(p)) { excluded.push({ slug: p.slug, reason: 'Product, version or custodial ambiguity' }); continue; }
			const listed = dateValue(p.listed_at);
			const age = listed === null || listed > asOf ? null : Math.floor((asOf - listed) / 86_400_000);
			const missingGrowth = p.change_7d === null;
			const peer = peerModel(p, peers, tuning.peerStrength);
			const fitted = calibration.kind === 'calibrated' ? predictCalibration(p, calibration, input.as_of, tuning) : null;
			const growthFactor = fitted ? fitted.growth_factor : clamp(1 + (missingGrowth ? 0 : p.change_7d) / 200 * tuning.growthWeight, 0.75, 1.25);
			const ageFactor = fitted ? fitted.age_factor : age === null ? 1 : 1 + (0.85 + 0.30 * Math.min(age / 1095, 1) - 1) * tuning.ageWeight;
			const base = fitted ? fitted.value : money(p.tvl_usd * peer.multiple * growthFactor * ageFactor);
			const thin = peer.exact_count < 3;
			const uncertainty = (thin ? 0.20 : 0) + (age === null ? 0.10 : 0) + (missingGrowth ? 0.10 : 0);
			const low = fitted ? fitted.low : Math.min(base, money(p.tvl_usd * peer.ratio_low * 0.75 * 0.85 * (0.80 - uncertainty)));
			const high = fitted ? fitted.high : Math.max(base, money(p.tvl_usd * peer.ratio_high * 1.25 * 1.15 * (1.20 + uncertainty)));
			const flags = [];
			if (age === null) flags.push('Tracking date missing');
			if (missingGrowth) flags.push('7-day change missing');
			if (thin) flags.push('Thin category comparables');
			if (!watch.has(p.slug)) flags.push('Parent identity not supplied');
			if (isProduct(p) || ['Chain', 'Payments', 'RWA', 'CeDeFi', 'CDP', 'Governance Incentives'].includes(p.category)) flags.push('Verify issuer and existing assets');
			const farm = farmPlan(p, flags, { peer_count: peer.exact_count, watchlist: watch.has(p.slug) });
			rows.push({ ...p, status: 'No token recorded', watchlist: watch.has(p.slug), rank: 0, age_days: age, implied_value_usd: base, value_low_usd: low, value_high_usd: high, flags, evidence: age === null || missingGrowth ? 'Partial inputs' : thin ? 'Thin peers' : 'Full inputs', model: { ...peer, observed_peer_multiple: peer.multiple, multiple: fitted ? fitted.multiple : peer.multiple, peer_source: fitted ? 'Fitted ' + calibration.fit.kind + '; peers are context' : peer.peer_source, growth_factor: growthFactor, age_factor: ageFactor, implied_multiple: base / p.tvl_usd }, ...farm });
		}
		rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || cmp(a.slug, b.slug));
		rows.forEach((r, i) => { r.rank = i + 1; });
		live.sort((a, b) => (b.mcap_usd || 0) - (a.mcap_usd || 0) || cmp(a.slug, b.slug));
		const covered = rows.filter(r => watch.has(r.slug)).length;
		if (covered !== watch.size) throw new Error('Watchlist contains a token-recorded or unranked protocol; do not silently omit it');
		return { schema: 'prelude/radar/3', tuning, calibration, as_of: input.as_of, source: input.source, floor_usd: input.floor_usd, coverage: { covered, required: watch.size, snapshot_size: protocols.length, candidates: rows.length, live: live.length, comparable_tokens: peers.length, excluded: excluded.length }, methodology: { formula: 'TVL × model multiple × growth factor × tracking-age factor', units: 'Conditional circulating token market-cap analogue in USD, not FDV', growth: calibration.kind === 'calibrated' ? 'exp(fitted coef × bounded 7d change / 100); missing is neutral' : 'Bounded 7d adjustment; heuristic fallback', age: calibration.kind === 'calibrated' ? 'exp(fitted coef × min(3, log1p(days / 365))); missing is neutral' : 'Bounded age adjustment; heuristic fallback', peers: 'Largest non-product per Gecko ID; positive cap. Context/fallback: 0.05–8x ratios, n/(n+5) cohort weight, rest global.', range: calibration.kind === 'calibrated' ? 'Outer-fold log-residual 10th–90th percentiles; wider for missing inputs. Empirical, not forecast.' : 'Peer quartiles and bounded stress band; not a forecast.', limitations: 'TVL is not revenue; cap is not FDV. Tracking is not founding/tokenless history. Fees, supply, unlocks, audits, eligibility and launch intent unknown.' }, rows, live, excluded };
	}

	globalThis.PreludeModel = Object.freeze({ calibrateModel, predictCalibration, buildRadar, validateSnapshot, makePeers, peerModel, farmPlan, quantile, dateValue, isProduct, hasToken });
})();

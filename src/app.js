(() => {
	'use strict';
	const D = globalThis.PRELUDE_DATA, app = document.querySelector('#app');
	if (!D || !globalThis.PreludeModel) {
		app.innerHTML = '<main class="loading"><h1>Build the board first</h1><p>Run node main.ts --input snapshot.json --output out; open out/dashboard/index.html. No network.</p></main>';
		return;
	}
	const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
	const usd = value => value == null ? 'Not reported' : '$' + (value >= 1e9 ? (value / 1e9).toFixed(2) + 'B' : value >= 1e6 ? (value / 1e6).toFixed(1) + 'M' : value >= 1e3 ? (value / 1e3).toFixed(0) + 'K' : Number(value).toFixed(0));
	const pct = value => value == null ? 'Not reported' : (value >= 0 ? '+' : '') + value.toFixed(1) + '%';
	const mult = value => Number(value).toFixed(2) + '×';
	const icon = kind => '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">' + ({ radar: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v10l7-7"/>', method: '<path d="M4 5h16M4 12h16M4 19h16M8 2v6m8 1v6M9 16v6"/>', save: '<path d="M6 3h12v18l-6-4-6 4z"/>', arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>', down: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>', search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>', back: '<path d="M19 12H5m6-6-6 6 6 6"/>' }[kind] || '') + '</svg>';
	let saved;
	try { saved = new Set(JSON.parse(localStorage.getItem('prelude-saved') || '[]').filter(slug => D.rows.some(r => r.slug === slug))); } catch { saved = new Set(); }
	let state = { view: 'radar', scope: 'all', q: '', category: '', chain: '', positive: false, cheap: false, sort: 'value', ascending: false, page: 0, slug: '' };
	const pageSize = 8;
	let pushRoute = false, lastRoute = location.hash;
	function restore() {
		const p = new URLSearchParams(location.hash.slice(1));
		state = { ...state, view: p.get('view') === 'method' ? 'method' : 'radar', scope: ['watch', 'live', 'saved'].includes(p.get('scope')) ? p.get('scope') : 'all', q: p.get('q') || '', category: p.get('category') || '', chain: p.get('chain') || '', positive: p.get('positive') === '1', cheap: p.get('cheap') === '1', sort: p.get('sort') || 'value', ascending: p.get('asc') === '1', page: Math.max(0, Number(p.get('page')) || 0), slug: p.get('protocol') || '' };
	}
	function persist() {
		const p = new URLSearchParams();
		const defaults = { view: 'radar', scope: 'all', sort: 'value' };
		for (const key of ['view', 'scope', 'q', 'category', 'chain', 'sort']) if (state[key] && state[key] !== defaults[key]) p.set(key, state[key]);
		if (state.positive) p.set('positive', '1'); if (state.cheap) p.set('cheap', '1');
		if (state.ascending) p.set('asc', '1'); if (state.page) p.set('page', state.page);
		if (state.slug) p.set('protocol', state.slug);
		const hash = p.size ? '#' + p.toString() : '';
		const url = location.pathname + hash;
		if (pushRoute && location.hash !== hash) history.pushState({ preludeDetail: Boolean(state.slug) }, '', url);
		else history.replaceState(history.state, '', url);
		pushRoute = false; lastRoute = location.hash;
	}
	function filtered() {
		const live = state.scope === 'live';
		let rows = (live ? D.live : D.rows).filter(r => {
			const text = [r.name, r.slug, r.category, ...r.chains].join(' ').toLowerCase();
			return (!state.q || text.includes(state.q.toLowerCase())) && (!state.category || r.category === state.category) && (!state.chain || r.chains.includes(state.chain)) && (state.scope !== 'watch' || r.watchlist) && (state.scope !== 'saved' || saved.has(r.slug)) && (!state.positive || r.change_7d > 0) && (!state.cheap || live || r.plan.gas_high_usd <= 8);
		});
		const key = state.sort === 'tvl' ? 'tvl_usd' : state.sort === 'growth' ? 'change_7d' : state.sort === 'age' ? 'age_days' : live ? 'mcap_usd' : 'implied_value_usd';
		rows.sort((a, b) => {
			if (a[key] == null && b[key] != null) return 1;
			if (b[key] == null && a[key] != null) return -1;
			return ((a[key] || 0) - (b[key] || 0)) * (state.ascending ? 1 : -1) || a.slug.localeCompare(b.slug);
		});
		return rows;
	}
	function calibrationProof(full = false) {
		const c = D.calibration, v = c?.validation;
		if (!v) return '<p id="model-proof">Small peer sample: disclosed heuristic, no validation invented.</p>';
		const intro = `<p id="model-proof">${c.sample_size} token peers · independent 5-fold check. Log error <b>${v.mean_absolute_log_error.toFixed(3)}</b> vs ${v.previous_mean_absolute_log_error.toFixed(3)} previous / ${v.baseline_mean_absolute_log_error.toFixed(3)} baseline. Final fit (all peers): <b data-final-fit="${esc(c.fit.kind)}">${esc(c.fit.kind)}</b>.</p>`;
		if (!full) return intro;
		const choices = v.rows.reduce((counts, r) => { counts[r.selected] = (counts[r.selected] || 0) + 1; return counts; }, {});
		const outer = Object.entries(choices).sort().map(([kind, count]) => `<span data-outer-kind="${esc(kind)}" data-count="${count}">${esc(kind)}: ${count}</span>`).join(' · ');
		return `<div id="calibration-evidence">${intro}<p>Outer-fold choices (held-out tokens): ${outer}. Selection test, not final-fit accuracy.</p><p>${esc(c.note)}</p><p>Inner selection: global, size or signals; outer tokens excluded. Median held-out miss: ${v.median_factor.toFixed(2)}× vs ${v.baseline_median_factor.toFixed(2)}× baseline.</p><p>ln(cap) = ${c.fit.coefficients[0].toFixed(4)} + ${c.fit.coefficients[1].toFixed(4)} × ln(TVL / 100M) + ${c.fit.coefficients[2].toFixed(4)} × growth + ${c.fit.coefficients[3].toFixed(4)} × log age (ridge: 0.5 size, 15 signals; 0.0005 min inner gain).</p></div>`;
	}
	function sidebar() {
		return `<aside class="sidebar"><div class="wordmark"><span class="monogram">p.</span><div>PRELUDE<small>BEFORE THE TOKEN</small></div></div><div class="desk-label">RESEARCH DESK</div><nav aria-label="Main navigation"><button data-view="radar" class="${state.view === 'radar' && state.scope !== 'saved' ? 'active' : ''}">${icon('radar')}<span>Launch radar</span><b>${D.rows.length}</b></button><button data-view="saved" class="${state.scope === 'saved' ? 'active' : ''}">${icon('save')}<span>Saved research</span><b id="saved-count">${saved.size}</b></button><button data-view="method" class="${state.view === 'method' ? 'active' : ''}">${icon('method')}<span>The model</span></button></nav><div class="sidebar-note"><span class="status-dot"></span> SEALED SNAPSHOT<strong>${esc(D.as_of)}</strong><p>DefiLlama protocol records.<br>Offline. Reproducible.<br>Not a live market feed.</p></div><div class="sidebar-foot">A launch is a hypothesis.<br>Not a promise.</div></aside>`;
	}
	function shell() {
		app.innerHTML = `${sidebar()}<div class="workspace"><header class="topbar"><span>RESEARCH / <b id="crumb">LAUNCH RADAR</b></span><div><span class="offline"><i></i> OFFLINE READY</span><span class="edition">EDITION 01</span></div></header><main id="main" tabindex="-1"></main><footer class="footer"><span>PRELUDE / ${D.as_of}</span><span>Research only. Launch, eligibility and rewards unconfirmed.</span><span>Built for make.fun</span></footer></div>`;
		renderMain();
	}
	function renderMain() {
		const row = [...D.rows, ...D.live].find(r => r.slug === state.slug);
		document.querySelector('#crumb').textContent = row ? row.name.toUpperCase() : state.view === 'method' ? 'THE MODEL' : 'LAUNCH RADAR';
		if (row) return row.plan ? renderDetail(row) : renderLiveDetail(row);
		if (state.view === 'method') return renderMethod();
		renderBoard();
	}
	const optionList = (values, selected, all) => `<option value="">${all}</option>` + values.map(v => `<option value="${esc(v)}" ${v === selected ? 'selected' : ''}>${esc(v)}</option>`).join('');
	function renderBoard() {
		const categories = [...new Set([...D.rows, ...D.live].map(r => r.category).filter(Boolean))].sort();
		const chains = [...new Set([...D.rows, ...D.live].flatMap(r => r.chains))].sort();
		document.querySelector('#main').innerHTML = `<section class="masthead"><div><div class="eyebrow">TOKEN LAUNCH INTELLIGENCE</div><h1>Find the signal. <span>Before the token.</span></h1><p>Sealed-snapshot hypotheses. Check assumptions before acting.</p></div><button class="button secondary" data-export>${icon('down')} Export research</button></section><section class="metrics" aria-label="Dataset coverage"><div><span>RANKED CANDIDATES</span><strong>${D.rows.length}<small>No token recorded</small></strong><span class="kpi-bar"><i style="width:${Math.round(D.coverage.covered / Math.max(1, D.rows.length) * 100)}%"></i></span></div><div><span>CORE WATCHLIST</span><strong>${D.coverage.covered}<em>/ ${D.coverage.required}</em><small>All required protocols covered</small></strong><span class="kpi-bar"><i style="width:100%"></i></span></div><div><span>TOKEN-RECORDED RECORDS</span><strong>${D.live.length}<small>Separate from launch candidates</small></strong><span class="kpi-bar"><i style="width:${Math.round(D.coverage.comparable_tokens / Math.max(1, D.live.length) * 100)}%"></i></span></div><div><span>COMPARABLE TOKENS</span><strong>${D.coverage.comparable_tokens}<small>Distinct tokens; cap, not FDV</small></strong><span class="kpi-bar"><i style="width:100%"></i></span></div></section><div id="insights"></div><section class="research-board" aria-label="Protocol research board"><div class="controls"><label class="search-label">${icon('search')}<input id="search" type="search" value="${esc(state.q)}" placeholder="Search protocols, networks or categories" aria-label="Search protocols"></label><label class="select-label"><span>Category</span><select id="category">${optionList(categories, state.category, 'All categories')}</select></label><label class="select-label"><span>Network</span><select id="chain">${optionList(chains, state.chain, 'All networks')}</select></label><label class="select-label sort-label"><span>Sort</span><select id="sort"><option value="value" ${state.sort === 'value' ? 'selected' : ''}>Value · high to low</option><option value="tvl" ${state.sort === 'tvl' ? 'selected' : ''}>TVL · high to low</option><option value="growth" ${state.sort === 'growth' ? 'selected' : ''}>7d change · high to low</option><option value="age" ${state.sort === 'age' ? 'selected' : ''}>Days tracked · oldest</option></select></label></div><div class="filter-line"><div class="chips"><button data-scope="all" class="chip ${state.scope === 'all' ? 'selected' : ''}">All candidates</button><button data-scope="watch" class="chip ${state.scope === 'watch' ? 'selected' : ''}">Core watchlist</button><button data-positive class="chip ${state.positive ? 'selected' : ''}" aria-pressed="${state.positive}">Positive 7d</button><button data-cheap class="chip ${state.cheap && state.scope !== 'live' ? 'selected' : ''}" aria-pressed="${state.cheap && state.scope !== 'live'}" ${state.scope === 'live' ? 'disabled title="Pilot budgets apply to candidates only"' : ''}>Pilot gas ≤ $8</button><button data-scope="live" class="chip ${state.scope === 'live' ? 'selected' : ''}">Token recorded</button></div><button class="text-button" data-clear>Reset filters</button></div><div id="results"></div></section>`;
		renderResults();
	}
	function mapChart(rows) {
		const live = state.scope === 'live', points = rows.filter(r => (live ? r.mcap_usd : r.implied_value_usd) > 0).slice(0, 40);
		if (!points.length) return '<div class="chart-empty">No valued records in this view.</div>';
		const xs = points.map(r => Math.log10(r.tvl_usd)), ys = points.map(r => Math.log10(live ? r.mcap_usd : r.implied_value_usd));
		const x0 = Math.floor(Math.min(...xs)), x1 = Math.max(x0 + 1, Math.ceil(Math.max(...xs)));
		const y0 = Math.floor(Math.min(...ys)), y1 = Math.max(y0 + 1, Math.ceil(Math.max(...ys)));
		const x = v => 60 + (Math.log10(v) - x0) / (x1 - x0) * 610, y = v => 105 - (Math.log10(v) - y0) / (y1 - y0) * 86;
		let svg = '<svg class="value-map" viewBox="0 0 720 140" role="img" aria-label="Top 40 by current sort: TVL vs value, log axes">';
		for (let t = x0; t <= x1; t++) svg += `<path class="gridline" d="M${x(10 ** t)} 14V107"/><text x="${x(10 ** t)}" y="127" text-anchor="middle">${usd(10 ** t)}</text>`;
		for (let t = y0; t <= y1; t++) svg += `<path class="gridline" d="M58 ${y(10 ** t)}H680"/><text x="50" y="${y(10 ** t) + 4}" text-anchor="end">${usd(10 ** t)}</text>`;
		const c = !live && D.calibration?.fit?.coefficients;
		if (c) {
			const minT = Math.min(...points.map(r => r.tvl_usd)), maxT = Math.max(...points.map(r => r.tvl_usd));
			const trend = t => Math.exp(c[0] + c[1] * Math.log(t / 1e8));
			if (maxT > minT) {
				const xA = x(minT), xB = x(maxT), yA = y(trend(minT)), yB = y(trend(maxT));
				svg += `<polygon class="trend-band" points="${xA},${Math.max(12, yA - 11)} ${xB},${Math.max(12, yB - 11)} ${xB},${Math.min(107, yB + 11)} ${xA},${Math.min(107, yA + 11)}"/><line class="trendline" x1="${xA}" y1="${yA}" x2="${xB}" y2="${yB}"/>`;
			}
		}
		svg += points.map((r, i) => `<circle data-open="${esc(r.slug)}" tabindex="0" role="button" aria-label="Open ${esc(r.name)}" cx="${x(r.tvl_usd)}" cy="${y(live ? r.mcap_usd : r.implied_value_usd)}" r="${i < 3 ? 5 : 3.5}" fill="${r.watchlist ? '#18765a' : '#8c6c35'}" fill-opacity=".85"><title>${esc(r.name)} · ${usd(live ? r.mcap_usd : r.implied_value_usd)}</title></circle>`).join('');
		const lead = points[0];
		if (lead) {
			const lx = x(lead.tvl_usd), ly = y(live ? lead.mcap_usd : lead.implied_value_usd);
			svg += `<text class="map-tag" x="${lx > 540 ? lx - 8 : lx + 8}" y="${Math.max(18, ly - 5)}" text-anchor="${lx > 540 ? 'end' : 'start'}">${esc(lead.name)}</text>`;
		}
		return svg + '</svg>';
	}
	function renderResults() {
		const rows = filtered(), live = state.scope === 'live';
		const maxPage = Math.max(0, Math.ceil(rows.length / pageSize) - 1); state.page = Math.min(maxPage, state.page);
		const from = state.page * pageSize, visible = rows.slice(from, from + pageSize);
		const top = rows[0];
		document.querySelector('#insights').innerHTML = `<section class="insight-grid"><div class="map-panel"><div class="panel-heading"><span class="eyebrow">THE VALUE MAP</span><span>Top 40 in current sort · log / log</span></div>${mapChart(rows)}<div class="chart-caption"><span><i class="legend green"></i> Core watchlist <i class="legend gold"></i> Extended coverage${!live && D.calibration?.fit ? ' · Dashed: TVL-only baseline' : ''}</span><span>TVL → / ${live ? 'Recorded market cap' : 'Conditional value'} ↑</span></div></div><div class="thesis-panel"><span class="eyebrow">READ THIS BEFORE YOU FARM</span><h2>Evidence before opportunity.</h2>${calibrationProof()}<button class="text-button" data-view="method">See how the model works ${icon('arrow')}</button></div></section>`;
		const maxValue = Math.max(1, ...D.rows.map(r => r.implied_value_usd));
		const sumTvl = rows.reduce((s, r) => s + r.tvl_usd, 0);
		const isFiltered = state.category || state.chain || state.q || state.positive || state.cheap || state.scope !== 'all';
		document.querySelector('#results').innerHTML = `<div class="results-title"><h2>${live ? 'Recorded tokens' : state.scope === 'saved' ? 'Saved research' : state.scope === 'watch' ? 'The core watchlist' : 'The launch board'} <span id="result-count" data-count="${rows.length}">${rows.length} protocols</span>${isFiltered && rows.length ? `<span class="filter-stat">Cohort TVL ${usd(sumTvl)}</span>` : ''}</h2><span>${live ? 'Observed market cap · NOT launch candidates' : 'Conditional circulating value · NOT FDV'}</span></div>${visible.length ? `<div class="table-scroll"><table id="board-table"><thead><tr><th scope="col">#</th><th scope="col">Protocol / category</th><th scope="col"><button data-sort="value">${live ? 'Recorded market cap' : 'Implied value'} ↕</button></th><th scope="col" class="num-col"><button data-sort="tvl">TVL ↕</button></th><th scope="col" class="num-col"><button data-sort="growth">7d TVL ↕</button></th><th scope="col">${live ? 'Status' : 'Pilot / gas / review'}</th><th scope="col"><span class="sr-only">Save</span></th></tr></thead><tbody>${visible.map((r, i) => `<tr data-row data-category="${esc(r.category)}"><td class="rank">${live ? from + i + 1 : String(r.rank).padStart(2, '0')}</td><td><button class="protocol" data-open="${esc(r.slug)}"><span class="protocol-avatar hue-${(r.name.charCodeAt(0) || 0) % 4}">${esc(r.name.slice(0, 2).toUpperCase())}</span><span><strong>${esc(r.name)}${r.watchlist ? '<i class="core-dot" title="Core watchlist"></i>' : ''}</strong><small>${esc(r.category || 'Unclassified')} <span>·</span> ${esc(r.plan?.chain || r.chains[0] || 'Not reported')}${r.chains.length > 1 ? ' +' + (r.chains.length - 1) : ''}${!live && r.age_days != null ? ' · ' + r.age_days + 'd' : ''}</small></span></button></td><td><strong class="value">${usd(live ? r.mcap_usd : r.implied_value_usd)}</strong>${live ? `<small>${esc(r.symbol || r.gecko_id || 'Token recorded')}</small>` : `<span class="value-track"><i style="width:${Math.max(3, Math.sqrt(r.implied_value_usd / maxValue) * 100)}%"></i></span><small class="range-text">${usd(r.value_low_usd)}–${usd(r.value_high_usd)}</small>`}</td><td class="number">${usd(r.tvl_usd)}</td><td class="number"><span class="delta ${r.change_7d > 0 ? 'positive' : r.change_7d < 0 ? 'negative' : 'muted'}">${pct(r.change_7d)}</span></td><td>${live ? '<span class="token-badge">Token recorded</span>' : `<span class="effort">${r.plan.capital_high_usd ? '$' + r.plan.capital_low_usd + '–' + r.plan.capital_high_usd + ' · $' + r.plan.gas_low_usd + '–' + r.plan.gas_high_usd + ' gas' : 'Research only'}</span><small>${r.plan.total_minutes} min active · ${r.plan.hold_days}d review</small>`}</td><td>${live ? '' : `<button class="save-button ${saved.has(r.slug) ? 'is-saved' : ''}" data-save="${esc(r.slug)}" aria-label="${saved.has(r.slug) ? 'Unsave' : 'Save'} ${esc(r.name)}" aria-pressed="${saved.has(r.slug)}">${icon('save')}</button>`}</td></tr>`).join('')}</tbody></table></div><div class="pagination"><span>Showing ${from + 1}–${from + visible.length} of ${rows.length} · ${live ? 'References, not launch candidates' : 'Open assumptions and six-step plan'}</span><div><button data-page="prev" aria-label="Previous page" ${state.page === 0 ? 'disabled' : ''}>←</button><span>${state.page + 1} / ${maxPage + 1}</span><button data-page="next" aria-label="Next page" ${state.page === maxPage ? 'disabled' : ''}>→</button></div></div>` : '<div class="empty"><h3>No protocols match this view.</h3><p>Broaden filters or search. Bookmarks stay on this device.</p><button class="button" data-clear>Clear filters</button></div>'}`;
		for (const button of document.querySelectorAll('th [data-sort]')) button.closest('th').setAttribute('aria-sort', state.sort === button.dataset.sort ? (state.ascending ? 'ascending' : 'descending') : 'none');
		const labels = { value: 'Value', tvl: 'TVL', growth: '7d change', age: 'Days tracked' };
		for (const option of document.querySelectorAll('#sort option')) option.textContent = labels[option.value] + ' · ' + (state.ascending ? 'low to high' : 'high to low');
		document.querySelector('#announcement').textContent = rows.length + ' protocols match the current filters.';
		persist();
	}
	function peerTable(r) {
		return r.model.peers.length ? `<table class="peer-table"><thead><tr><th>Distinct-token comparable</th><th>Cap / TVL</th></tr></thead><tbody>${r.model.peers.map(p => `<tr><td>${esc(p.name)}<small>${esc(p.symbol || p.token_id)} · ${usd(p.mcap_usd)} market cap</small></td><td>${mult(p.ratio)}${p.ratio !== p.raw_ratio ? '<small>Ratio capped</small>' : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No eligible peers: explicit 0.50× prior, not an invented observation.</p>';
	}
	function renderDetail(r) {
		const factors = [['TVL', usd(r.tvl_usd), 'Observed snapshot'], ['Model multiple', mult(r.model.multiple), r.model.peer_source], ['7d adjustment', mult(r.model.growth_factor), pct(r.change_7d) + ' TVL change'], ['Tracking age', mult(r.model.age_factor), r.age_days == null ? 'Missing · neutral assumption' : r.age_days + ' days tracked']];
		const logSpan = Math.max(0.01, Math.log(r.value_high_usd) - Math.log(Math.max(1, r.value_low_usd)));
		const pinPct = Math.round(Math.min(96, Math.max(4, (Math.log(r.implied_value_usd) - Math.log(Math.max(1, r.value_low_usd))) / logSpan * 100)));
		document.querySelector('#main').innerHTML = `<article id="detail" data-slug="${esc(r.slug)}"><div class="detail-heading"><div><button class="text-button back" data-back>${icon('back')} Back to filtered board</button><div class="eyebrow">PROTOCOL DOSSIER / RANK ${String(r.rank).padStart(2, '0')}</div><h1>${esc(r.name)} <span class="badge">${r.watchlist ? 'Core watchlist' : 'Extended coverage'}</span></h1><p>${esc(r.category)} · ${esc(r.plan.chain)}${r.chains.length > 1 ? ' + ' + (r.chains.length - 1) + ' networks' : ''} · No token recorded as of ${D.as_of}</p></div><button class="button secondary" data-save="${esc(r.slug)}">${icon('save')} ${saved.has(r.slug) ? 'Saved on this device' : 'Save research'}</button></div><section class="detail-summary"><div><span>CONDITIONAL TOKEN VALUE</span><strong>${usd(r.implied_value_usd)}</strong><small>Circulating-cap analogue, not FDV</small></div><div><span>STRESS BAND</span><strong>${usd(r.value_low_usd)}–${usd(r.value_high_usd)}</strong><small>Not a statistical interval or forecast</small></div><div><span>PILOT CAPITAL / GAS</span><strong>${r.plan.capital_high_usd ? '$' + r.plan.capital_low_usd + '–' + r.plan.capital_high_usd : '$0 · research'}</strong><small>Gas estimate $${r.plan.gas_low_usd}–${r.plan.gas_high_usd}; principal at risk</small></div><div><span>TIME COMMITMENT</span><strong>${r.plan.total_minutes} min <em>/ ${r.plan.hold_days}d</em></strong><small>${r.plan.minutes} min setup; review, not unlock</small></div></section><div class="detail-grid"><div class="valuation-column"><section class="panel"><div class="section-title"><span class="eyebrow">01 / WHY THIS NUMBER</span><span class="badge neutral">${esc(r.evidence)}</span></div><h2>A valuation you can take apart.</h2><div class="factors">${factors.map(([label, value, note]) => `<div><span>${label}</span><strong>${value}</strong><small>${esc(note)}</small></div>`).join('')}</div><div class="formula-line">${usd(r.tvl_usd)} × ${mult(r.model.multiple)} × ${mult(r.model.growth_factor)} × ${mult(r.model.age_factor)} = <b>${usd(r.implied_value_usd)}</b></div><div class="band-bar" aria-hidden="true"><i style="left:${pinPct}%"></i></div><div class="range-labels"><span>Low ${usd(r.value_low_usd)}</span><span>Point ${usd(r.implied_value_usd)} (log scale)</span><span>High ${usd(r.value_high_usd)}</span></div><label class="scenario-label" for="scenario">TVL stress; other inputs fixed <output id="scenario-value">${usd(r.implied_value_usd)}</output></label><input id="scenario" type="range" min="-50" max="50" value="0" data-base="${r.implied_value_usd}" data-elasticity="${D.calibration?.fit?.coefficients[1] ?? 1}" aria-label="Scenario TVL change, percent"><div class="range-labels"><span>−50%</span><span>Scenario only · does not rerank</span><span>+50%</span></div></section><section class="panel peer-panel"><div class="section-title"><span class="eyebrow">02 / OBSERVED COMPARABLES</span><span>${r.model.peer_count} distinct tokens</span></div>${peerTable(r)}<p class="small-note">${D.calibration?.kind === 'calibrated' ? 'Context, not fitted multiplier. ' : ''}${r.model.exact_count} exact-category peers. Weight ${(r.model.shrinkage_weight * 100).toFixed(0)}%; remainder: global ${mult(r.model.prior_median)} median. Ratios capped 0.05–8×; up to six largest peers.</p></section><div class="evidence-note"><strong>Before trusting the thesis</strong><p>${esc(r.flags.join(' · ') || 'Age/growth present; launch intent unknown.')}.</p><p>Tracking started ${esc(r.listed_at || 'on an unreported date')}; not founding date or tokenless history. TVL is not revenue.</p></div></div><section class="panel farm-panel"><div class="section-title"><span class="eyebrow">03 / THE FARM PLAYBOOK</span><span class="badge">${esc(r.plan.mode)}</span></div><h2>Check first. Pilot small. Know the exit.</h2><p class="playbook-intro"><b>${esc(r.decision.status)}</b> · ${esc(r.decision.reason)}</p><p class="small-note">TVL ${usd(r.tvl_usd)} · 7d ${pct(r.change_7d)} · ${r.chains.length ? 'Listed chain: ' + esc(r.plan.chain) : 'Listed chain missing'} · Same-category peers: ${r.model.exact_count}</p><ol class="farm-steps">${r.farm_steps.map((s, i) => `<li><span>${String(i + 1).padStart(2, '0')}</span><p><b>${esc(r.step_meta[i].label)}</b><em class="step-pill">${r.step_meta[i].minutes} min</em><em class="step-pill">gas $${r.step_meta[i].gas_low_usd}–${r.step_meta[i].gas_high_usd}</em> ${esc(s.replace(/^[^.]+\.\s*/, ''))}</p></li>`).join('')}</ol><div class="cost-note" id="cost-hurdle"><b>Planning hurdle $${r.plan.cost_hurdle_usd.toFixed(2)}.</b> ${esc(r.plan.hurdle_note)} ${esc(r.plan.caveat)}</div></section></div></article>`;
		persist(); window.scrollTo(0, 0);
	}
	function renderLiveDetail(r) {
		document.querySelector('#main').innerHTML = `<section class="detail-heading"><div><button class="text-button back" data-back>${icon('back')} Back to filtered board</button><div class="eyebrow">REFERENCE RECORD / NOT A LAUNCH CANDIDATE</div><h1>${esc(r.name)}</h1><p>${esc(r.category)} · ${esc(r.chains.join(', '))}</p></div></section><section class="panel"><h2>Token already recorded.</h2><p>Excluded from the launch board. ${esc(r.symbol || '')} ${esc(r.gecko_id || '')}</p><div class="factors"><div><span>Market cap</span><strong>${usd(r.mcap_usd)}</strong></div><div><span>TVL</span><strong>${usd(r.tvl_usd)}</strong></div><div><span>7d TVL</span><strong>${pct(r.change_7d)}</strong></div><div><span>Peer</span><strong>${r.comparable ? 'Included' : 'Excluded'}</strong></div></div><p>Cap is not FDV. Only identified non-product peers train the fit.</p></section>`;
		persist();
	}
	function renderMethod() {
		const m = D.methodology;
		const sections = [
			['00 / HELD-OUT CHECK', 'What survives checking.', calibrationProof(true)],
			['01 / WHAT IS VALUED', 'Circulating market cap, not FDV.', `<p>${esc(m.units)}. No launch probability or reward is estimated.</p><h3>Growth & age</h3><p>${esc(m.growth)}. ${esc(m.age)}.</p><h3>Stress band</h3><p>${esc(m.range)}</p>`],
			['02 / THE COMPARABLES', 'One token, one comparable.', `<p>${esc(m.peers)}</p><h3>No name-based valuations</h3><p>${D.calibration?.fit ? 'Fitted signals; peers are context.' : 'Heuristic: TVL × shrunken peer multiple × growth/age.'} Missing inputs: neutral, wider bands.</p>`],
			['03 / COVERAGE AUDIT', 'Every record has a place.', `<div class="audit-list">${[['Snapshot records',D.coverage.snapshot_size],['No-token candidates',D.rows.length],['Token-recorded',D.live.length],['Products set aside',D.coverage.excluded],['Watchlist covered',D.coverage.covered+' / '+D.coverage.required]].map(([k,v])=>'<div><span>'+k+'</span><b>'+v+'</b></div>').join('')}</div>`],
			['04 / LIMITS THAT MATTER', 'No free-airdrop assumption.', `<p>${esc(m.limitations)}</p><p class="source-text">Source: ${esc(D.source)}</p>`]
		];
		document.querySelector('#main').innerHTML = `<section class="masthead"><div><div class="eyebrow">THE MODEL / NO BLACK BOX</div><h1>Conditional value. <span>Visible assumptions.</span></h1><p>One model.js powers Node and this offline page.</p></div></section><section class="method-equation">TVL <span>×</span> model multiple <span>×</span> growth <span>×</span> tracking age <b>= token-value analogue</b></section><div class="method-grid">${sections.map(([label,title,body])=>'<section class="panel"><span class="eyebrow">'+label+'</span><h2>'+title+'</h2>'+body+'</section>').join('')}</div>`;
		persist();
	}
	function resetFilters() { Object.assign(state, { scope: 'all', q: '', category: '', chain: '', positive: false, cheap: false, sort: 'value', ascending: false, page: 0, slug: '' }); renderBoard(); }
	function exportRows() {
		const live = state.scope === 'live';
		const columns = live ? ['slug', 'name', 'category', 'tvl_usd', 'mcap_usd', 'change_7d', 'symbol'] : ['rank', 'slug', 'name', 'category', 'tvl_usd', 'implied_value_usd', 'value_low_usd', 'value_high_usd', 'change_7d', 'age_days', 'farm_steps'];
		const cell = value => '"' + String(Array.isArray(value) ? value.join(' | ') : value ?? '').replace(/"/g, '""') + '"';
		const text = [columns, ...filtered().map(r => columns.map(k => r[k]))].map(row => row.map(cell).join(',')).join('\r\n');
		const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' })); link.download = 'prelude-' + D.as_of + '.csv'; link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 500);
		document.querySelector('#announcement').textContent = 'Exported the current filtered research as CSV.';
	}
	app.addEventListener('input', event => {
		if (event.target.id === 'search') { state.q = event.target.value; state.page = 0; renderResults(); }
		if (event.target.id === 'scenario') document.querySelector('#scenario-value').textContent = usd(Number(event.target.dataset.base) * Math.pow(1 + Number(event.target.value) / 100, Number(event.target.dataset.elasticity)));
	});
	app.addEventListener('change', event => {
		const key = { category: 'category', chain: 'chain', sort: 'sort' }[event.target.id];
		if (key) { state[key] = event.target.value; state.page = 0; state.ascending = false; renderResults(); }
	});
	app.addEventListener('click', event => {
		const target = event.target.closest('button,[data-open]'); if (!target) return;
		pushRoute = target.hasAttribute('data-open') || target.hasAttribute('data-view');
		if (target.hasAttribute('data-open')) { state.slug = target.dataset.open; renderMain(); }
		else if (target.hasAttribute('data-save')) {
			const slug = target.dataset.save; saved.has(slug) ? saved.delete(slug) : saved.add(slug);
			try { localStorage.setItem('prelude-saved', JSON.stringify([...saved].sort())); } catch { /* Saving still works for this page session. */ }
			document.querySelector('#saved-count').textContent = saved.size;
			state.slug ? renderMain() : renderResults();
		} else if (target.hasAttribute('data-back')) {
			if (history.state?.preludeDetail) history.back();
			else { state.slug = ''; renderMain(); }
		}
		else if (target.hasAttribute('data-view')) {
			state.view = target.dataset.view === 'method' ? 'method' : 'radar'; state.scope = target.dataset.view === 'saved' ? 'saved' : 'all'; state.slug = ''; state.page = 0; shell();
		} else if (target.hasAttribute('data-scope')) { state.scope = target.dataset.scope; state.page = 0; renderBoard(); }
		else if (target.hasAttribute('data-positive')) { state.positive = !state.positive; state.page = 0; renderBoard(); }
		else if (target.hasAttribute('data-cheap')) { state.cheap = !state.cheap; state.page = 0; renderBoard(); }
		else if (target.hasAttribute('data-clear')) resetFilters();
		else if (target.hasAttribute('data-sort')) { state.ascending = state.sort === target.dataset.sort ? !state.ascending : false; state.sort = target.dataset.sort; state.page = 0; renderResults(); }
		else if (target.hasAttribute('data-page')) { state.page += target.dataset.page === 'next' ? 1 : -1; renderResults(); }
		else if (target.hasAttribute('data-export')) exportRows();
	});
	app.addEventListener('keydown', event => { if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('circle[data-open]')) { event.preventDefault(); state.slug = event.target.dataset.open; renderMain(); } });
	document.querySelector('.skip').addEventListener('click', event => { event.preventDefault(); document.querySelector('#main').focus(); });
	const routed = () => { if (location.hash !== lastRoute) { restore(); shell(); } };
	window.addEventListener('popstate', routed);
	window.addEventListener('hashchange', routed);
	restore(); shell();
})();

// Runs the actual offline page in an isolated Chromium/Edge profile.
// No packages: Node's WebSocket talks to the browser's DevTools protocol.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';

const edge = process.env.RADAR_BROWSER || ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].find(existsSync);
if (!edge) throw new Error('Set RADAR_BROWSER to an installed Chromium-compatible browser');
const profile = mkdtempSync(join(tmpdir(), 'prelude-browser-'));
const browser = spawn(edge, ['--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
const wait = ms => new Promise(r => setTimeout(r, ms));
let ws;
try {
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 200 && !existsSync(portFile); i++) await wait(50);
  assert.ok(existsSync(portFile), 'Browser must expose DevTools');
  const port = Number(readFileSync(portFile, 'utf8').split('\n')[0]);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const page = targets.find(t => t.type === 'page');
  assert.ok(page?.webSocketDebuggerUrl);
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', no, { once: true }); });
  let serial = 0; const pending = new Map(); const errors = [], network = [];
  ws.addEventListener('message', event => {
    const message = JSON.parse(String(event.data));
    if (message.id && pending.has(message.id)) { const p = pending.get(message.id); pending.delete(message.id); message.error ? p.reject(new Error(JSON.stringify(message.error))) : p.resolve(message.result); }
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text + ' ' + (message.params.exceptionDetails.exception?.description || ''));
    if (message.method === 'Network.requestWillBeSent' && /^https?:/.test(message.params.request.url)) network.push(message.params.request.url);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++serial; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async expression => {
    const answer = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (answer.exceptionDetails) throw new Error(answer.exceptionDetails.exception?.description || answer.exceptionDetails.text);
    return answer.result.value;
  };
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['http://*', 'https://*'] });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1200, deviceScaleFactor: 1, mobile: false });
  const url = pathToFileURL(resolve('out/dashboard/index.html')).href;
  await send('Page.navigate', { url });
  for (let i = 0; i < 100; i++) { if (await evaluate('Boolean(document.querySelector("#board-table tbody tr[data-row]"))')) break; await wait(50); }
  assert.ok(await evaluate('Boolean(document.querySelector("#board-table tbody tr[data-row]"))'), 'Rendered board rows must exist');
  const rows = await evaluate('globalThis.PRELUDE_DATA.rows.length');
  assert.ok(rows >= 100);
  assert.ok(await evaluate('Boolean(document.querySelector("#model-proof"))'), 'Board must show real held-out model evidence');
  assert.equal(await evaluate('globalThis.PRELUDE_DATA.coverage.covered'), 40);
  const first = await evaluate('document.querySelector("#board-table button[data-open]").dataset.open');
  assert.ok(first);
  const effort = await evaluate('(() => {const r=PRELUDE_DATA.rows.find(r=>r.slug===document.querySelector("#board-table button[data-open]").dataset.open);return {total:r.plan.total_minutes,text:document.querySelector("#board-table tbody tr[data-row]").querySelectorAll("td")[5].textContent};})()');
  assert.ok(effort.text.includes(effort.total+' min') && /active/i.test(effort.text), 'Board must show full active time, not unlabeled setup time');
  mkdirSync('screenshots', { recursive: true });
  const layout = {};
  const capture = async name => {
    await wait(160);
    layout[name] = await evaluate('JSON.stringify({viewport:[innerWidth,innerHeight],bodyHeight:document.body.scrollHeight,overflow:document.documentElement.scrollWidth>innerWidth,tableBottom:document.querySelector("#board-table")?.getBoundingClientRect().bottom,playbookBottom:document.querySelector(".cost-note")?.getBoundingClientRect().bottom})');
    const geometry = JSON.parse(layout[name]);
    assert.ok(!geometry.overflow, 'Capture must fit horizontally');
    if (geometry.tableBottom) assert.ok(geometry.tableBottom <= geometry.viewport[1], 'Board table must fit in screenshot');
    if (geometry.playbookBottom) assert.ok(geometry.playbookBottom <= geometry.viewport[1], 'Whole playbook and hurdle must fit in screenshot');
    const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); writeFileSync(join('screenshots', name), Buffer.from(shot.data, 'base64'));
  };
  await capture('1-board.png');
  await evaluate('document.querySelector("#board-table button[data-open]").click()');
  assert.equal(await evaluate('document.querySelector("#detail").dataset.slug'), first);
  assert.equal(await evaluate('document.querySelectorAll(".farm-steps li").length'), 6);
  assert.ok(await evaluate('document.querySelector("#detail").textContent.toLowerCase().includes("stress band")'));
  assert.ok(await evaluate('Boolean(document.querySelector("#cost-hurdle"))'), 'Detail must expose the actual cost hurdle');
  assert.ok(await evaluate('document.querySelector("#cost-hurdle").textContent.includes(PRELUDE_DATA.rows.find(r=>r.slug===document.querySelector("#detail").dataset.slug).plan.cost_hurdle_usd.toFixed(2))'));
  const scenario = await evaluate('(() => { const input=document.querySelector("#scenario"),r=PRELUDE_DATA.rows.find(x=>x.slug===document.querySelector("#detail").dataset.slug);input.value="50";input.dispatchEvent(new Event("input",{bubbles:true}));return {shown:document.querySelector("#scenario-value").textContent,expected:PreludeModel.predictCalibration({...r,tvl_usd:r.tvl_usd*1.5},PRELUDE_DATA.calibration,PRELUDE_DATA.as_of,PRELUDE_DATA.tuning).value,total:r.plan.total_minutes,header:document.querySelectorAll(".detail-summary>div")[3].querySelector("strong").textContent};})()');
  const displayed = scenario.shown.match(/^\$([\d.]+)([KMB]?)$/);
  assert.ok(displayed, 'Scenario should remain a readable dollar value');
  const scenarioValue=Number(displayed[1])*({K:1e3,M:1e6,B:1e9}[displayed[2]]||1);
  assert.ok(Math.abs(scenarioValue/scenario.expected-1)<.01, 'Scenario must follow fitted elasticity, not a linear placeholder');
  assert.ok(scenario.header.startsWith(scenario.total+' min'), 'Header must show full active time');
  await evaluate('document.querySelector("#scenario").value="0";document.querySelector("#scenario").dispatchEvent(new Event("input",{bubbles:true}))');
  await capture('2-detail.png');
  await evaluate('document.querySelector("[data-back]").click()');
  for (let i = 0; i < 50 && !await evaluate('Boolean(document.querySelector("#board-table"))'); i++) await wait(20);
  await evaluate('document.querySelector("#category").value="Lending";document.querySelector("#category").dispatchEvent(new Event("change",{bubbles:true}))');
  const count = await evaluate('Number(document.querySelector("#result-count").dataset.count)');
  assert.ok(count > 0 && count < rows);
  assert.ok(await evaluate('Array.from(document.querySelectorAll("#board-table tbody tr[data-row]")).every(r=>r.dataset.category==="Lending")'));
  await capture('3-filtered.png');
  await evaluate('document.querySelector("th [data-sort=value]").click()');
  assert.equal(await evaluate('document.querySelector("th [data-sort=value]").closest("th").getAttribute("aria-sort")'), 'ascending', 'Sort direction must be exposed accessibly');
  const values = await evaluate('Array.from(document.querySelectorAll("#board-table button[data-open]")).map(b=>PRELUDE_DATA.rows.find(r=>r.slug===b.dataset.open).implied_value_usd)');
  assert.ok(values.every((v,i)=>!i||v>=values[i-1]), 'Ascending sort must change real row order');
  await evaluate('document.querySelector("th [data-sort=value]").click()');
  await evaluate('document.querySelector("#board-table button[data-open]").click();document.querySelector("[data-back]").click()');
  for (let i = 0; i < 50 && !await evaluate('Boolean(document.querySelector("#board-table"))'); i++) await wait(20);
  assert.equal(await evaluate('document.querySelector("#category").value'), 'Lending', 'Detail navigation must preserve filters');
  await evaluate('document.querySelector("#search").value="zzzz-no-result";document.querySelector("#search").dispatchEvent(new Event("input",{bubbles:true}))');
  assert.ok(await evaluate('Boolean(document.querySelector(".empty"))'));
  await evaluate('document.querySelector("[data-clear]").click()');
  assert.equal(await evaluate('Number(document.querySelector("#result-count").dataset.count)'), rows);
  await evaluate('document.querySelector("[data-scope=live]").click()');
  assert.ok(await evaluate('document.querySelector("#results").textContent.includes("Token recorded")'));
  await evaluate('document.querySelector("[data-view=method]").click()');
  assert.ok(await evaluate('document.querySelector("#main").textContent.includes("not FDV")'));
  assert.ok(await evaluate('Boolean(document.querySelector("#calibration-evidence"))'), 'Method page must explain independent validation and selected coefficients');
  const modelEvidence = await evaluate('(() => {const c=PRELUDE_DATA.calibration,root=document.querySelector("#calibration-evidence");return {final:root.querySelector("[data-final-fit]")?.dataset.finalFit,expectedFinal:c.fit.kind,outer:Object.fromEntries([...root.querySelectorAll("[data-outer-kind]")].map(n=>[n.dataset.outerKind,Number(n.dataset.count)])),expectedOuter:c.validation.rows.reduce((counts,r)=>(counts[r.selected]=(counts[r.selected]||0)+1,counts),{}),text:root.textContent};})()');
  assert.equal(modelEvidence.final, modelEvidence.expectedFinal, 'Page must label the actual final full-sample fit');
  assert.deepEqual(modelEvidence.outer, modelEvidence.expectedOuter, 'Page must distinguish independently held-out model choices');
  assert.match(modelEvidence.text, /final fit|full.sample/i);
  assert.match(modelEvidence.text, /outer.fold choices/i);
  await capture('4-model.png');
  await evaluate('document.querySelector("[data-view=radar]").click()');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await wait(120);
  assert.ok(await evaluate('document.documentElement.scrollWidth<=document.documentElement.clientWidth+1'), 'Mobile page must not overflow horizontally');
  assert.deepEqual(errors, [], 'No browser JavaScript errors');
  assert.deepEqual(network, [], 'No HTTP/HTTPS requests, even with networking blocked');
  console.log(JSON.stringify({ ok: true, candidate_rows: rows, watchlist: '40/40', lending_filter_rows: count, browser_errors: errors, external_requests: network, desktop: [1440, 1200], mobile: [390, 844], layout, screenshots: ['1-board.png', '2-detail.png', '3-filtered.png', '4-model.png'] }, null, 2));
} finally {
  if (ws) ws.close();
  browser.kill();
  await wait(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* Windows may release profile handles after exit. */ }
}

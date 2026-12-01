// Six independent, real-browser regressions from the read-only review.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
const browserPath = process.env.RADAR_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = mkdtempSync(join(tmpdir(), 'prelude-regression-'));
const browser = spawn(browserPath, ['--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
const wait = ms => new Promise(r => setTimeout(r, ms));
const results = [], errors = [], network = [];
let ws;
try {
  for (let i = 0; i < 200 && !existsSync(join(profile, 'DevToolsActivePort')); i++) await wait(50);
  assert.ok(existsSync(join(profile, 'DevToolsActivePort')));
  const port = Number(readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
  const page = (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find(t => t.type === 'page');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((ok, no) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', no, { once: true }); });
  let serial = 0; const pending = new Map();
  ws.addEventListener('message', e => {
    const m = JSON.parse(String(e.data));
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(Error(JSON.stringify(m.error))) : p.resolve(m.result); }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text);
    if (m.method === 'Network.requestWillBeSent' && /^https?:/.test(m.params.request.url)) network.push(m.params.request.url);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const id = ++serial; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async expression => { const a = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (a.exceptionDetails) throw Error(a.exceptionDetails.exception?.description || a.exceptionDetails.text); return a.result.value; };
  const ready = async () => { for (let i = 0; i < 100; i++) { try { if (await ev('document.readyState==="complete"&&Boolean(document.querySelector("#main"))')) return; } catch {} await wait(40); } throw Error('Page did not render'); };
  const url = pathToFileURL(resolve('out/dashboard/index.html')).href;
  const nav = async () => { await send('Page.navigate', { url }); await ready(); await wait(50); };
  const reload = async () => { await send('Page.reload'); await wait(100); await ready(); };
  const click = selector => ev('document.querySelector(' + JSON.stringify(selector) + ').click()');
  const choose = (id, value) => ev('document.getElementById(' + JSON.stringify(id) + ').value=' + JSON.stringify(value) + ';document.getElementById(' + JSON.stringify(id) + ').dispatchEvent(new Event("change",{bubbles:true}))');
  const count = () => ev('Number(document.querySelector("#result-count").dataset.count)');
  const check = async (name, action) => { try { await action(); results.push({ name, pass: true }); } catch (e) { results.push({ name, pass: false, error: e.message }); } };
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['http://*', 'https://*'] });
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await check('mobile page width uses clientWidth, not expanded innerWidth', async () => {
    await nav(); const geometry = await ev('({client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth})');
    assert.equal(geometry.client, 390); assert.ok(geometry.scroll <= geometry.client + 1, JSON.stringify(geometry));
  });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1080, deviceScaleFactor: 1, mobile: false });
  await check('references cannot create unreachable saved research', async () => {
    await nav(); await click('[data-scope=live]');
    assert.equal(await ev('document.querySelectorAll("#board-table [data-save]").length'), 0, 'Reference records must not offer candidate-only bookmarks');
    await ev('localStorage.setItem("prelude-saved",JSON.stringify([PRELUDE_DATA.live[0].slug]))'); await reload();
    assert.equal(await ev('Number(document.querySelector("#saved-count").textContent)'), 0, 'Legacy noncandidate saves must not inflate the sidebar');
    await click('[data-view=radar]'); await click('#board-table [data-save]'); await click('[data-view=saved]');
    assert.equal(await count(), 1); await reload(); assert.equal(await count(), 1);
    await click('#board-table [data-save]'); assert.equal(await count(), 0);
  });
  await check('skip link focuses main without changing filters or route', async () => {
    await nav(); await choose('category', 'Lending'); const before = await count(), hash = await ev('location.hash');
    await ev('document.querySelector(".skip").focus();document.querySelector(".skip").click()'); await wait(100);
    assert.equal(await count(), before); assert.equal(await ev('location.hash'), hash);
    assert.equal(await ev('document.activeElement.id'), 'main');
  });
  await check('browser Back closes a protocol dossier', async () => {
    await nav(); const before = await ev('history.length'); await click('#board-table button[data-open]');
    assert.ok(await ev('history.length') > before, 'Opening a dossier must push a route');
    await ev('history.back()'); await wait(150);
    assert.ok(await ev('Boolean(document.querySelector("#board-table"))'));
    assert.equal(await ev('Boolean(document.querySelector("#detail"))'), false);
  });
  await check('literal search all survives reload and shareable URL', async () => {
    await nav(); await ev('document.querySelector("#search").value="all";document.querySelector("#search").dispatchEvent(new Event("input",{bubbles:true}))');
    const before = await count(); assert.ok(before > 0 && before < 194);
    assert.equal(await ev('new URLSearchParams(location.hash.slice(1)).get("q")'), 'all');
    await reload(); assert.equal(await ev('document.querySelector("#search").value'), 'all'); assert.equal(await count(), before);
  });
  await check('pilot-gas filter is suspended for token references', async () => {
    await nav(); await click('[data-cheap]'); const candidateCount = await count();
    assert.ok(candidateCount > 0 && candidateCount < 194);
    await click('[data-scope=live]'); assert.equal(await count(), 416);
    assert.ok(await ev('document.querySelector("[data-cheap]").disabled'));
    await click('[data-scope=all]'); assert.equal(await count(), candidateCount);
  });
  assert.deepEqual(errors, [], 'No application exceptions'); assert.deepEqual(network, [], 'No external requests');
  const passed = results.filter(r => r.pass).length;
  console.log(JSON.stringify({ passed, total: results.length, results, browser_errors: errors, external_requests: network }, null, 2));
  if (passed !== results.length) process.exitCode = 1;
} finally { if (ws) ws.close(); browser.kill(); await wait(500); try { rmSync(profile, { recursive: true, force: true }); } catch {} }

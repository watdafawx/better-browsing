// Smoke test of the real MV3 extension (dist/better-browsing-ext/) loaded into Chromium: fixture pages only
// (every request is answered by a route, nothing reaches the live sites). Checks per site that the content
// script claims the page (<html data-bb-by="ext">), the settings panel opens through the toolbar popup's
// message, a settings key in the legacy localStorage layout is still read, and for X the DNR block toggle and
// the lazy hls.js injection for Reddit. Run: npm run test:ext
import { chromium } from 'playwright';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { SUB_DOC, NOFEED_DOC } from './lib/reddit-fixtures.mjs';

execFileSync(process.execPath, ['ext/build.js'], { stdio: 'inherit' });
const EXT = path.resolve('dist/better-browsing-ext');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-ext-smoke-'));
const SITES = [
  { site: 'reddit', url: 'https://www.reddit.com/r/test/', tabs: 'https://*.reddit.com/*', panel: '.rbe-us-settings' },
  { site: 'instagram', url: 'https://www.instagram.com/', tabs: 'https://www.instagram.com/*', panel: '.igb-settings' },
  { site: 'x', url: 'https://x.com/explore', tabs: 'https://x.com/*', panel: '.xbb-settings' },
  { site: 'pinterest', url: 'https://www.pinterest.com/', tabs: 'https://*.pinterest.com/*', panel: '.pin-settings' },
];
const page = '<!doctype html><html><head><title>fixture</title></head><body><main style="height:2000px">fixture</main></body></html>';
const checks = {};
let ctx;
try {
  ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  });
  await ctx.route(/^https?:/, r => r.request().resourceType() === 'document'
    ? r.fulfill({ status: 200, contentType: 'text/html', body: page })
    : r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker', { timeout: 15000 });
  const id = new URL(sw.url()).host;
  checks['extension loads, worker is up'] = !!id;

  for (const s of SITES) {
    const p = await ctx.newPage();
    await p.goto(s.url);
    await p.waitForTimeout(500);
    const by = await p.evaluate(() => document.documentElement.getAttribute('data-bb-by'));
    const mark = await p.evaluate(site => localStorage.getItem('bb-ext-' + site), s.site);
    checks[`${s.site}: content script claims the page for the extension`] = by === 'ext' && mark === '1';
    // the same message the toolbar popup sends to a covered tab
    const reply = await sw.evaluate(async url => {
      const [tab] = await chrome.tabs.query({ url });
      return chrome.tabs.sendMessage(tab.id, { type: 'bb-open-settings' });
    }, s.tabs);
    await p.waitForTimeout(300);
    const opened = await p.evaluate(sel => !!document.querySelector(sel)?.shadowRoot, s.panel);
    checks[`${s.site}: bb-open-settings opens the in-page settings panel`] = !!(reply && reply.ok) && opened;
    checks[`${s.site}: the settings panel has the clear-visited button`] = await p.evaluate(sel => [...document.querySelector(sel).shadowRoot.querySelectorAll('button')].some(b => b.textContent.startsWith('Clear visited links')), s.panel);
    await p.close();
  }

  // the toolbar popup page itself: the hub lists the four sites (the active tab is not a covered site)
  const pop = await ctx.newPage();
  await pop.goto(`chrome-extension://${id}/popup/popup.html`);
  await pop.locator('#sites li').nth(3).waitFor({ timeout: 5000 }).catch(() => {});
  checks['popup: hub lists the four sites'] = (await pop.locator('#sites li').count()) === 4;
  await pop.close();

  // visited links: history is optional (not granted on install), and the clear page asks before anything else
  const mf = await sw.evaluate(() => chrome.runtime.getManifest());
  checks['history: optional permission, not granted on install'] = mf.optional_permissions?.includes('history') && !mf.permissions.includes('history');
  const hp = await ctx.newPage();
  await hp.goto(`chrome-extension://${id}/popup/history.html?site=x`);
  checks['history: the clear page asks for access and deletes nothing by itself'] = await hp.getByRole('button', { name: 'Allow history access' }).waitFor({ timeout: 5000 }).then(() => true, () => false);
  await hp.close();

  // X: the block toggle (the message X's bridge sends) adds and removes the three DNR rules; Pinterest has two.
  // scope 'global': this page is a tab too, and a plain block=false from a tab only unblocks that tab
  const ep = await ctx.newPage();
  await ep.goto(`chrome-extension://${id}/popup/popup.html`);
  const set = (site, block) => ep.evaluate(m => chrome.runtime.sendMessage(m), { type: 'bb-ext-set', site, block, scope: 'global' });
  const rules = () => sw.evaluate(() => chrome.declarativeNetRequest.getSessionRules().then(r => r.filter(x => x.id < 3000).map(x => x.id).sort().join()));
  checks['reddit + instagram: verified telemetry/ad rules 3001..3005, 4001..4002 active (3006 retired)'] =
    (await sw.evaluate(() => chrome.declarativeNetRequest.getSessionRules().then(r => r.filter(x => x.id >= 3000).map(x => x.id).sort().join()))) === '3001,3002,3003,3004,3005,4001,4002';
  checks['x: bb-ext-set block=true installs rules 1001..1003'] = (await set('x', true)).blocking === true && (await rules()) === '1001,1002,1003';
  checks['x: bb-ext-get reports the state'] = (await ep.evaluate(() => chrome.runtime.sendMessage({ type: 'bb-ext-get', site: 'x' }))).blocking === true;
  checks['x: legacy xbb-ext-set alias still works (block=false removes the rules)'] =
    (await ep.evaluate(() => chrome.runtime.sendMessage({ type: 'xbb-ext-set', block: false, scope: 'global' }))).blocking === false && (await rules()) === '';
  checks['pinterest: bb-ext-set block=true installs rules 2001..2002 (s.pinimg.com/webapp/, pinterest initiators)'] = (await set('pinterest', true)).blocking === true && (await rules()) === '2001,2002'
    && (await sw.evaluate(() => chrome.declarativeNetRequest.getSessionRules().then(r => r.filter(x => x.id >= 2000 && x.id < 3000).every(x => x.condition.urlFilter === '||s.pinimg.com/webapp/' && x.condition.initiatorDomains.includes('pinterest.com')))));
  checks['pinterest: the pin-ext-set alias removes them again'] =
    (await ep.evaluate(() => chrome.runtime.sendMessage({ type: 'pin-ext-set', block: false, scope: 'global' }))).blocking === false && (await rules()) === '';
  await ep.close();

  // Reddit: reddit/hls.js injected into the content script's world sets globalThis.Hls there (the worker's bb-load-hls)
  const pr = await ctx.newPage();
  await pr.goto('https://www.reddit.com/r/test/'); await pr.waitForTimeout(400);
  const hls = await sw.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ url: 'https://*.reddit.com/*' });
    const before = (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => !!globalThis.Hls, world: 'ISOLATED' }))[0].result;
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['reddit/hls.js'], world: 'ISOLATED' });
    const after = (await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => typeof globalThis.Hls === 'function', world: 'ISOLATED' }))[0].result;
    return { before, after };
  });
  checks['reddit: hls.js is not loaded until asked, then injects Hls into the content world'] = hls.before === false && hls.after === true;
  await pr.close();

  // Reddit Zero-JS (M3): Fast UI on; the fixture's "app" is a /js/concat module that marks the page world
  const appDoc = d => d.replace('</head>', '<script type="module" src="https://www.redditstatic.com/js/concat?prefix=en-US/&chunks=app1"></script></head>');
  await ctx.route(/^https:\/\/(www\.reddit\.com|www\.redditstatic\.com|www\.google\.com|accounts\.google\.com)\//, r => {
    const u = new URL(r.request().url());
    if (u.host === 'www.redditstatic.com' && u.pathname === '/js/concat') return r.fulfill({ status: 200, contentType: 'text/javascript', body: 'window.__app = (window.__app || 0) + 1;' });
    if (r.request().resourceType() !== 'document') return r.fulfill({ status: 200, contentType: 'text/plain', body: '' });
    if (u.pathname === '/r/testsub/') return r.fulfill({ status: 200, contentType: 'text/html', body: appDoc(SUB_DOC) });
    return r.fulfill({ status: 200, contentType: 'text/html', body: appDoc(NOFEED_DOC) });
  });
  await ctx.addInitScript(() => {
    if (location.host !== 'www.reddit.com') return;
    try {
      const s = { fastUi: true };
      localStorage.setItem('rbe-settings-snapshot', JSON.stringify(s));
      const st = JSON.parse(localStorage.getItem('rbe-userscript-storage') || '{}');
      st.sync = st.sync || {}; st.sync.settings = Object.assign({}, st.sync.settings || {}, s);
      localStorage.setItem('rbe-userscript-storage', JSON.stringify(st));
    } catch {}
  });
  const zp = await ctx.newPage();
  const redditRules = () => sw.evaluate(() => chrome.declarativeNetRequest.getSessionRules().then(r => r.filter(x => x.id >= 3010 && x.id < 3100)));
  const zstate = () => zp.evaluate(() => ({ app: window.__app || 0, fast: document.documentElement.getAttribute('data-rbe-fast'), blk: document.documentElement.getAttribute('data-rbe-ext-block'),
    cards: document.querySelector('rbe-fast')?.shadowRoot?.querySelectorAll('.card').length || 0, nav: performance.getEntriesByType('navigation')[0]?.type }));
  const until = async (fn, ms = 8000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await zp.waitForTimeout(150); } };
  await zp.goto('https://www.reddit.com/r/testsub/');
  const first = await zstate();
  const enabled = await until(async () => (await redditRules()).length === 4);
  const rs = await redditRules();
  checks['reddit zero-js: an unblocked owned load runs the app, shows posts, then enables rules 3010..3013 (app bundles, Google sign-in, reCAPTCHA)'] =
    first.app === 1 && first.fast === 'sub' && first.cards > 0 && !!enabled && rs.find(x => x.id === 3010)?.condition.urlFilter === '||www.redditstatic.com/js/concat'
    && rs.every(x => x.condition.initiatorDomains.includes('reddit.com'));
  await zp.reload();
  await until(async () => (await zstate()).cards > 0);
  const blocked = await zstate();
  checks['reddit zero-js: the next load blocks the app; Fast UI renders from the inert markup'] = blocked.app === 0 && blocked.blk === '1' && blocked.cards > 0;
  await zp.keyboard.press('Alt+Shift+R');
  await until(async () => { try { const s = await zstate(); return s.fast === 'native' && s.app === 1; } catch { return false; } });
  const nat = await zstate();
  const tabId = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://www.reddit.com/r/testsub/*' }))[0]?.id);
  const excl = (await redditRules()).every(x => (x.condition.excludedTabIds || []).includes(tabId));
  checks['reddit zero-js: Alt+Shift+R unblocks this tab only and reloads into Reddit\'s app'] = nat.fast === 'native' && nat.app === 1 && !nat.blk && excl && (await redditRules()).length === 4;
  await zp.keyboard.press('Alt+Shift+R');
  await until(async () => { try { return (await zstate()).fast === 'sub' && (await redditRules()).every(x => !(x.condition.excludedTabIds || []).includes(tabId)); } catch { return false; } });
  checks['reddit zero-js: back to Fast UI re-enables the rules for this tab'] = (await redditRules()).every(x => !(x.condition.excludedTabIds || []).includes(tabId));
  await zp.reload();
  await until(async () => (await zstate()).blk === '1');
  await zp.goto('https://www.reddit.com/r/testsub/about/');
  await until(async () => { try { const s = await zstate(); return s.nav === 'reload' && s.app === 1; } catch { return false; } });
  const about = await zstate();
  checks['reddit zero-js: a page Fast UI does not own, loaded blocked, is unblocked and reloaded once into the app'] = about.nav === 'reload' && about.app === 1 && !about.fast && !about.blk;
  await zp.close();

  // clear visited, end to end: a copy of the build with `history` granted (Playwright cannot answer the prompt)
  await ctx.close(); ctx = null;
  const HEXT = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-ext-history-'));
  try {
    fs.cpSync(EXT, HEXT, { recursive: true });
    const m = JSON.parse(fs.readFileSync(path.join(HEXT, 'manifest.json'), 'utf8'));
    m.permissions.push('history'); delete m.optional_permissions;
    fs.writeFileSync(path.join(HEXT, 'manifest.json'), JSON.stringify(m));
    ctx = await chromium.launchPersistentContext(path.join(HEXT, '_profile'), { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${HEXT}`, `--load-extension=${HEXT}`] });
    await ctx.route(/^https?:/, r => r.fulfill({ status: 200, contentType: 'text/html', body: page }));
    let [hsw] = ctx.serviceWorkers();
    if (!hsw) hsw = await ctx.waitForEvent('serviceworker', { timeout: 15000 });
    await hsw.evaluate(async () => { for (const url of ['https://x.com/hashtag/oops', 'https://x.com/a/status/1', 'https://example.com/x.com']) await chrome.history.addUrl({ url }); });
    const hx = await ctx.newPage();
    await hx.goto('https://x.com/explore'); await hx.waitForTimeout(500);
    await hsw.evaluate(async () => { const [tab] = await chrome.tabs.query({ url: 'https://x.com/*' }); await chrome.tabs.sendMessage(tab.id, { type: 'bb-open-settings' }); });
    const left = () => hsw.evaluate(async () => (await chrome.history.search({ text: '', startTime: 0 })).map(e => e.url).sort());
    const before = await left();
    await hx.getByRole('button', { name: /Clear visited links/ }).click();
    const del = hx.getByRole('button', { name: /^Delete \d+ pages? from history/ });
    await del.waitFor({ timeout: 5000 });
    checks['history: the first click only counts'] = (await left()).length === before.length;
    await del.click();
    await hx.getByRole('button', { name: /^Deleted \d+/ }).waitFor({ timeout: 5000 });
    const after = await left();
    checks["history: the second click deletes this site's pages only, in the same tab"] = after.join() === 'https://example.com/x.com' && !ctx.pages().some(p => p.url().startsWith('chrome-extension'));
  } finally {
    await ctx?.close(); ctx = null;
    fs.rmSync(HEXT, { recursive: true, force: true });
  }
} catch (e) {
  console.error(e);
  checks['no exception'] = false;
} finally {
  await ctx?.close();
  fs.rmSync(profile, { recursive: true, force: true });
}
let failed = 0;
for (const [name, ok] of Object.entries(checks)) { console.log((ok ? 'PASS ' : 'FAIL ') + name); if (!ok) failed++; }
process.exit(failed ? 1 : 0);

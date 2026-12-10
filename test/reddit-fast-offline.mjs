// Offline test for the Reddit Fast UI shell, Milestone 1 (src/content/fast/flag.js, shell.js, render.js, vlist.js,
// writes.js): loads dist/better-browsing-reddit.user.js into Chromium (or Firefox with BROWSER=firefox) on a mock
// www.reddit.com built from test/lib/reddit-fixtures.mjs, so it never touches live Reddit.
// Off never mounts; on mounts over Reddit's page with 0 requests for the first page, pages with Reddit's own load-after
// URLs, writes (vote, save, hide + Undo, join) replay the shape Reddit's page was seen sending, with rollback on failure;
// in-app navigation (sub links, sorts, Back to the exact pixel with no request), a learned reload partial keeps the sub
// header, streamed documents, the lightbox paging through our list, keys, every escape hatch, and a drifting route
// handed back to Reddit. Run: npm run test:reddit:fast
import { chromium, firefox } from 'playwright';
import path from 'path';
import fs from 'fs';
import { HOME_DOC, HOME_NEXT, HOME_NEXT2, HOME_P2, HOME_P3, HOME_RELOAD, RELOAD_P1, SUB_DOC, SUB_RELOAD, SUB_RELOAD_P, SUB_NEXT, NOFEED_DOC, STREAM_DOC } from './lib/reddit-fixtures.mjs';

const usFile = path.resolve(process.argv[2] || process.env.US_FILE || 'dist/better-browsing-reddit.user.js');
if (!fs.existsSync(usFile)) { console.log('FAIL userscript built: ' + usFile + ' missing (npm run build)'); process.exit(1); }
const FF = process.env.BROWSER === 'firefox';
const browser = await (FF ? firefox : chromium).launch();
const ok = {}, r = {};
const check = (name, cond, detail) => { ok[name] = !!cond; r[name] = detail; };

// ---------- fake backend ----------
const reqs = [];
const writes = [];
const state = { failWrites: false, joined: false };
async function serve(route) {
  const req = route.request();
  const u = new URL(req.url());
  const rel = u.pathname + u.search;
  if (/\.(png|jpe?g|webp|gif|m3u8|mp4|vtt)$/i.test(u.pathname) || /redd\.it|redditmedia|redditstatic|evil\.test|youtube/.test(u.host)) return route.fulfill({ status: 204, body: '' });
  reqs.push({ m: req.method(), url: rel });
  const html = (body, status = 200) => route.fulfill({ status, headers: { 'content-type': 'text/html; charset=utf-8' }, body });
  if (u.pathname === '/svc/shreddit/graphql') {
    let body = null;
    try { body = JSON.parse(req.postData() || 'null'); } catch {}
    writes.push(body);
    const sub = body && body.variables && body.variables.input && body.variables.input.inputs;
    if (sub && !state.failWrites) state.joined = sub[0].subscribeState === 'SUBSCRIBED';
    if (state.failWrites) return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":{"result":{"ok":true}}}' });
  }
  if (rel === '/' || rel === '/?rbe=native') return html(HOME_DOC);
  if (rel === HOME_NEXT) return html(HOME_P2);
  if (rel === HOME_NEXT2) return html(HOME_P3);
  if (rel === HOME_RELOAD) return html(RELOAD_P1);
  if (/^\/r\/testsub\/((hot|new|top|rising)\/)?$/.test(rel)) return html(state.joined ? SUB_DOC.replace('router-name="subreddit"', 'router-name="subreddit" is-subscribed=""') : SUB_DOC);
  if (rel === SUB_RELOAD) return html(SUB_RELOAD_P);
  if (rel === SUB_NEXT) return html(HOME_P3);
  if (rel === '/r/streamsub/') return html(STREAM_DOC);
  if (rel === '/r/broken/') return html(NOFEED_DOC);
  return html('not found', 404);
}

async function newPage(settings) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.route(/reddit\.com|redd\.it|redditmedia|redditstatic|evil\.test|youtube\.com/, serve);
  await ctx.addInitScript(s => {
    try {
      localStorage.setItem('rbe-settings-snapshot', JSON.stringify(s));
      const st = JSON.parse(localStorage.getItem('rbe-userscript-storage') || '{}');
      st.sync = st.sync || {}; st.sync.settings = Object.assign({}, st.sync.settings || {}, s);
      localStorage.setItem('rbe-userscript-storage', JSON.stringify(st));
    } catch {}
  }, settings);
  await ctx.addInitScript({ path: usFile });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  return { ctx, page };
}
const errors = [];
const mark = () => reqs.length;
const since = i => reqs.slice(i);
const shadow = 'rbe-fast';

// ---------- off: never mounts ----------
{
  const { ctx, page } = await newPage({ fastUi: false });
  await page.goto('https://www.reddit.com/');
  await page.waitForFunction(() => window.RBE && RBE.fast && RBE.fast.routeOf);
  await page.waitForTimeout(300);
  const off = await page.evaluate(() => ({ attr: document.documentElement.getAttribute('data-rbe-fast'), host: !!document.querySelector('rbe-fast'),
    app: getComputedStyle(document.querySelector('shreddit-app')).display }));
  check('off: no attribute, no shell, Reddit\'s page shown', off.attr === null && !off.host && off.app !== 'none', off);
  await ctx.close();
}

const { ctx, page } = await newPage({ fastUi: true, viewerMode: 'lightbox' });
const E = (fn, arg) => page.evaluate(fn, arg);
const card = id => page.locator(`${shadow} .card[data-id="t3_${id}"]`);
const alive = () => E(() => window.__alive === 1);
try {
  // ---------- mount over the landed page ----------
  let i = mark();
  await page.goto('https://www.reddit.com/');
  await page.waitForFunction(() => document.querySelector('rbe-fast')?.shadowRoot?.querySelector('.card'), null, { timeout: 10000 });
  await E(() => { window.__alive = 1; });
  const m = await E(() => ({ attr: document.documentElement.getAttribute('data-rbe-fast'), app: getComputedStyle(document.querySelector('shreddit-app')).display,
    host: getComputedStyle(document.querySelector('rbe-fast')).visibility, ids: [...document.querySelector('rbe-fast').shadowRoot.querySelectorAll('.card')].map(c => c.dataset.id) }));
  check('mount: route home, Reddit\'s page hidden, the shell visible', m.attr === 'home' && m.app === 'none' && m.host === 'visible', m);
  // the 8-post first page is shorter than the screen, so the next page follows at once, as on Reddit
  check('mount: the first page costs 0 requests (read from the landed document; only Reddit\'s load-after follows)', since(i).every(x => x.url === '/' || x.url === HOME_NEXT) && since(i).filter(x => x.url === '/').length === 1, since(i));
  check('mount: cards in feed order, the ad dropped', m.ids[0] === 't3_aaa001' && !m.ids.includes('t3_adv001'), m.ids);
  const seek = async id => { await E(() => scrollTo(0, 0)); for (let n = 0; n < 40 && !(await card(id).count()); n++) { await E(() => scrollBy(0, 300)); await page.waitForTimeout(60); } return card(id); };
  const shapes = { veil: await (await seek('aaa002')).locator('.veil').count(), play: await (await seek('aaa003')).locator('[data-act=play]').count(),
    strong: await (await seek('aaa005')).locator('.tx strong').count(), script: await (await seek('aaa005')).locator('script').count() };
  check('cards: NSFW gallery veiled, video has a play button, text preview sanitized', shapes.veil === 1 && shapes.play === 1 && shapes.strong === 1 && !shapes.script, shapes);

  // ---------- paging with Reddit's own URLs ----------
  i = mark();
  for (let n = 0; n < 30 && !reqs.slice(i).some(x => x.url === HOME_NEXT2); n++) { await E(() => scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(150); }
  await page.waitForTimeout(300);
  const st = await E(() => RBE.fast.state());
  const feedReqs = reqs.filter(x => x.url.startsWith('/svc/shreddit/feeds/')).map(x => x.url);
  check('paging: the load-after URLs as Reddit wrote them, one request each, then the end', feedReqs.join() === [HOME_NEXT, HOME_NEXT2].join() && st.posts === 10 && !st.next, { feedReqs, st });

  // ---------- learn the write shapes the way Reddit's page would teach them ----------
  await E(async () => {
    document.cookie = 'csrf_token=tok123; path=/';
    const send = body => fetch('/svc/shreddit/graphql', { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: JSON.stringify(body) });
    await send({ operation: 'UpdatePostVoteState', variables: { input: { postId: 't3_zzz999', voteState: 'NONE' } }, csrf_token: 'tok123' });
    await send({ operation: 'UpdatePostSaveState', variables: { input: { postId: 't3_zzz999', saveState: 'NONE' } }, csrf_token: 'tok123' });
    await send({ operation: 'UpdatePostHideState', variables: { input: { postId: 't3_zzz999', hideState: 'NONE' } }, csrf_token: 'tok123' });
    await send({ operation: 'UpdateSubredditSubscriptions', variables: { input: { inputs: [{ subredditId: 't5_zzz999', subscribeState: 'NONE' }] } }, csrf_token: 'tok123' });
  });
  check('writes: all four learned', await E(() => ['vote', 'save', 'hide', 'join'].every(a => RBE.fast.writes.can(a))), await E(() => Object.keys(RBE.fast.api.writes())));
  writes.length = 0;

  // ---------- vote ----------
  await E(() => scrollTo(0, 0));
  await page.waitForTimeout(200);
  const vote = card('aaa001').locator('.vote');
  await card('aaa001').locator('[data-act=up]').click();
  await page.waitForTimeout(300);
  const w1 = writes.at(-1);
  check('vote: Reddit\'s request shape with the real id, UP and the csrf cookie', w1 && w1.operation === 'UpdatePostVoteState' && w1.variables.input.postId === 't3_aaa001' &&
    w1.variables.input.voteState === 'UP' && w1.csrf_token === 'tok123', w1);
  check('vote: the pill turns up and the score counts the vote', (await vote.getAttribute('class')).includes('up') && (await vote.innerText()).includes('43'), await vote.innerText());
  await card('aaa001').locator('[data-act=up]').click();
  await page.waitForTimeout(300);
  check('vote: a second click clears it (NONE)', writes.at(-1).variables.input.voteState === 'NONE' && !(await vote.getAttribute('class')).includes(' up') && (await vote.innerText()).includes('42'), writes.at(-1));

  // ---------- save: failure rolls back, then succeeds ----------
  state.failWrites = true;
  await card('aaa001').locator('[data-act=save]').click();
  await page.waitForTimeout(400);
  const toast = await E(() => document.getElementById('rbe-toast')?.textContent || '');
  check('save: an HTTP 500 rolls back and says so', (await card('aaa001').locator('[data-act=save]').innerText()) === 'Save' && /failed/i.test(toast), toast);
  state.failWrites = false;
  await card('aaa001').locator('[data-act=save]').click();
  await page.waitForTimeout(300);
  check('save: SAVED sent, button says Saved', writes.at(-1).variables.input.saveState === 'SAVED' && (await card('aaa001').locator('[data-act=save]').innerText()) === 'Saved', writes.at(-1));
  await card('aaa001').locator('[data-act=save]').click();
  await page.waitForTimeout(300);

  // ---------- hide + Undo ----------
  await card('aaa001').locator('[data-act=hide]').click();
  await page.waitForTimeout(300);
  check('hide: HIDDEN sent, the card collapses to an Undo row', writes.at(-1).variables.input.hideState === 'HIDDEN' && await card('aaa001').locator('.hiddenrow').count() === 1, writes.at(-1));
  await card('aaa001').locator('[data-act=unhide]').click();
  await page.waitForTimeout(300);
  check('hide: Undo sends NONE and the card comes back', writes.at(-1).variables.input.hideState === 'NONE' && await card('aaa001').locator('.ti').count() === 1, writes.at(-1));

  // ---------- in-app navigation ----------
  await E(() => scrollTo(0, 400));
  await page.waitForTimeout(200);
  const homeY = await E(() => scrollY);
  i = mark();
  await E(() => document.querySelector('rbe-fast').shadowRoot.querySelector('.card[data-id="t3_aaa001"] a.sub').click());   // no scroll first: Back must return to 400
  await page.waitForFunction(() => location.pathname === '/r/testsub/' && document.querySelector('rbe-fast').shadowRoot.querySelector('.subhdr h1'));
  await page.waitForTimeout(200);
  const hdr = await E(() => { const s = document.querySelector('rbe-fast').shadowRoot; return { h1: s.querySelector('.subhdr h1').textContent, meta: s.querySelector('.subhdr .meta')?.textContent || '', join: s.querySelector('.join')?.textContent, attr: document.documentElement.getAttribute('data-rbe-fast') }; });
  const docs = rs => rs.filter(x => !x.url.startsWith('/svc/'));
  check('navigate: a sub link loads the sub in place (no page load), one request for its document', await alive() && since(i)[0]?.url === '/r/testsub/' && docs(since(i)).length === 1 && hdr.attr === 'sub', { reqs: since(i), hdr });
  check('sub header: name, weekly visitors, Join', hdr.h1 === 'r/testsub' && /414K|414k|414,429|414\.4K/i.test(hdr.meta) && hdr.join === 'Join', hdr);
  await page.locator(`${shadow} .join`).click();
  await page.waitForTimeout(300);
  const wj = writes.at(-1);
  check('join: SUBSCRIBED for the sub\'s id, button says Joined', wj.operation === 'UpdateSubredditSubscriptions' && wj.variables.input.inputs[0].subredditId === 't5_test1' &&
    wj.variables.input.inputs[0].subscribeState === 'SUBSCRIBED' && (await page.locator(`${shadow} .join`).innerText()) === 'Joined', wj);
  i = mark();
  await page.locator(`${shadow} .chip`, { hasText: 'New' }).click();
  await page.waitForFunction(() => location.pathname === '/r/testsub/new/');
  await page.waitForTimeout(300);
  check('sort chip: /r/testsub/new/ in place, Joined kept', await alive() && since(i)[0]?.url === '/r/testsub/new/' && docs(since(i)).length === 1 && (await page.locator(`${shadow} .join`).innerText()) === 'Joined', since(i));
  i = mark();
  await page.goBack(); await page.waitForTimeout(250);
  await page.goBack(); await page.waitForTimeout(400);
  const back = await E(() => ({ path: location.pathname, y: scrollY, attr: document.documentElement.getAttribute('data-rbe-fast') }));
  check('Back twice: Home at the exact pixel, no request, no page load', await alive() && back.path === '/' && back.attr === 'home' && Math.abs(back.y - homeY) <= 1 && since(i).length === 0, { back, homeY, reqs: since(i) });

  // ---------- a learned reload partial keeps the sub header ----------
  await page.reload();
  await page.waitForFunction(() => document.querySelector('rbe-fast')?.shadowRoot?.querySelector('.card'));
  await E(() => { window.__alive = 1; });
  i = mark();
  await E(() => RBE.fast.go('/r/testsub/'));
  await page.waitForFunction(() => document.querySelector('rbe-fast').shadowRoot.querySelector('.card[data-id="t3_eee001"]'), null, { timeout: 5000 });
  const h2 = await E(() => { const s = document.querySelector('rbe-fast').shadowRoot; return { meta: s.querySelector('.subhdr .meta')?.textContent || '', join: s.querySelector('.join')?.textContent }; });
  check('reload partial: the learned URL instead of the document, header (counts, Joined) from the cache', since(i)[0]?.url === SUB_RELOAD && !docs(since(i)).length && h2.meta && h2.join === 'Joined', { reqs: since(i), h2 });

  // ---------- streamed document ----------
  await E(() => RBE.fast.go('/r/streamsub/'));
  await page.waitForFunction(() => document.querySelector('rbe-fast').shadowRoot.querySelector('.card[data-id="t3_fff001"]'), null, { timeout: 5000 }).catch(() => {});
  check('streamed document: posts inside <template for> chunks are shown', await card('fff001').count() === 1 && await card('fff002').count() === 1 && await alive(), await E(() => RBE.fast.state()));

  // ---------- lightbox through our list ----------
  await E(() => RBE.fast.go('/'));
  await page.waitForTimeout(300);
  await E(() => scrollTo(0, 0));
  i = mark();
  await card('aaa001').locator('.ti').click();
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-rbe-lb'), null, { timeout: 5000 }).catch(() => {});
  const lbOpen = await E(() => document.documentElement.hasAttribute('data-rbe-lb'));
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(300);
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  const lb = await E(() => ({ open: document.documentElement.hasAttribute('data-rbe-lb'), sel: document.querySelector('rbe-fast').shadowRoot.querySelector('.card.sel')?.dataset.id }));
  check('lightbox: a title opens it, arrows step through our posts, Esc closes on the post reached', lbOpen && !lb.open && lb.sel && lb.sel !== 't3_aaa001', lb);
  // the image viewer's comment panel keeps its own JSON calls (FAST-UI-PLAN.md "The rule"); the items come from our model
  check('lightbox: no info.json for its items (data from our model)', !since(i).some(x => /\/api\/info|by_id/.test(x.url)), since(i));

  // ---------- keys ----------
  const keys = await E(() => {
    const k = (key, code) => { const e = new KeyboardEvent('keydown', { key, code, bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return e.defaultPrevented; };
    const s = document.querySelector('rbe-fast').shadowRoot;
    const before = s.querySelector('.card.sel')?.dataset.id;
    const j = k('j', 'KeyJ');
    return { j, moved: s.querySelector('.card.sel')?.dataset.id !== before, space: k(' ', 'Space'), digit: k('1', 'Digit1'), letter: k('x', 'KeyX') };
  });
  check('keys: j moves the selection; Space and digits pass through; other letters never reach Reddit', keys.j && keys.moved && !keys.space && !keys.digit && keys.letter, keys);

  // ---------- escape hatches ----------
  await page.locator(`${shadow} [data-act=native]`).click();
  await page.waitForTimeout(300);
  const nat = await E(() => ({ attr: document.documentElement.getAttribute('data-rbe-fast'), app: getComputedStyle(document.querySelector('shreddit-app')).display, pill: !!document.getElementById('rbe-fast-pill'), host: getComputedStyle(document.querySelector('rbe-fast')).display }));
  check('Native: Reddit\'s page shown at once, the shell hidden, the ⚡ pill offered', nat.attr === 'native' && nat.app !== 'none' && nat.host === 'none' && nat.pill && await alive(), nat);
  await page.locator('#rbe-fast-pill').click();
  await page.waitForTimeout(300);
  check('pill: back to Fast UI without a page load', await alive() && (await E(() => document.documentElement.getAttribute('data-rbe-fast'))) === 'home' && !(await E(() => !!document.getElementById('rbe-fast-pill'))), null);
  await page.keyboard.press('Alt+Shift+KeyR');
  await page.waitForTimeout(300);
  const a1 = await E(() => document.documentElement.getAttribute('data-rbe-fast'));
  await page.keyboard.press('Alt+Shift+KeyR');
  await page.waitForTimeout(300);
  const a2 = await E(() => document.documentElement.getAttribute('data-rbe-fast'));
  check('Alt+Shift+R: out to Reddit and back, no page load', a1 === 'native' && a2 === 'home' && await alive(), { a1, a2 });
  await page.goto('https://www.reddit.com/?rbe=native');
  await page.waitForFunction(() => document.getElementById('rbe-fast-pill'), null, { timeout: 5000 }).catch(() => {});
  const q = await E(() => ({ attr: document.documentElement.getAttribute('data-rbe-fast'), pill: !!document.getElementById('rbe-fast-pill') }));
  await page.locator('#rbe-fast-pill').click();
  await page.waitForURL('https://www.reddit.com/');
  await page.waitForFunction(() => document.querySelector('rbe-fast')?.shadowRoot?.querySelector('.card'), null, { timeout: 5000 }).catch(() => {});
  check('?rbe=native: Reddit\'s page for this load; the pill drops the parameter and comes back', q.attr === 'native' && q.pill && (await E(() => document.documentElement.getAttribute('data-rbe-fast'))) === 'home', q);

  // ---------- a route that drifts goes back to Reddit ----------
  await page.goto('https://www.reddit.com/r/broken/');
  await page.waitForFunction(() => /sub/.test(sessionStorage.getItem('rbe-fast-broken') || ''), null, { timeout: 8000 }).catch(() => {});
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(500);
  const dr = await E(() => ({ broken: sessionStorage.getItem('rbe-fast-broken'), attr: document.documentElement.getAttribute('data-rbe-fast') }));
  check('drift: a sub document without a feed marks the route broken and shows Reddit\'s page', /shreddit-feed/.test(dr.broken || '') && dr.attr === null, dr);

  // ---------- the rule ----------
  const json = reqs.filter(x => /^\/(r\/[^/]+\/)?((best|hot|new|top|rising|controversial)\/?)?\.json|^\/(r\/[^/]+\/)?(best|hot|new|top|rising)\.json|\/api\/info|\/by_id\//.test(x.url));
  check('the rule: no JSON listing or info.json for any feed', json.length === 0, json);
  check('no page errors', errors.length === 0, errors);
} catch (e) {
  check('test ran to the end', false, String(e && e.stack || e));
}

await ctx.close();
await browser.close();
let fail = 0;
for (const [name, pass] of Object.entries(ok)) {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (pass ? '' : '  ' + JSON.stringify(r[name])?.slice(0, 600)));
  if (!pass) fail++;
}
console.log(`\n${Object.keys(ok).length - fail}/${Object.keys(ok).length} passed (${FF ? 'firefox' : 'chromium'})`);
process.exit(fail ? 1 : 0);

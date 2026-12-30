// Offline test for the Reddit Fast UI shell, Milestone 1 (src/content/fast/flag.js, shell.js, render.js, vlist.js,
// writes.js): loads dist/better-browsing-reddit.user.js into Chromium (or Firefox with BROWSER=firefox) on a mock
// www.reddit.com built from test/lib/reddit-fixtures.mjs, so it never touches live Reddit.
// Off never mounts; on mounts over Reddit's page with 0 requests for the first page, pages with Reddit's own load-after
// URLs, writes (vote, save, hide + Undo, join) replay the shape Reddit's page was seen sending, with rollback on failure;
// in-app navigation (sub links, sorts, Back to the exact pixel with no request), a learned reload partial keeps the sub
// header, streamed documents, the lightbox paging through our list, keys, every escape hatch, and a drifting route
// handed back to Reddit. M2: profiles (header, tabs, posts and comments in one list, paging, the comment opening its
// thread / its context) and search (the top bar, lite results, voting one, sorts, Back, in a sub, no results, a landed
// search page with 0 first-page requests); a profile that fails goes to Reddit alone and the route stays ours.
// Run: npm run test:reddit:fast
import { chromium, firefox } from 'playwright';
import path from 'path';
import fs from 'fs';
import { LEFTNAV, LEFTNAV_P, HOME_DOC, HOME_NEXT, HOME_NEXT2, HOME_P2, HOME_P3, HOME_RELOAD, RELOAD_P1, SUB_DOC, SUB_RELOAD, SUB_RELOAD_P, SUB_NEXT, NOFEED_DOC, STREAM_DOC,
  USER_DOC, USER_NEXT, USER_P2, USER_POSTS_DOC, SEARCH_DOC, SEARCH_NEXT, SEARCH_P2, SEARCH_NEW_DOC, SEARCH_SUB_DOC, SEARCH_EMPTY_DOC,
  THREAD_PATH, THREAD_DOC, THREAD_JSON, COMMUNITY_HC, USER_HC } from './lib/reddit-fixtures.mjs';

const usFile = path.resolve(process.argv[2] || process.env.US_FILE || 'dist/better-browsing-reddit.user.js');
if (!fs.existsSync(usFile)) { console.log('FAIL userscript built: ' + usFile + ' missing (npm run build)'); process.exit(1); }
const FF = process.env.BROWSER === 'firefox';
const browser = await (FF ? firefox : chromium).launch();
const ok = {}, r = {};
const check = (name, cond, detail) => { ok[name] = !!cond; r[name] = detail; };

// ---------- fake backend ----------
const reqs = [];
const writes = [];
const state = { failWrites: false, joined: false, seen: false };
const body0 = req => { try { return JSON.parse(req.postData() || 'null'); } catch { return null; } };
const NOTE_PATH = '/r/testsub/comments/ttt001/a_thread/c0mmentid13ch/';   // 13 characters, like Reddit's new comment ids
const INBOX = seen => ['1', '2'].map(n => `<notification-item notification-id="0000000${n}-aaaa-bbbb" message-type="COMMENT_REPLY" ${seen || n === '2' ? 'is-viewed="true"' : ''}><rpl-inbox-row><div slot="leading"><img src="https://www.redditstatic.com/avatars/defaults/v2/avatar_default_0.png" alt=""></div><a href="https://www.reddit.com${NOTE_PATH}?context=1"><div data-testid="title"><span>u/someone replied ${n}</span></div><div data-testid="body"><span>body ${n}</span><span data-testid="sent-at"><faceplate-timeago ts="2026-12-06T10:00:00.000Z"><time>1d ago</time></faceplate-timeago></span></div></a></rpl-inbox-row></notification-item>`).join('') +
  '<mark-all-notifications-seen last-sent-at="2026-12-13T07:45:51.353000+0000"></mark-all-notifications-seen>';
async function serve(route) {
  const req = route.request();
  const u = new URL(req.url());
  const rel = u.pathname + u.search;
  if (u.host === 'www.redgifs.com' && u.pathname === '/ifr/testgif') return route.fulfill({ status: 200, headers: { 'content-type': 'text/html' }, body:
    '<script>addEventListener("message", e => { if (e.data && "bbRgSound" in e.data) parent.postMessage({ rgEcho: e.data.bbRgSound }, "*"); }); parent.postMessage({ bbRgReady: true }, "*");</script>' });
  if (/\.(png|jpe?g|webp|gif|m3u8|mp4|vtt)$/i.test(u.pathname) || /redd\.it|redditmedia|redditstatic|evil\.test|youtube/.test(u.host)) return route.fulfill({ status: 204, body: '' });
  reqs.push({ m: req.method(), url: rel });
  const html = (body, status = 200) => route.fulfill({ status, headers: { 'content-type': 'text/html; charset=utf-8' }, body });
  if (body0(req)?.operation === 'UpdateInboxActivitySeenState') state.seen = true;
  if (u.pathname === '/svc/shreddit/graphql') {
    let body = null;
    try { body = JSON.parse(req.postData() || 'null'); } catch {}
    writes.push(body);
    const sub = body && body.variables && body.variables.input && body.variables.input.inputs;
    if (sub && !state.failWrites) state.joined = sub[0].subscribeState === 'SUBSCRIBED';
    if (state.failWrites) return route.fulfill({ status: 500, contentType: 'application/json', body: '{}' });
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":{"result":{"ok":true}}}' });
  }
  const hc = /^\/svc\/shreddit\/(community|user)-hover-card\/(\w+)$/.exec(u.pathname);
  if (hc) return route.fulfill({ status: 200, headers: { 'content-type': 'text/vnd.reddit.partial+html; charset=utf-8' }, body: hc[1] === 'community' ? COMMUNITY_HC(hc[2], hc[2] === 'testsub') : USER_HC(hc[2]) });
  // notifications: the inbox partial and the unread count, as captured 2026-12-13
  const partialHtml = body => route.fulfill({ status: 200, headers: { 'content-type': 'text/vnd.reddit.partial+html; charset=utf-8' }, body });
  if (u.pathname === '/svc/shreddit/notifications-inbox-content/20/route') return partialHtml(INBOX(state.seen));
  if (u.pathname === '/svc/shreddit/header-action-item-inbox') return partialHtml(`<faceplate-tracker noun="inbox" data-faceplate-tracking-context='{"inbox":{"badgeCount":"${state.seen ? 0 : 2}"}}'><a href="/notifications">inbox</a></faceplate-tracker>`);
  if (rel === LEFTNAV) return route.fulfill({ status: 200, headers: { 'content-type': 'text/vnd.reddit.partial+html; charset=utf-8' }, body: LEFTNAV_P });
  if (rel === '/' || rel === '/?rbe=native') return html(HOME_DOC);
  if (rel === HOME_NEXT) return html(HOME_P2);
  if (rel === HOME_NEXT2) return html(HOME_P3);
  if (rel === HOME_RELOAD) return html(RELOAD_P1);
  if (/^\/r\/testsub\/((hot|new|top|rising)\/)?$/.test(rel)) return html(state.joined ? SUB_DOC.replace('router-name="subreddit"', 'router-name="subreddit" is-subscribed=""') : SUB_DOC);
  if (rel === SUB_RELOAD) return html(SUB_RELOAD_P);
  if (rel === SUB_NEXT) return html(HOME_P3);
  if (rel === '/r/streamsub/') return html(STREAM_DOC);
  if (rel === '/r/broken/') return html(NOFEED_DOC);
  if (/^\/user\/(tester|some_author)\/(\?rbe=native)?$/.test(rel)) return html(USER_DOC);
  if (/^\/user\/(tester|some_author)\/submitted\/$/.test(rel)) return html(USER_POSTS_DOC);
  if (rel === USER_NEXT) return html(USER_P2);
  if (/^\/user\/ghost\//.test(rel)) return html(NOFEED_DOC, 404);
  if (rel === SEARCH_NEXT) return html(SEARCH_P2);
  if (u.pathname === '/r/testsub/search/' && u.searchParams.get('q') === 'deck') return html(SEARCH_SUB_DOC);
  if (u.pathname === '/search/' && u.searchParams.get('q') === 'zzz') return html(SEARCH_EMPTY_DOC);
  if (u.pathname === '/search/' && u.searchParams.get('q') === 'deck') return html(u.searchParams.get('sort') === 'new' ? SEARCH_NEW_DOC : SEARCH_DOC);
  if (u.pathname === THREAD_PATH) return html(THREAD_DOC);
  if (u.pathname === THREAD_PATH.replace(/\/$/, '') + '.json' || u.pathname === NOTE_PATH.replace(/\/$/, '') + '.json') return route.fulfill({ status: 200, contentType: 'application/json', body: THREAD_JSON });
  // an image post with a body: only its thread has it (the feed markup doesn't)
  if (u.pathname === '/r/testsub/comments/aaa001/a_title.json') { const j = JSON.parse(THREAD_JSON); Object.assign(j[0].data.children[0].data, { id: 'aaa001', name: 't3_aaa001', selftext_html: '<div class="md"><p>Image body</p></div>' }); return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(j) }); }
  return html('not found', 404);
}

async function newPage(settings) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.route(/reddit\.com|redd\.it|redditmedia|redditstatic|evil\.test|youtube(-nocookie)?\.com|redgifs\.com/, serve);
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

// ---------- landed on a streamed document whose chunks are not swapped in yet ----------
{
  const { ctx, page } = await newPage({ fastUi: true });
  const i = mark();
  await page.goto('https://www.reddit.com/r/streamsub/');
  const shown = await page.waitForFunction(() => document.querySelector('rbe-fast')?.shadowRoot.querySelector('.card[data-id="t3_fff002"], .card[data-id="fff002"]'), null, { timeout: 5000 }).then(() => true).catch(() => false);
  await page.waitForTimeout(300);
  const own = since(i).filter(x => x.url === '/r/streamsub/' || /community-more-posts/.test(x.url));
  check('landed streamed document: posts read from <template for> chunks, 0 extra requests', shown && own.length === 1, own);
  await ctx.close();
}

// ---------- off: never mounts ----------
{
  const { ctx, page } = await newPage({ fastUi: false });
  await page.goto('https://www.reddit.com/');
  await page.waitForFunction(() => window.RBE && RBE.fast && RBE.fast.routeOf);
  await page.waitForTimeout(300);
  const off = await page.evaluate(() => ({ attr: document.documentElement.getAttribute('data-rbe-fast'), host: !!document.querySelector('rbe-fast'),
    app: getComputedStyle(document.querySelector('shreddit-app')).display }));
  check('off: no attribute, no shell, Reddit\'s page shown', off.attr === null && !off.host && off.app !== 'none', off);
  const n0 = reqs.filter(x => x.url === '/svc/shreddit/events').length;
  await page.evaluate(() => fetch('/svc/shreddit/events', { method: 'POST', body: '{}' }).catch(() => {}));
  check('events: on Reddit\'s own page the beacon reaches Reddit (its comment box waits on the answer)', reqs.filter(x => x.url === '/svc/shreddit/events').length === n0 + 1);
  await ctx.close();
}

// ---------- the fox button's second action in Fast UI's shadow root ----------
{
  const { ctx, page } = await newPage({ fastUi: true });
  await page.goto('https://www.reddit.com/');
  const fox = page.locator('rbe-fast .pill.fox').first();
  await fox.waitFor({ timeout: 10000 });
  await page.mouse.move(5, 5);
  await fox.hover();
  const shown = await page.getByRole('button', { name: 'Media only' }).waitFor({ timeout: 3000 }).then(() => true, () => false);
  check('fox button: hovering it in Fast UI offers Media only', shown);
  await ctx.close();
}

// ---------- hover cards (Reddit's own partials, after 500 ms, mouse only) and Clear recent ----------
{
  const { ctx, page } = await newPage({ fastUi: true });
  await page.goto('https://www.reddit.com/');
  await page.waitForFunction(() => document.querySelector('rbe-fast')?.shadowRoot?.querySelector('.card a.sub'), null, { timeout: 10000 });
  const at = sel => page.evaluate(s => { const e = document.querySelector('rbe-fast').shadowRoot.querySelector(s); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + Math.min(10, r.width / 2), y: r.top + r.height / 2 }; }, sel);
  const hcReqs = () => reqs.filter(x => x.url.includes('-hover-card/')).map(x => x.url);
  const n0 = hcReqs().length;
  let pt = await at('.card a.sub');
  await page.mouse.move(pt.x, pt.y);
  await page.waitForTimeout(200);
  await page.mouse.move(pt.x, pt.y + 200);
  await page.waitForTimeout(600);
  check('hover card: a pass over a name shorter than 500 ms asks Reddit for nothing', hcReqs().length === n0, hcReqs());
  pt = await at('.card a.sub');
  await page.mouse.move(pt.x, pt.y);
  await page.waitForFunction(() => document.querySelector('rbe-fast').shadowRoot.querySelector('.hc .hc-n'), null, { timeout: 5000 }).catch(() => {});
  const sc = await page.evaluate(() => { const c = document.querySelector('rbe-fast').shadowRoot.querySelector('.hc'); return c && { name: c.querySelector('.hc-n')?.textContent, about: c.querySelector('.hc-tx')?.textContent, stats: [...c.querySelectorAll('.hc-st div')].map(d => d.textContent), banner: !!c.querySelector('.hc-ban'), b: !!c.querySelector('.hc-tx b'), btn: c.querySelector('.hc-btn')?.textContent }; });
  check('hover card: resting on a community shows its card from Reddit\'s community-hover-card partial (name, about as text, weekly stats, banner; Joined for a sub in the rail list though Reddit\'s card leaves its join button out)',
    sc && sc.name === 'r/testsub' && /About testsub/.test(sc.about) && !sc.b && sc.stats.length === 2 && /9\.1k|9061/.test(sc.stats[0]) && /Weekly visitors/.test(sc.stats[0]) && sc.banner && sc.btn === 'Joined' &&
    hcReqs().slice(n0).join() === '/svc/shreddit/community-hover-card/testsub', { sc, reqs: hcReqs() });
  await page.mouse.move(pt.x, pt.y + 300);
  await page.waitForTimeout(400);
  const gone = await page.evaluate(() => !document.querySelector('rbe-fast').shadowRoot.querySelector('.hc'));
  pt = await at('.card a.sub');
  await page.mouse.move(pt.x, pt.y);
  await page.waitForFunction(() => document.querySelector('rbe-fast').shadowRoot.querySelector('.hc .hc-n'), null, { timeout: 5000 }).catch(() => {});
  check('hover card: it goes once the pointer leaves; a second hover is served from memory (one request per name)', gone && hcReqs().slice(n0).length === 1, hcReqs());
  await page.mouse.move(5, 5);
  await page.waitForTimeout(400);
  pt = await at('.card a[href^="/user/"]');
  await page.mouse.move(pt.x, pt.y);
  await page.waitForFunction(() => document.querySelector('rbe-fast').shadowRoot.querySelector('.hc .hc-who'), null, { timeout: 5000 }).catch(() => {});
  const uc = await page.evaluate(() => { const c = document.querySelector('rbe-fast').shadowRoot.querySelector('.hc'); return c && { text: c.textContent, chat: c.querySelector('a[href^="https://chat.reddit.com/"]')?.getAttribute('href'), ran: !!window.__hcScriptRan }; });
  check('hover card: a user shows display name, u/name, cake day, bio, karma, Profile and Chat; the partial\'s scripts never run',
    uc && /Display some_author/.test(uc.text) && /u\/some_author/.test(uc.text) && /Jun 6, 2005/.test(uc.text) && /Bio of some_author/.test(uc.text) && /184,836/.test(uc.text) && /Comment karma/.test(uc.text) &&
    uc.chat === 'https://chat.reddit.com/user/t2_hc' && !uc.ran && hcReqs().some(x => x === '/svc/shreddit/user-hover-card/some_author'), { uc, reqs: hcReqs() });
  await page.mouse.move(5, 5);
  // Clear recent: visiting a sub puts it in the rail's Recent; Clear empties it
  await page.evaluate(() => { localStorage.setItem('rbe-fast-subs', JSON.stringify([{ n: 'testsub', i: '' }, { n: 'other', i: '' }])); });
  await page.goto('https://www.reddit.com/');
  await page.waitForFunction(() => document.querySelector('rbe-fast')?.shadowRoot?.querySelector('.rail .clr'), null, { timeout: 10000 }).catch(() => {});
  const before = await page.evaluate(() => document.querySelector('rbe-fast').shadowRoot.querySelectorAll('.rail h4.rhd ~ a.ri').length);
  await page.evaluate(() => document.querySelector('rbe-fast').shadowRoot.querySelector('.rail .clr').click());
  const after = await page.evaluate(() => ({ h4: !!document.querySelector('rbe-fast').shadowRoot.querySelector('.rail h4.rhd'), ls: localStorage.getItem('rbe-fast-subs'), text: document.querySelector('rbe-fast').shadowRoot.querySelector('.rail').textContent }));
  check('rail: Clear empties Recent (the list, its heading and the stored list), Home and Popular stay', before >= 2 && !after.h4 && !after.ls && /Home/.test(after.text) && !/r\/other/.test(after.text), { before, after });
  await ctx.close();
}

// ---------- notifications popout (the bell), and a 13-character comment permalink ----------
{
  const { ctx, page } = await newPage({ fastUi: true });
  await ctx.addCookies([{ name: 'csrf_token', value: 'tok123', domain: 'www.reddit.com', path: '/' }]);
  const n0 = reqs.length, w0 = writes.length;
  await page.goto('https://www.reddit.com/');
  await page.waitForFunction(() => document.querySelector('rbe-fast')?.shadowRoot?.querySelector('.bell .n:not([hidden])'), null, { timeout: 8000 }).catch(() => {});
  const E = f => page.evaluate(f);
  const badge = await E(() => document.querySelector('rbe-fast').shadowRoot.querySelector('.bell .n')?.textContent);
  const asked = () => reqs.slice(n0).map(x => x.url).filter(u => /notifications-inbox|header-action-item-inbox/.test(u));
  check('notifications: the bell shows the unread count (asked once when the page says nothing), the list not loaded yet', badge === '2' && asked().join() === '/svc/shreddit/header-action-item-inbox?render-mode=partial', { badge, asked: asked() });
  await E(() => document.querySelector('rbe-fast').shadowRoot.querySelector('.bell').click());
  await page.waitForTimeout(600);
  const list = await E(() => { const s = document.querySelector('rbe-fast').shadowRoot, p = s.querySelector('.ntf'); return { open: p.matches(':popover-open'), hidden: s.querySelector('.bell .n').hidden, rows: [...p.querySelectorAll('.ni')].map(n => n.className + '|' + n.querySelector('.ni-t').textContent + '|' + n.querySelector('.ni-b').textContent + '|' + !!n.querySelector('.ni-w').textContent) }; });
  const seenW = writes.slice(w0).filter(w => w?.operation === 'UpdateInboxActivitySeenState');
  check('notifications: opening lists them (new ones marked), tells Reddit they are seen once, and clears the badge', list.open && list.hidden && list.rows.join() === 'ni unread|u/someone replied 1|body 1|true,ni|u/someone replied 2|body 2|true' &&
    seenW.length === 1 && seenW[0].variables.input.lastSentAt === '2026-12-13T07:45:51.353000+0000' && seenW[0].csrf_token === 'tok123', { list, seenW });
  await E(() => { window.__same = 1; document.querySelector('rbe-fast').shadowRoot.querySelector('.ntf .ni').click(); });
  await page.waitForTimeout(800);
  const op = await E(() => ({ same: window.__same === 1, path: location.pathname, viewer: RBE.viewerOpen(), open: document.querySelector('rbe-fast').shadowRoot.querySelector('.ntf').matches(':popover-open') }));
  const readW = writes.slice(w0).filter(w => w?.operation === 'MarkNotificationRead');
  check('notifications: one opens its 13-character comment permalink in the drawer (no page load), marked read', op.same && op.viewer && !op.open && op.path === NOTE_PATH && readW.length === 1 && readW[0].variables.input.notificationId === '00000001-aaaa-bbbb', { op, readW });
  await ctx.close();
}

// ---------- fastFullText off: the short preview that fades out; autoplay (default on) ----------
{
  const { ctx, page } = await newPage({ fastUi: true, fastFullText: false });
  await page.goto('https://www.reddit.com/');
  await page.waitForFunction(() => document.querySelector('rbe-fast')?.shadowRoot?.querySelector('.card'), null, { timeout: 10000 });
  let tx = null;
  for (let n = 0; n < 40 && !tx; n++) {
    tx = await page.evaluate(() => { const t = document.querySelector('rbe-fast').shadowRoot.querySelector('.card[data-id="t3_aaa005"] .tx'); return t && { full: t.classList.contains('full'), clamp: getComputedStyle(t).maxHeight }; });
    if (!tx) { await page.evaluate(() => scrollBy(0, 300)); await page.waitForTimeout(60); }
  }
  check('fastFullText off: a text post is the clamped preview', tx && !tx.full && tx.clamp && tx.clamp !== 'none', tx);
  const auto = await page.evaluate(async () => {
    const s = document.querySelector('rbe-fast').shadowRoot;
    scrollTo(0, 0);
    for (let n = 0; n < 40 && !s.querySelector('.card[data-id="t3_aaa003"]'); n++) { scrollBy(0, 300); await new Promise(r => setTimeout(r, 60)); }
    s.querySelector('.card[data-id="t3_aaa003"]').scrollIntoView({ block: 'center' });
    for (let n = 0; n < 40 && !s.querySelector('.card[data-id="t3_aaa003"] video'); n++) await new Promise(r => setTimeout(r, 100));
    const v = s.querySelector('.card[data-id="t3_aaa003"] video');
    return { video: !!v, own: v && v.dataset.rbeOwn, veiled: !!s.querySelector('.card[data-id="t3_aaa002"] video'), url: location.href };
  });
  const fit = await page.evaluate(() => { const v = document.querySelector('rbe-fast').shadowRoot.querySelector('.card[data-id="t3_aaa003"] video'); const b = v && v.parentElement;
    return b && { box: b.clientHeight, v: v.getBoundingClientRect().height, rows: getComputedStyle(b).gridTemplateRows }; });
  check('media box: its video is the box\'s height (a definite grid cell), never its own ratio (a portrait video was cropped)', fit && Math.abs(fit.v - fit.box) < 2 && fit.rows === fit.box + 'px', fit);
  // pause on tab/window switch: our own video sits in the shell's shadow root, where the page scan never looks
  const CLIP = 'data:video/webm;base64,' + fs.readFileSync(path.resolve('test/fixtures/clip.webm')).toString('base64');
  const aw = {};
  const ownPaused = () => page.evaluate(() => document.querySelector('rbe-fast').shadowRoot.querySelector('.card[data-id="t3_aaa003"] video').paused);
  await page.evaluate(src => { const v = document.querySelector('rbe-fast').shadowRoot.querySelector('.card[data-id="t3_aaa003"] video'); v.muted = true; v.loop = true; v.src = src; return v.play().catch(() => {}); }, CLIP);
  for (const kind of ['hidden', 'blur']) {
    await page.evaluate(() => { document.hasFocus = () => true; window.dispatchEvent(new Event('focus'));   // headless Firefox reports no focus
      return document.querySelector('rbe-fast').shadowRoot.querySelector('.card[data-id="t3_aaa003"] video').play().catch(() => {}); });
    await page.waitForTimeout(800);
    aw[kind + 'Started'] = !(await ownPaused());
    await page.evaluate(kind => { if (kind === 'hidden') { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); } else { document.hasFocus = () => false; window.dispatchEvent(new Event('blur')); } }, kind);
    await page.waitForTimeout(600);
    aw[kind + 'Paused'] = await ownPaused();
    await page.evaluate(kind => { if (kind === 'hidden') { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); } else { document.hasFocus = () => true; window.dispatchEvent(new Event('focus')); } }, kind);
    await page.waitForTimeout(600);
  }
  check('pause on hide: our own Fast UI video pauses when the tab is hidden and when the window loses focus', aw.hiddenStarted && aw.hiddenPaused && aw.blurStarted && aw.blurPaused, aw);
  await page.mouse.click(5, 300);   // the page is now user-activated
  const rg =await page.evaluate(() => new Promise(res => {
    addEventListener('message', e => { if (e.data && 'rgEcho' in e.data) res(e.data.rgEcho); });
    const f = document.createElement('iframe'); f.src = 'https://www.redgifs.com/ifr/testgif'; document.body.append(f);
    setTimeout(() => res('no reply'), 4000);
  }));
  check('redgifs: a RedGIFs frame asking is told the page was clicked (so it may unmute, Chrome autoplay delegation)', rg === true, rg);
  check('autoplay: a video card on screen becomes our player by itself (no click, no navigation); a veiled NSFW card does not', auto.video && auto.own === '1' && !auto.veiled && auto.url === 'https://www.reddit.com/', auto);
  await ctx.close();
  reqs.length = 0;   // the main run counts its own requests from zero
}

const { ctx, page } = await newPage({ fastUi: true, viewerMode: 'lightbox', fastAutoplay: false });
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
  check('mount: the first page costs 0 requests (read from the landed document; only Reddit\'s load-after follows)', since(i).every(x => x.url === '/' || x.url === HOME_NEXT || x.url === LEFTNAV) && since(i).filter(x => x.url === '/').length === 1, since(i));
  await page.waitForFunction(() => document.querySelector('rbe-fast').shadowRoot.querySelector('.rail .rh'), null, { timeout: 5000 }).catch(() => {});
  const rail = await E(() => { const r = document.querySelector('rbe-fast').shadowRoot.querySelector('.rail'); const rh = r.querySelector('.rh');
    const names = [...r.querySelectorAll('.rh ~ .ri .rn')].map(x => x.textContent);
    rh && rh.click(); const shut = r.querySelectorAll('.rh ~ .ri').length; r.querySelector('.rh') && r.querySelector('.rh').click();
    return { head: rh && rh.textContent, names, favs: r.querySelectorAll('.rh ~ .ri .fav').length, shut, open: r.querySelectorAll('.rh ~ .ri').length }; });
  check('rail: joined communities from Reddit\'s own left-nav partial (favourite first, then A–Z, a bad name dropped), collapsible',
    rail.names.join() === 'r/testsub,r/Alpha,r/zeta' && rail.favs === 1 && rail.shut === 0 && rail.open === 3 && reqs.filter(x => x.url === LEFTNAV).length === 1, { rail, n: reqs.filter(x => x.url === LEFTNAV).length });
  const ev = await E(async () => { const r = await fetch('/svc/shreddit/events', { method: 'POST', body: '{}' }); return { st: r.status, body: await r.text() }; });
  check('events: while Fast UI owns the page the hidden app\'s beacons are answered here (200 {}), nothing sent', ev.st === 200 && ev.body === '{}' && !reqs.some(x => x.url === '/svc/shreddit/events'), ev);
  check('mount: cards in feed order, the ad dropped', m.ids[0] === 't3_aaa001' && !m.ids.includes('t3_adv001'), m.ids);
  const seek = async id => { await E(() => scrollTo(0, 0)); for (let n = 0; n < 40 && !(await card(id).count()); n++) { await E(() => scrollBy(0, 300)); await page.waitForTimeout(60); } return card(id); };
  const shapes = { veil: await (await seek('aaa002')).locator('.veil').count(), play: await (await seek('aaa003')).locator('[data-act=play]').count(),
    strong: await (await seek('aaa005')).locator('.tx strong').count(), script: await (await seek('aaa005')).locator('script').count() };
  check('cards: NSFW gallery veiled, video has a play button, text preview sanitized', shapes.veil === 1 && shapes.play === 1 && shapes.strong === 1 && !shapes.script, shapes);
  let full = 0;
  for (let n = 0; n < 3 && !full; n++) { await seek('aaa005'); full = await E(() => document.querySelector('rbe-fast').shadowRoot.querySelectorAll('.card[data-id="t3_aaa005"] .tx.full').length); }
  check('cards: a text post shows its whole body by default (fastFullText)', full === 1, full);
  await seek('aaa004');
  await card('aaa004').evaluate(c => c.scrollIntoView({ block: 'center' }), null, { timeout: 3000 }).catch(() => {});
  await page.waitForTimeout(200);
  if (!(await card('aaa004').count())) await seek('aaa004');
  const emb = await card('aaa004').evaluate(c => ({ href: c.querySelector('a.media.emb')?.getAttribute('href'), tgt: c.querySelector('a.media.emb')?.target,
    pill: c.querySelector('.act a.srcout')?.getAttribute('href'), frame: !!c.querySelector('iframe') }));
  check('embed: the player box is a link to its source (middle-click opens a new tab) and the action row has a source pill', emb.href === 'https://www.youtube.com/watch?v=abc' && emb.tgt === '_blank' && emb.pill === emb.href && !emb.frame, emb);
  const urlBefore = page.url();
  await card('aaa004').locator('a.media.emb').click();
  await page.waitForFunction(id => document.querySelector('rbe-fast').shadowRoot.querySelector('.card[data-id="t3_' + id + '"] .media.playing iframe'), 'aaa004', { timeout: 5000 });
  const played = await card('aaa004').evaluate(c => ({ src: c.querySelector('.media.playing iframe').src, pills: c.querySelectorAll('.act a.srcout').length }));
  check('autoplay off: no video starts by itself', !(await E(() => !!document.querySelector('rbe-fast').shadowRoot.querySelector('.card[data-id="t3_aaa003"] video'))));
  check('embed: a click plays it inline in the card (autoplay, no lightbox, no navigation), the source pill stays', /^https:\/\/www\.youtube(-nocookie)?\.com\/embed\/abc\?.*autoplay=1/.test(played.src) && played.pills === 1
    && page.url() === urlBefore && !(await E(() => !!document.querySelector('.rbe-lb'))) && await alive(), { played, url: page.url() });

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
  check('reload partial: the learned URL instead of the document, header (counts, Joined) from the cache', since(i).filter(x => !x.url.includes('header-action-item-inbox'))[0]?.url === SUB_RELOAD && !docs(since(i)).length && h2.meta && h2.join === 'Joined', { reqs: since(i), h2 });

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
  await page.waitForFunction(() => document.querySelector('.rbe-lb-side .rbe-lb-body'), null, { timeout: 5000 }).catch(() => {});
  const lateBody = await E(() => ({ side: document.querySelector('.rbe-lb-side .rbe-lb-body')?.textContent, card: document.querySelector('rbe-fast').shadowRoot.querySelector('.card[data-id="t3_aaa001"] .tx')?.textContent }));
  check('image post with a body: the lightbox panel and the card get it from the thread', /Image body/.test(lateBody.side) && /Image body/.test(lateBody.card), lateBody);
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

  // ---------- M2: a profile from an author link ----------
  await E(() => scrollTo(0, 0));
  await page.waitForTimeout(200);
  i = mark();
  await E(() => document.querySelector('rbe-fast').shadowRoot.querySelector('.card[data-id="t3_aaa001"] a[href="/user/some_author/"]').click());
  await page.waitForFunction(() => location.pathname === '/user/some_author/' && document.querySelector('rbe-fast').shadowRoot.querySelector('.card[data-id="t1_c2"]'), null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(300);
  const prof = await E(() => { const s = document.querySelector('rbe-fast').shadowRoot; const c1 = s.querySelector('.card[data-id="t1_c1"]');
    return { attr: document.documentElement.getAttribute('data-rbe-fast'), h1: s.querySelector('.subhdr h1')?.textContent, meta: [...s.querySelectorAll('.subhdr .meta')].map(e => e.textContent).join('|'),
      desc: s.querySelector('.subhdr .desc')?.textContent, tabs: [...s.querySelectorAll('.sorts .chip')].map(e => e.textContent + (e.classList.contains('on') ? '*' : '')).join(','),
      ids: [...s.querySelectorAll('.card')].map(c => c.dataset.id), pt: c1?.querySelector('.hd .pt')?.textContent, strong: c1?.querySelectorAll('.tx strong').length, script: c1?.querySelectorAll('script').length,
      by: c1?.querySelector('.hd.by')?.textContent, pts: c1?.querySelector('.act')?.textContent, title: document.title }; });
  check('profile: an author link opens it in place, one request for its document', await alive() && since(i)[0]?.url === '/user/some_author/' && docs(since(i)).length === 1 && prof.attr === 'user', { reqs: since(i), prof });
  check('profile: header (name, u/, karma, contributions, since, description) and Overview/Posts/Comments tabs',
    prof.h1 === 'Test Person' && /u\/tester/.test(prof.meta) && /karma/.test(prof.meta) && /contributions/.test(prof.meta) && /since/.test(prof.meta) && prof.desc === 'I test things' && prof.tabs === 'Overview*,Posts,Comments', prof);
  check('profile: posts and comments in Reddit\'s order; a comment shows its thread, who it replied to, a sanitized body, points',
    prof.ids.slice(0, 3).join() === 't3_uuu001,t1_c1,t1_c2' && prof.pt === 'Thread ppp001' && prof.strong === 1 && !prof.script && /tester.*replied to.*other_user/.test(prof.by) && /7 points/.test(prof.pts) && !(await E(() => window.__pwned)), prof);
  for (let n = 0; n < 20 && !(await E(() => !!document.querySelector('rbe-fast').shadowRoot.querySelector('.card[data-id="t1_c3"]'))); n++) { await E(() => scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(150); }
  check('profile: paging with Reddit\'s profile load-after URL', since(i).some(x => x.url === USER_NEXT) && (await E(() => RBE.fast.state())).posts === 5, { reqs: since(i), st: await E(() => RBE.fast.state()) });
  await E(() => scrollTo(0, 0));
  await page.waitForTimeout(150);
  i = mark();
  await E(() => document.querySelector('rbe-fast').shadowRoot.querySelector('.card[data-id="t1_c1"] .hd .pt').click());
  await page.waitForTimeout(400);
  const vThread = { open: await E(() => !!(RBE.viewerOpen && RBE.viewerOpen())), reqs: since(i).map(x => x.url) };
  await E(() => RBE.closeViewer && RBE.closeViewer(true));
  await page.waitForTimeout(200);
  i = mark();
  await E(() => document.querySelector('rbe-fast').shadowRoot.querySelector('.card[data-id="t1_c1"] [data-act=context]').click());
  await page.waitForTimeout(400);
  const vCtx = { open: await E(() => !!(RBE.viewerOpen && RBE.viewerOpen())), reqs: since(i).map(x => x.url) };
  await E(() => RBE.closeViewer && RBE.closeViewer(true));
  await page.waitForTimeout(200);
  check('profile comment: the card opens its thread in the viewer, Context the comment itself', vThread.open && vThread.reqs.some(u => u.startsWith('/r/testsub/comments/ppp001/a_title.json')) &&
    vCtx.open && vCtx.reqs.some(u => u.startsWith('/r/testsub/comments/ppp001/comment/c1.json')), { vThread, vCtx });
  const wBefore = writes.length;
  i = mark();
  await page.locator(`${shadow} .sorts .chip`, { hasText: 'Posts' }).click();
  await page.waitForFunction(() => location.pathname === '/user/some_author/submitted/', null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(300);
  const ptab = await E(() => { const s = document.querySelector('rbe-fast').shadowRoot; return { ids: [...s.querySelectorAll('.card')].map(c => c.dataset.id), on: s.querySelector('.sorts .chip.on')?.textContent }; });
  check('profile tab: Posts in place, one request, posts only', await alive() && since(i)[0]?.url === '/user/some_author/submitted/' && ptab.ids.join() === 't3_uuu001,t3_uuu002' && ptab.on === 'Posts' && writes.length === wBefore, { reqs: since(i), ptab });

  // ---------- M2: search from the top bar ----------
  i = mark();
  await page.locator(`${shadow} .search input`).fill('deck');
  await page.locator(`${shadow} .search input`).press('Enter');
  await page.waitForFunction(() => location.pathname === '/search/' && document.querySelector('rbe-fast').shadowRoot.querySelector('.card[data-id="t3_sss003"]'), null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(200);
  const srch = await E(() => { const s = document.querySelector('rbe-fast').shadowRoot; const c = s.querySelector('.card[data-id="t3_sss002"]');
    return { url: location.pathname + location.search, attr: document.documentElement.getAttribute('data-rbe-fast'), h1: s.querySelector('.qhdr h1')?.textContent, q: s.querySelector('.search input').value,
      ids: [...s.querySelectorAll('.card')].map(c => c.dataset.id), title: c?.querySelector('.ti')?.textContent, sub: c?.querySelector('.hd .sub')?.textContent, by: c?.querySelector('.hd a[href^="/user/"]')?.textContent,
      n: c?.querySelector('.vote .n')?.textContent, com: c?.querySelector('[data-act=open].pill')?.textContent, chips: [...s.querySelectorAll('.sorts .chip.on')].map(e => e.textContent).join() }; });
  check('search: the top bar searches posts in place (no page load), one document request, then Reddit\'s cursor partial',
    await alive() && srch.url === '/search/?q=deck&type=posts' && srch.attr === 'search' && docs(since(i)).length === 1 && since(i).some(x => x.url === SEARCH_NEXT), { reqs: since(i), srch });
  check('search: results read from Reddit\'s units (title as text, sub, author, votes, comments), the dupe on page 2 dropped',
    srch.ids.join() === 't3_sss001,t3_sss002,t3_sss003' && srch.title === 'Deck <b>layout</b>' && srch.sub === 'r/othersub' && srch.by === 'u/poster_sss002' && srch.n === '3' && /1/.test(srch.com) && srch.h1 === 'Results for “deck”' && srch.q === 'deck' && srch.chips === 'Relevance', srch);
  await card('sss001').locator('[data-act=up]').click();
  await page.waitForTimeout(300);
  const ws = writes.at(-1);
  check('search: voting a result sends Reddit\'s vote shape for its id', ws && ws.operation === 'UpdatePostVoteState' && ws.variables.input.postId === 't3_sss001' && ws.variables.input.voteState === 'UP', ws);
  await card('sss001').locator('[data-act=up]').click();
  await page.waitForTimeout(300);
  i = mark();
  await page.locator(`${shadow} .sorts .chip`, { hasText: 'New' }).click();
  await page.waitForFunction(() => document.querySelector('rbe-fast').shadowRoot.querySelector('.card[data-id="t3_sss009"]'), null, { timeout: 5000 }).catch(() => {});
  check('search sort: New in place, one request', await alive() && (await E(() => location.search)) === '?q=deck&type=posts&sort=new' && docs(since(i)).length === 1 && await card('sss009').count() === 1, since(i));
  i = mark();
  await page.goBack(); await page.waitForTimeout(300);
  check('search: Back to the relevance results with no request', await alive() && await card('sss003').count() === 1 && since(i).length === 0, since(i));
  await E(() => RBE.fast.go('/r/testsub/'));
  await page.waitForTimeout(300);
  i = mark();
  await page.locator(`${shadow} .search input`).fill('deck');
  await page.locator(`${shadow} .search input`).press('Enter');
  await page.waitForFunction(() => document.querySelector('rbe-fast').shadowRoot.querySelector('.card[data-id="t3_sss010"]'), null, { timeout: 5000 }).catch(() => {});
  const inSub = await E(() => ({ url: location.pathname + location.search, meta: document.querySelector('rbe-fast').shadowRoot.querySelector('.qhdr .meta')?.textContent }));
  check('search in a sub: stays in it (/r/testsub/search/ restrict_sr), says so', inSub.url === '/r/testsub/search/?q=deck&restrict_sr=1&type=posts' && /in r\/testsub/.test(inSub.meta) && await alive(), inSub);
  await E(() => RBE.fast.go('/search/?q=zzz&type=posts'));
  await page.waitForTimeout(400);
  const none = await E(() => ({ foot: document.querySelector('rbe-fast').shadowRoot.querySelector('.foot').textContent, broken: sessionStorage.getItem('rbe-fast-broken') }));
  check('search: no results says so; nothing marked broken', /No results/.test(none.foot) && !none.broken && await alive(), none);
  await E(() => RBE.fast.go('/'));
  await page.waitForTimeout(300);
  const rn = await E(() => ({ has: !!window.navigation, n: window.__redditNav }));
  check('Reddit\'s router (a navigate listener) never sees Fast UI\'s navigations or Back', !rn.has || rn.n === 0, rn);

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

  // ---------- M2: a landed search page, a profile Reddit has no feed for ----------
  i = mark();
  await page.goto('https://www.reddit.com/search/?q=deck&type=posts&cId=abc-123');
  await page.waitForFunction(() => document.querySelector('rbe-fast')?.shadowRoot?.querySelector('.card[data-id="t3_sss003"]'), null, { timeout: 5000 }).catch(() => {});
  check('landed search: mounted, the first page from the document (only Reddit\'s cursor partial follows)', await card('sss001').count() === 1 &&
    since(i).filter(x => !x.url.startsWith('/svc/')).length === 1 && since(i).filter(x => x.url.startsWith('/svc/')).every(x => x.url === SEARCH_NEXT), since(i));
  await E(() => { window.__alive = 1; });
  await E(() => RBE.fast.go('/user/ghost/'));
  await page.waitForURL(/\/user\/ghost\/\?rbe=native/, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(300);
  const ghost = await E(() => ({ url: location.pathname + location.search, attr: document.documentElement.getAttribute('data-rbe-fast'), broken: sessionStorage.getItem('rbe-fast-broken') }));
  check('a failing profile (404): Reddit\'s own page for it alone, the route stays ours', ghost.url === '/user/ghost/?rbe=native' && ghost.attr === 'native' && !/user/.test(ghost.broken || ''), ghost);
  await page.goto('https://www.reddit.com/user/tester/');
  await page.waitForFunction(() => document.querySelector('rbe-fast')?.shadowRoot?.querySelector('.card[data-id="t1_c1"]'), null, { timeout: 5000 }).catch(() => {});
  check('landed profile: mounted after that (escape was for one load only)', await E(() => document.documentElement.getAttribute('data-rbe-fast')) === 'user', null);

  // ---------- M4: a comments page loaded directly is the thread drawer over its sub ----------
  i = mark();
  await page.goto('https://www.reddit.com' + THREAD_PATH);
  await page.waitForFunction(() => RBE.viewerOpen && RBE.viewerOpen() && document.querySelector('.rbe-v-body')?.textContent.includes('First comment'), null, { timeout: 8000 }).catch(() => {});
  await page.waitForFunction(() => document.querySelector('rbe-fast')?.shadowRoot?.querySelector('.card'), null, { timeout: 5000 }).catch(() => {});
  const th = await E(() => ({ url: location.pathname, attr: document.documentElement.getAttribute('data-rbe-fast'), open: RBE.viewerOpen(), title: document.title,
    ext: document.querySelector('.rbe-v-head a[title="Open on Reddit"]')?.getAttribute('href'), cards: document.querySelector('rbe-fast').shadowRoot.querySelectorAll('.card').length,
    hidden: getComputedStyle(document.querySelector('shreddit-app')).display, st: history.state }));
  const thReqs = since(i).map(x => x.url);
  await E(() => { window.__alive = 1; });
  check('M4 landed thread: the drawer over its sub, the thread URL kept, Reddit\'s page hidden, the post\'s title',
    th.url === THREAD_PATH && th.attr === 'sub' && th.open && th.cards > 0 && th.hidden === 'none' && th.title === 'A thread title : r/testsub' && th.st && th.st.rbeViewer === 1, th);
  check('M4 landed thread: one thread request (the viewer\'s), the sub loaded like an in-app navigation, the document once',
    thReqs.filter(u => u.startsWith(THREAD_PATH.replace(/\/$/, '') + '.json')).length === 1 && thReqs.filter(u => u === THREAD_PATH).length === 1 && thReqs.some(u => /^\/r\/testsub\/$|community-more-posts/.test(u)), thReqs);
  check('M4: "Open on Reddit" in the drawer opens Reddit\'s own page (?rbe=native)', /ttt001\/a_thread\/\?rbe=native$/.test(th.ext || ''), th.ext);
  i = mark();
  await page.goBack();
  await page.waitForTimeout(400);
  const tb = await E(() => ({ url: location.pathname, open: RBE.viewerOpen(), title: document.title, cards: document.querySelector('rbe-fast')?.shadowRoot.querySelectorAll('.card').length }));
  check('M4 Back: the drawer closes onto r/testsub, no page load, no request', await alive() && tb.url === '/r/testsub/' && !tb.open && tb.title === 'r/testsub' && tb.cards > 0 && since(i).length === 0, { tb, reqs: since(i) });
  await page.goForward();
  await page.waitForFunction(() => RBE.viewerOpen && RBE.viewerOpen(), null, { timeout: 3000 }).catch(() => {});
  const tf = await E(() => ({ url: location.pathname, open: RBE.viewerOpen() }));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  const te = await E(() => ({ url: location.pathname, open: RBE.viewerOpen() }));
  check('M4 Forward reopens the drawer on its own entry; Esc closes it to the sub', await alive() && tf.url === THREAD_PATH && tf.open && te.url === '/r/testsub/' && !te.open, { tf, te });
  await E(p => RBE.fast.go(p), THREAD_PATH);
  await page.waitForTimeout(400);
  const tg = await E(() => ({ url: location.pathname, open: RBE.viewerOpen() }));
  await E(() => history.back());
  await page.waitForTimeout(300);
  check('M4 in-app: a comments URL through the router opens the drawer with its URL; Back closes it', await alive() && tg.url === THREAD_PATH && tg.open && (await E(() => location.pathname)) === '/r/testsub/' && !(await E(() => RBE.viewerOpen())), tg);
  await page.goto('https://www.reddit.com' + THREAD_PATH + '?rbe=native');
  await page.waitForTimeout(600);
  check('M4: ?rbe=native on a comments page is Reddit\'s own page', (await E(() => document.documentElement.getAttribute('data-rbe-fast'))) === 'native' && !(await E(() => RBE.viewerOpen())), null);

  // ---------- a route that drifts goes back to Reddit ----------
  await page.goto('https://www.reddit.com/r/broken/');
  await page.waitForFunction(() => /sub/.test(sessionStorage.getItem('rbe-fast-broken') || ''), null, { timeout: 8000 }).catch(() => {});
  await page.waitForLoadState('domcontentloaded');
  await page.waitForTimeout(500);
  const dr = await E(() => ({ broken: sessionStorage.getItem('rbe-fast-broken'), attr: document.documentElement.getAttribute('data-rbe-fast') }));
  check('drift: a sub document without a feed marks the route broken and shows Reddit\'s page', /no feed/.test(dr.broken || '') && dr.attr === null, dr);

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

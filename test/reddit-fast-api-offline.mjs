// Offline test for the Reddit Fast UI engine, Milestone 0 (src/content/fast/model.js, parse.js, api.js and
// src/main-world-api.js): loads dist/better-browsing-reddit.user.js into Chromium (or Firefox with BROWSER=firefox) and
// answers every reddit.com request from the fixtures below, so it never touches live Reddit. The fixtures copy the
// structure of www.reddit.com's feed markup as seen on 2026-12-10 (tags, attributes, slots, the load-after chain), with
// made-up titles, users and subreddits. Run: npm run test:reddit:api
import { chromium, firefox } from 'playwright';
import path from 'path';
import fs from 'fs';

const usFile = path.resolve(process.argv[2] || process.env.US_FILE || 'dist/better-browsing-reddit.user.js');
if (!fs.existsSync(usFile)) { console.log('FAIL userscript built: ' + usFile + ' missing (npm run build)'); process.exit(1); }
const FF = process.env.BROWSER === 'firefox';
const browser = await (FF ? firefox : chromium).launch();
const ok = {}, r = {};
const check = (name, cond, detail) => { ok[name] = !!cond; r[name] = detail; };

// ---------- markup fixtures (shape of the live page) ----------
const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const attrs = o => Object.entries(o).map(([k, v]) => v === true ? k : `${k}="${esc(v)}"`).join(' ');
const post = (id, type, extra = {}, inner = '') => `<shreddit-post ${attrs({
  'data-ks-item': true, class: 'block relative cursor-pointer', permalink: `/r/testsub/comments/${id}/a_title/`, 'content-href': `https://www.reddit.com/r/testsub/comments/${id}/a_title/`,
  'view-context': 'AggregateFeed', 'comment-count': '12', 'view-type': 'cardView', feedindex: '0', 'created-timestamp': '2026-12-06T16:56:07.391000+0000', domain: 'self.testsub',
  id: 't3_' + id, 'post-title': 'Title of ' + id, 'post-type': type, score: '42', 'upvote-ratio': '0.95', 'subreddit-id': 't5_test1', 'subreddit-prefixed-name': 'r/testsub',
  'author-id': 't2_auth1', author: 'some_author', icon: 'https://styles.redditmedia.com/t5_test1/icon.png', 'recommendation-source': 'user_to_post', 'subreddit-name': 'testsub',
  'item-state': 'UNMODERATED', ...extra })}>
  <a slot="full-post-link" href="/r/testsub/comments/${id}/a_title/"></a>
  <shreddit-post-flair slot="post-flair"><span> Discussion </span></shreddit-post-flair>
  ${inner}
</shreddit-post>`;
const mediaBox = (ar, inner) => `<div slot="post-media-container"><div><div></div><div style="
    aspect-ratio: ${ar};
    min-height: 220px;
    max-height: 540px;
  "><div>${inner}</div></div><div></div></div></div>`;
const IMG = id => mediaBox(1, `<shreddit-media-lightbox-listener post-id="t3_${id}"><div>
  <img alt="" loading="lazy" src="https://preview.redd.it/pic-${id}.jpeg?width=640" srcset="https://preview.redd.it/pic-${id}.jpeg?width=320 320w, https://preview.redd.it/pic-${id}.jpeg?width=640 640w" width="640" height="1209">
  <img alt="r/testsub - pic" loading="lazy" src="https://preview.redd.it/pic-${id}.jpeg?width=640" srcset="https://preview.redd.it/pic-${id}.jpeg?width=640 640w" width="640" height="1209">
  <image-observer></image-observer><div><zoomable-img><img alt="r/testsub - pic" loading="lazy" src="https://i.redd.it/full-${id}.jpeg"></zoomable-img></div></div></shreddit-media-lightbox-listener>`);
const GALLERY = (id, blurred) => {
  const car = `<shreddit-async-loader><gallery-carousel style="--gallery-initial-height: 540px" post-id="t3_${id}"><ul>
    <li slot="page-1"><img src="https://preview.redd.it/g1-${id}.jpeg?width=1080" width="3024" height="4032" srcset="https://preview.redd.it/g1-${id}.jpeg?width=1080 1080w, https://preview.redd.it/g1-${id}.jpeg?width=2160 2160w" alt="" loading="eager"><figure><img src="https://preview.redd.it/g1-${id}.jpeg?width=1080" width="3024" height="4032"></figure></li>
    <li slot="page-2"><img src="https://preview.redd.it/g2-${id}.jpeg?width=1080" width="1920" height="1080" srcset="https://preview.redd.it/g2-${id}.jpeg?width=1080 1080w" alt="" loading="eager"></li>
  </ul></gallery-carousel></shreddit-async-loader>`;
  const body = blurred
    ? `<shreddit-blurred-container><div slot="blurred"><div style="max-height: 540px;"><a href="#"><img src="https://preview.redd.it/blur-${id}.jpeg?blur=40" alt="x" loading="lazy"></a></div></div><div slot="revealed">${car}</div></shreddit-blurred-container>`
    : car;
  return `<div slot="post-media-container"><div><div></div>${body}</div></div>`;
};
const VIDEO = id => mediaBox('1.7777777777777777', `<activate-feature><shreddit-async-loader><shreddit-player src="https://v.redd.it/vid${id}/HLSPlaylist.m3u8?f=hd" post-id="t3_${id}" poster="https://external-preview.redd.it/poster-${id}.jpeg" preview="https://v.redd.it/vid${id}/CMAF_96.mp4" caption-url="https://v.redd.it/vid${id}/en.vtt" player-type="in_feed_player">
  <source src="https://v.redd.it/vid${id}/HLSPlaylist.m3u8"><img alt="media poster" loading="lazy" src="https://external-preview.redd.it/poster-${id}.jpeg" slot="poster"></shreddit-player></shreddit-async-loader></activate-feature>`);
const EMBED = mediaBox('1.78', `<shreddit-async-loader><shreddit-embed providername="YouTube" html="${esc('<iframe width="356" height="200" src="https://www.youtube.com/embed/abc?feature=oembed" frameborder="0"></iframe>')}"></shreddit-embed></shreddit-async-loader>`);
const BADEMBED = mediaBox('1.78', `<shreddit-embed providername="Evil" html="${esc('<iframe src="javascript:alert(1)"></iframe>')}"></shreddit-embed>`);
const TEXT = (id, hostile) => `<shreddit-post-text-body slot="text-body" post-id="t3_${id}"><a href="/r/testsub/comments/${id}/a_title/" slot="text-body"><div><div class="md">
  <p>Hello <strong>world</strong> <code>x</code></p>${hostile ? `<p><img src="https://evil.test/pwn.png" onerror="window.__pwned='img'"></p><script>window.__pwned='script'</script>` : ''}</div></div></a></shreddit-post-text-body>`;
const AD = id => `<shreddit-ad-post class="promotedlink block relative" post-id="t3_${id}" ad-type="video" id="t3_${id}" permalink="/r/ads/comments/${id}/ad/" post-title="Buy this"></shreddit-ad-post>`;
const partial = (src, slot = 'load-after') => `<faceplate-partial slot="${slot}" id="partial-more-posts-${Math.random().toString(36).slice(2, 7)}" loading="programmatic" src="${esc(src)}" method="GET"></faceplate-partial>`;

const HOME_NEXT = '/svc/shreddit/feeds/interest-home-feed?after=dDNfMg%3D%3D&distance=8&adDistance=2&navigationSessionId=abcd-1234&ad_posts_served=1&cursor=dDNfMg%3D%3D&feed=for-you';
const HOME_NEXT2 = '/svc/shreddit/feeds/interest-home-feed?after=dDNfMw%3D%3D&distance=11&adDistance=2&navigationSessionId=abcd-1234&ad_posts_served=1&cursor=dDNfMw%3D%3D&feed=for-you';
const HOME_RELOAD = '/svc/shreddit/feeds/interest-home-feed?feed=for-you';
const SUB_RELOAD = '/svc/shreddit/community-more-posts/hot/?name=testsub';
const SUB_NEXT = '/svc/shreddit/community-more-posts/best/?after=dDNfOQ%3D%3D&t=DAY&name=testsub&ad_posts_served=1&navigationSessionId=s-1&feedLength=3&adDistance=2&distance=3';

const homeFeed = [
  post('aaa001', 'image', {}, IMG('aaa001')),
  post('aaa002', 'gallery', { nsfw: true, 'subreddit-nsfw': true }, GALLERY('aaa002', true)),
  AD('adv001'),
  post('aaa003', 'video', {}, VIDEO('aaa003')),
  post('aaa004', 'link', { domain: 'youtube.com', 'content-href': 'https://www.youtube.com/watch?v=abc' }, EMBED),
  post('aaa005', 'text', { spoiler: true, 'is-subscribed': true }, TEXT('aaa005')),
  post('aaa006', 'link', { domain: 'evil.test', 'content-href': 'https://evil.test/' }, BADEMBED),
  post('aaa007', 'crosspost', {}, `<div slot="post-media-container">${post('nested1', 'image', {}, IMG('nested1'))}</div>`),
  `<shreddit-post post-title="no id" permalink="/r/x/comments/zz/" post-type="text"></shreddit-post>`,
  post('aaa008', 'multi_media', {}, TEXT('aaa008')),
].join('\n');
const doc = (title, body) => `<!DOCTYPE html><html lang="en-US"><head><meta charset="utf-8"><title>${title}</title>
<script>window.__docScriptRan = (window.__docScriptRan || 0) + 1;</script></head><body><shreddit-app>${body}</shreddit-app>
<script>
  // Reddit's components: count upgrades so the test sees that parsed fragments never upgrade
  window.__upgrades = 0;
  customElements.define('shreddit-post', class extends HTMLElement { connectedCallback() { window.__upgrades++; } });
</script></body></html>`;
const HOME_DOC = doc('Reddit - home', `<reddit-header-large></reddit-header-large>
  <shreddit-feed navigation-session-id="abcd-1234" reload-url="${HOME_RELOAD}" feed-filters-selector="#interest-feed-filters" bg-auto-refresh-time-threshold="1800">
  ${homeFeed}
  ${partial('/svc/shreddit/custom-feed-add-modal', '')}
  ${partial(HOME_NEXT)}
  </shreddit-feed>
  <recent-posts><a href="/r/other/comments/rp1/x/">recent</a></recent-posts>`);
// page 2 repeats aaa003 (dupe) and adds two; page 3 is the end (no posts, no load-after)
const HOME_P2 = `${post('aaa003', 'video', {}, VIDEO('aaa003'))}${post('bbb001', 'image', {}, IMG('bbb001'))}${AD('adv002')}${post('bbb002', 'text', {}, TEXT('bbb002', true))}${partial(HOME_NEXT2)}`;
const HOME_P3 = `<div class="end-of-feed"></div>`;
const RELOAD_P1 = `${post('ccc001', 'image', {}, IMG('ccc001'))}${post('ccc002', 'text', {}, TEXT('ccc002'))}${partial(HOME_NEXT)}`;
const DRIFT = `<shreddit-post data-post-id="t3_x1" title="renamed attrs"></shreddit-post><shreddit-post data-post-id="t3_x2"></shreddit-post>${partial(HOME_NEXT2)}`;
const SUB_DOC = doc('r/testsub', `<shreddit-subreddit-header name="testsub" subreddit-id="t5_test1" display-name="Test Sub" prefixed-name="r/testsub" description="A test community" weekly-active-users="414429" weekly-contributions="3724" router-name="subreddit"></shreddit-subreddit-header>
  <shreddit-feed navigation-session-id="s-1" reload-url="${SUB_RELOAD}">${post('ddd001', 'image', {}, IMG('ddd001'))}${post('ddd002', 'text', {}, TEXT('ddd002'))}${AD('adv003')}${partial(SUB_NEXT)}</shreddit-feed>`);
const SUB_RELOAD_P = `${post('eee001', 'text', {}, TEXT('eee001'))}${partial(SUB_NEXT)}`;
const NOFEED_DOC = doc('Something else', `<main><h1>Not a feed</h1></main>`);

// ---------- fake backend ----------
const reqs = [];
const state = { subReloadDrift: false, delay: 0, inflight: 0, maxInflight: 0, status: {} };
async function serve(route) {
  const req = route.request();
  const u = new URL(req.url());
  const rel = u.pathname + u.search;
  if (/\.(png|jpe?g|webp|gif|m3u8|mp4|vtt)$/i.test(u.pathname) || /redd\.it|redditmedia|evil\.test|youtube/.test(u.host)) { reqs.push({ m: req.method(), url: u.href, media: true }); return route.fulfill({ status: 204, body: '' }); }
  reqs.push({ m: req.method(), url: rel, type: req.resourceType() });
  const html = (body, status = 200, headers = {}) => route.fulfill({ status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers }, body });
  if (state.status[rel]) { const s = state.status[rel]; return html('', s.status, s.headers || {}); }
  state.inflight++; state.maxInflight = Math.max(state.maxInflight, state.inflight);
  try {
    if (state.delay) await new Promise(res => setTimeout(res, state.delay));
    if (u.pathname === '/svc/shreddit/graphql') return route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":{"ok":true}}' });
    if (u.pathname.startsWith('/api/')) return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    if (rel === '/' || rel === '/?feed=for-you') return html(HOME_DOC);
    if (rel === HOME_NEXT) return html(HOME_P2);
    if (rel === HOME_NEXT2) return html(HOME_P3);
    if (rel === HOME_RELOAD) return html(RELOAD_P1);
    if (rel === '/r/testsub/' || rel === '/r/testsub') return html(SUB_DOC);
    if (rel === SUB_RELOAD) return html(state.subReloadDrift ? DRIFT : SUB_RELOAD_P);
    if (rel === SUB_NEXT) return html(HOME_P3);
    if (rel === '/svc/shreddit/drift') return html(DRIFT);
    if (rel === '/svc/shreddit/slow-a' || rel === '/svc/shreddit/slow-b') return html(HOME_P3);
    if (rel === '/r/nofeed/') return html(NOFEED_DOC);
    return html('not found', 404);
  } finally { state.inflight--; }
}

const ctx = await browser.newContext();
await ctx.route(/reddit\.com|redd\.it|redditmedia|redditstatic|evil\.test|youtube\.com/, serve);
await ctx.addInitScript({ path: usFile });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
await page.goto('https://www.reddit.com/');
await page.waitForFunction(() => window.RBE && RBE.fast && RBE.fast.api && RBE.fast.parse, null, { timeout: 10000 });
const mark = () => reqs.length;
const since = i => reqs.slice(i).filter(x => !x.media);
const E = (fn, arg) => page.evaluate(fn, arg);

try {
  // ---------- landed page: 0 requests ----------
  let i = mark();
  const land = await E(() => { const r = RBE.fast.api.landed({ seen: (window.__seen = new Set()) }); return r; });
  check('landed: 0 requests for the first page', since(i).length === 0, since(i));
  const ids = land.posts.map(p => p.id);
  check('landed: ok, ads dropped, nested crosspost child and the id-less post not listed', land.ok && land.counts.ads === 1 && land.counts.bad === 1 &&
    ids.join() === 't3_aaa001,t3_aaa002,t3_aaa003,t3_aaa004,t3_aaa005,t3_aaa006,t3_aaa007,t3_aaa008', { ids, counts: land.counts });
  check('landed: next = the load-after URL exactly as Reddit wrote it, reload = reload-url', land.next === HOME_NEXT && land.reload === HOME_RELOAD, { next: land.next, reload: land.reload });
  const P = Object.fromEntries(land.posts.map(p => [p.id.slice(3), p]));
  const img = P.aaa001;
  check('image: size from <img width height>, preview from srcset (≤1080), full-size i.redd.it url', img.kind === 'image' && img.media.w === 640 && img.media.h === 1209 &&
    img.media.items[0].preview.includes('width=640') && img.media.items[0].url === 'https://i.redd.it/full-aaa001.jpeg', img.media);
  const gal = P.aaa002;
  check('gallery: every item with its own size, NSFW blurred container read from slot=revealed', gal.kind === 'gallery' && gal.nsfw && gal.media.blurred &&
    gal.media.items.length === 2 && gal.media.items[0].w === 3024 && gal.media.items[1].h === 1080 && !gal.media.items.some(x => x.url.includes('blur')), gal.media);
  const vid = P.aaa003;
  check('video: HLS src, poster, mp4 preview, captions, aspect ratio from the box', vid.kind === 'video' && vid.media.video.hls.startsWith('https://v.redd.it/vidaaa003/HLSPlaylist.m3u8') &&
    vid.media.video.mp4.endsWith('CMAF_96.mp4') && vid.media.video.captions.endsWith('en.vtt') && Math.abs(vid.media.ratio - 1.7778) < 0.001 && vid.media.thumb.includes('poster'), vid.media);
  check('embed: link post with a provider iframe → kind embed, src from the html attribute', P.aaa004.kind === 'embed' && P.aaa004.media.embed.src === 'https://www.youtube.com/embed/abc?feature=oembed' && P.aaa004.media.embed.provider === 'YouTube', P.aaa004.media);
  check('embed: a javascript: iframe src is dropped', P.aaa006.kind === 'link' && !(P.aaa006.media && P.aaa006.media.embed), P.aaa006.media);
  const txt = P.aaa005;
  check('text: fields from attributes (score, comments, ratio, created, sub, author, flair, spoiler, joined, rec)', txt.kind === 'text' && txt.score === 42 && txt.comments === 12 &&
    txt.ratio === 0.95 && txt.created === Date.UTC(2026, 11, 6, 16, 56, 7, 391) && txt.sub === 'r/testsub' && txt.subName === 'testsub' && txt.author === 'some_author' &&
    txt.flair === 'Discussion' && txt.spoiler && txt.joined && txt.rec === 'user_to_post' && txt.vote === 0, txt);
  check('text: body kept raw (sanitized on render)', txt.text.includes('<strong>world</strong>'), txt.text);
  check('multi_media maps to text; unknown types (crosspost) to link', P.aaa008.kind === 'text' && P.aaa008.type === 'multi_media' && P.aaa007.kind === 'link', [P.aaa008.kind, P.aaa007.kind]);
  check('landed: the route\'s reload-url is learned (rbe-ops-v1)', (await E(() => RBE.fast.api.learned().reload['/'])) === HOME_RELOAD, await E(() => RBE.fast.api.learned()));

  // ---------- paging: Reddit's own URL, dupes dropped, end ----------
  i = mark();
  const p2 = await E(next => RBE.fast.api.page(next, { seen: window.__seen }), land.next);
  check('page 2: exactly one request, to the load-after URL as written', since(i).length === 1 && since(i)[0].url === HOME_NEXT && since(i)[0].m === 'GET', since(i));
  check('page 2: duplicate dropped, ad dropped, next page URL found', p2.ok && p2.posts.map(p => p.id).join() === 't3_bbb001,t3_bbb002' && p2.counts.dupes === 1 && p2.counts.ads === 1 && p2.next === HOME_NEXT2, { ids: p2.posts.map(p => p.id), counts: p2.counts, next: p2.next });
  const hostile = p2.posts.find(p => p.id === 't3_bbb002');
  const clean = await E(t => RBE.sanitize(t), hostile ? hostile.text : '');
  check('text from a fragment: RBE.sanitize drops the script (with its text) and the off-host image', hostile && hostile.text.includes('onerror') && !/script|pwned|onerror|evil\.test/.test(clean) && clean.includes('<strong>world</strong>'), clean);
  const p3 = await E(next => RBE.fast.api.page(next, { seen: window.__seen }), p2.next);
  check('page 3: no posts and no load-after = the end (ok, not drift)', p3.ok && p3.kind === 'end' && !p3.next && !(await E(() => RBE.fast.api.breaker.isOpen('feed'))), p3);

  // ---------- fragments are inert ----------
  await page.waitForTimeout(300);   // settle: any image the parse might have started would be in flight by now
  const inert = await E(() => ({ pwned: window.__pwned || '', scripts: window.__docScriptRan || 0, upgrades: window.__upgrades }));
  const evil = reqs.filter(x => x.media && /evil\.test/.test(x.url));
  check('fragments are inert: no script ran, no onerror, no request for their images', !inert.pwned && evil.length === 0, { inert, evil });
  const up0 = await E(() => window.__upgrades);
  await E(next => RBE.fast.api.page(next), HOME_NEXT);
  check('fragments are inert: Reddit\'s custom elements never upgrade in a parsed page', (await E(() => window.__upgrades)) === up0, { before: up0, after: await E(() => window.__upgrades) });

  // ---------- only allowed URLs ----------
  i = mark();
  const refused = await E(() => Promise.all(['https://evil.test/feed', '/api/info.json?id=t3_aaa001', '/r/testsub/comments/abc/x/', '/r/testsub.json', 'javascript:alert(1)', '/svc/shreddit/../../api/me.json']
    .map(u => RBE.fast.api.page(u).then(r => r.kind))));
  check('refused without a request: other hosts, JSON/API paths, comments pages, odd schemes', refused.every((k, n) => k === 'refused') && since(i).length === 0, { refused, reqs: since(i) });

  // ---------- in-app navigation: route document, then learned reload-url, stale reload falls back ----------
  await E(() => localStorage.removeItem('rbe-ops-v1'));
  i = mark();
  const sub1 = await E(() => RBE.fast.api.first('/r/testsub/', { seen: new Set() }));
  check('first(): unknown route → its own HTML document, one request; sub header read', since(i).length === 1 && since(i)[0].url === '/r/testsub/' && sub1.ok &&
    sub1.posts.map(p => p.id).join() === 't3_ddd001,t3_ddd002' && sub1.sub && sub1.sub.name === 'testsub' && sub1.sub.weekly === 414429 && sub1.next === SUB_NEXT, { reqs: since(i), sub: sub1.sub, ids: sub1.posts.map(p => p.id) });
  check('first(): the document taught the route\'s reload-url', (await E(() => RBE.fast.api.learned().reload['/r/testsub'])) === SUB_RELOAD, await E(() => RBE.fast.api.learned()));
  i = mark();
  const sub2 = await E(() => RBE.fast.api.first('/r/testsub/', { seen: new Set() }));
  check('first(): known route → its learned reload-url fragment (smaller than the document), one request', since(i).length === 1 && since(i)[0].url === SUB_RELOAD && sub2.posts[0]?.id === 't3_eee001', since(i));
  state.subReloadDrift = true;
  i = mark();
  const sub3 = await E(() => RBE.fast.api.first('/r/testsub/', { seen: new Set() }));
  const brk = await E(() => RBE.fast.api.breaker.isOpen('feed'));
  check('first(): a stale reload-url falls back to the document, is forgotten, and never trips the route breaker', sub3.ok && sub3.posts[0]?.id === 't3_ddd001' && !brk &&
    since(i).map(x => x.url).join() === [SUB_RELOAD, '/r/testsub/'].join() && (await E(() => RBE.fast.api.learned().reload['/r/testsub'])) === SUB_RELOAD, { reqs: since(i).map(x => x.url), brk });
  state.subReloadDrift = false;
  i = mark();
  const home = await E(() => RBE.fast.api.first('/', {}));
  check('first(): the landed route itself costs 0 requests', since(i).length === 0 && home.ok && home.posts.length === 8, since(i));

  // ---------- breaker ----------
  i = mark();
  const d1 = await E(() => RBE.fast.api.page('/svc/shreddit/drift'));
  const d2 = await E(() => RBE.fast.api.page(window.location.origin + '/svc/shreddit/feeds/x?after=1'));
  check('drift: posts without id/permalink open the breaker; the next call sends nothing', d1.kind === 'drift' && d2.kind === 'open' && since(i).length === 1, { d1, d2, reqs: since(i) });
  const drift = await E(() => RBE.fast.api.getDrift());
  check('drift: getDrift() says what failed', drift.length && /without id\/permalink/.test(drift[drift.length - 1].why), drift);
  await E(() => RBE.fast.api.breaker.reset('feed'));
  const nf = await E(() => RBE.fast.api.page('/r/nofeed/'));
  check('drift: a route document without <shreddit-feed> trips the breaker', nf.kind === 'drift' && /shreddit-feed/.test(nf.why), nf);
  await E(() => RBE.fast.api.breaker.reset('feed'));
  state.status['/svc/shreddit/gone'] = { status: 404 };
  const g = await E(() => RBE.fast.api.page('/svc/shreddit/gone'));
  check('404 → drift, breaker open', g.kind === 'drift' && (await E(() => RBE.fast.api.breaker.isOpen('feed'))), g);
  await E(() => RBE.fast.api.breaker.reset('feed'));
  state.status['/svc/shreddit/auth'] = { status: 401 };
  const a = await E(() => RBE.fast.api.page('/svc/shreddit/auth'));
  check('401 → auth, breaker stays closed', a.kind === 'auth' && !(await E(() => RBE.fast.api.breaker.isOpen('feed'))), a);
  state.status['/svc/shreddit/flaky'] = { status: 503 };
  const flaky = await E(async () => { const out = []; for (let n = 0; n < 5; n++) out.push((await RBE.fast.api.page('/svc/shreddit/flaky')).kind); return out; });
  check('five transient failures in a row open the breaker', flaky.slice(0, 4).every(k => k === 'http') && (await E(() => RBE.fast.api.breaker.isOpen('feed'))), flaky);
  await E(() => RBE.fast.api.breaker.reset('feed'));

  // ---------- 429: pause, never trip ----------
  state.status['/svc/shreddit/limited'] = { status: 429, headers: { 'retry-after': '1' } };
  i = mark();
  const l1 = await E(() => RBE.fast.api.page('/svc/shreddit/limited'));
  const l2 = await E(next => RBE.fast.api.page(next), HOME_NEXT);
  check('429: kind rate, every call paused (no request), breaker closed', l1.kind === 'rate' && l2.kind === 'paused' && since(i).length === 1 && !(await E(() => RBE.fast.api.breaker.isOpen('feed'))), { l1, l2, reqs: since(i) });
  await page.waitForFunction(() => RBE.fast.api.pausedFor() === 0, null, { timeout: 3000, polling: 100 });
  const l3 = await E(next => RBE.fast.api.page(next, { seen: new Set() }), HOME_NEXT);
  check('429: calls resume after Retry-After', l3.ok && l3.posts.length === 3, l3.kind);

  // ---------- one request in flight per source ----------
  state.delay = 250; state.maxInflight = 0;
  await E(() => Promise.all([RBE.fast.api.page('/svc/shreddit/slow-a'), RBE.fast.api.page('/svc/shreddit/slow-b')]));
  check('one request in flight per source', state.maxInflight === 1, state.maxInflight);
  state.delay = 0;

  // ---------- the rule: feeds never touched the JSON API ----------
  const json = reqs.filter(x => !x.media && (/\.json(\?|$)/.test(x.url) || x.url.startsWith('/api/')));
  check('the rule: no JSON listing or /api/ request for any feed', json.length === 0, json);

  // ---------- write learner (main-world-api.js) ----------
  const learn = await E(async () => {
    const events = [];
    document.addEventListener('rbe-api-learn', e => events.push(typeof e.detail));
    const res = await fetch('/svc/shreddit/graphql', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-thing': 'HEADERSECRET' },
      body: JSON.stringify({ operation: 'UpdatePostVoteState', variables: { input: { postId: 't3_abc123', voteState: 'UP' } }, csrf_token: 'CSRFSECRET123' }) });
    const data = await res.json();
    await new Promise(done => { const x = new XMLHttpRequest(); x.open('POST', '/api/save'); x.setRequestHeader('Content-Type', 'application/x-www-form-urlencoded');
      x.onloadend = done; x.send('id=t3_abc123&uh=MODHASHSECRET&category=Funny+things'); });
    await fetch('/svc/shreddit/graphql?op=read');                       // a GET: never recorded
    await fetch('/svc/shreddit/graphql', { method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-thing': 'HEADERSECRET' }, body: JSON.stringify({ operation: 'UpdatePostVoteState', variables: { input: { postId: 't3_def456', voteState: 'NONE' } }, csrf_token: 'CSRFSECRET123' }) }); // seen again: updated, no new event
    await new Promise(res => setTimeout(res, 50));
    return { data, events, raw: localStorage.getItem('rbe-writes-v1'), fromContent: RBE.fast.api.writes() };
  });
  const W = JSON.parse(learn.raw || '{}');
  const v = W['gql:UpdatePostVoteState'], s = W['/api/save'];
  check('learner: Reddit\'s own fetch result is untouched', learn.data && learn.data.data && learn.data.data.ok === true, learn.data);
  check('learner: GraphQL vote recorded as a shape (ids blanked, enum and op name kept, csrf blanked)', v && v.method === 'POST' && v.kind === 'json' &&
    v.body.variables.input.postId === '{id}' && v.body.variables.input.voteState === 'NONE' && v.body.csrf_token === '{token}' && v.status === 200, v);
  check('learner: XHR form write recorded, modhash blanked, free text blanked', s && s.kind === 'form' && s.body.id === '{id}' && s.body.uh === '{token}' && s.body.category === '{str}' && s.headers.includes('content-type'), s);
  check('learner: no secret value or header value stored anywhere', !/SECRET|Funny/.test(learn.raw) && v.headers.includes('x-csrf-thing'), learn.raw);
  check('learner: GETs ignored; one string event per newly learned key', Object.keys(W).length === 2 && learn.events.length === 2 && learn.events.every(t => t === 'string'), { keys: Object.keys(W), events: learn.events });
  check('learner: the content side reads the same shapes (RBE.fast.api.writes)', JSON.stringify(learn.fromContent) === learn.raw, null);

  check('no page errors', errors.length === 0, errors);
} catch (e) {
  check('test ran to the end', false, String(e && e.stack || e));
}

await browser.close();
let fail = 0;
for (const [name, pass] of Object.entries(ok)) {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (pass ? '' : '  ' + JSON.stringify(r[name])?.slice(0, 600)));
  if (!pass) fail++;
}
console.log(`\n${Object.keys(ok).length - fail}/${Object.keys(ok).length} passed (${FF ? 'firefox' : 'chromium'})`);
process.exit(fail ? 1 : 0);

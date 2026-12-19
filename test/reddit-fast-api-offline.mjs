// Offline test for the Reddit Fast UI engine, Milestone 0 (src/content/fast/model.js, parse.js, api.js and
// src/main-world-api.js): loads dist/better-browsing-reddit.user.js into Chromium (or Firefox with BROWSER=firefox) and
// answers every reddit.com request from the fixtures (test/lib/reddit-fixtures.mjs), so it never touches live Reddit. The fixtures copy the
// structure of www.reddit.com's feed markup as seen on 2026-12-10 (tags, attributes, slots, the load-after chain), with
// made-up titles, users and subreddits. Run: npm run test:reddit:api
import { chromium, firefox } from 'playwright';
import path from 'path';
import fs from 'fs';
import { esc, attrs, post, mediaBox, IMG, GALLERY, VIDEO, EMBED, BADEMBED, TEXT, TEXT_NSFW, AD, partial, HOME_NEXT, HOME_NEXT2, HOME_RELOAD, SUB_RELOAD, SUB_NEXT, homeFeed, doc, HOME_DOC, HOME_P2, HOME_P3, RELOAD_P1, DRIFT, SUB_DOC, SUB_RELOAD_P, NOFEED_DOC, STREAM_DOC,
  USER_DOC, USER_NEXT, SEARCH_DOC, SEARCH_NEXT, SEARCH_EMPTY_DOC } from './lib/reddit-fixtures.mjs';

const usFile = path.resolve(process.argv[2] || process.env.US_FILE || 'dist/better-browsing-reddit.user.js');
if (!fs.existsSync(usFile)) { console.log('FAIL userscript built: ' + usFile + ' missing (npm run build)'); process.exit(1); }
const FF = process.env.BROWSER === 'firefox';
const browser = await (FF ? firefox : chromium).launch();
const ok = {}, r = {};
const check = (name, cond, detail) => { ok[name] = !!cond; r[name] = detail; };

// A DASH manifest shaped like v.redd.it's (2026-12-11: CMAF_<h>.mp4 + CMAF_AUDIO_<kbps>.mp4); the mimeType on the
// AdaptationSet here, as older videos have it
const MPD = `<?xml version="1.0" encoding="UTF-8"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011"><Period>
<AdaptationSet contentType="video" mimeType="video/mp4">
<Representation bandwidth="1206018" height="854" id="3" width="480"><BaseURL>CMAF_480.mp4</BaseURL></Representation>
<Representation bandwidth="2369528" height="1080" id="4" width="608"><BaseURL>CMAF_1080.mp4</BaseURL></Representation>
<Representation bandwidth="4369528" height="1920" id="5" width="1080"><BaseURL>CMAF_1920.mp4</BaseURL></Representation></AdaptationSet>
<AdaptationSet contentType="audio" mimeType="audio/mp4">
<Representation audioSamplingRate="48000" bandwidth="66683" id="6"><BaseURL>CMAF_AUDIO_64.mp4</BaseURL></Representation>
<Representation audioSamplingRate="48000" bandwidth="131714" id="7"><BaseURL>CMAF_AUDIO_128.mp4</BaseURL></Representation></AdaptationSet></Period></MPD>`;

// ---------- fake backend ----------
const reqs = [];
const state = { subReloadDrift: false, delay: 0, inflight: 0, maxInflight: 0, status: {} };
async function serve(route) {
  const req = route.request();
  const u = new URL(req.url());
  const rel = u.pathname + u.search;
  if (u.host === 'v.redd.it' && u.pathname.endsWith('/DASHPlaylist.mpd')) {
    reqs.push({ m: req.method(), url: u.href, media: true, cookie: !!req.headers().cookie });
    return u.pathname.includes('/broken/') ? route.fulfill({ status: 403, body: '' }) : route.fulfill({ status: 200, contentType: 'application/dash+xml', body: MPD });
  }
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
    if (rel === '/r/streamsub/') return html(STREAM_DOC);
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
  check('pictures: `icon` is the author\'s, the sub\'s comes from the credit bar', txt.authorIcon.includes('profileIcon_a') && txt.subIcon === 'https://styles.redditmedia.com/t5_test1/icon.png', [txt.authorIcon, txt.subIcon]);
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
  check('first(): the sub\'s picture from the page header', sub1.sub && sub1.sub.icon === 'https://styles.redditmedia.com/t5_test1/head.png', sub1.sub);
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

  // ---------- streamed documents and redirects ----------
  i = mark();
  const eh = await E(() => [RBE.mergeSettings({ embedHost: 'fix.kyuubi.dev', embedHostV: 2 }).embedHost, RBE.mergeSettings({ embedHost: 'vxreddit.com', embedHostV: 2 }).embedHost,
    RBE.mergeSettings({ embedHost: 'fix.kyuubi.dev', embedHostV: 3 }).embedHost, RBE.mergeSettings({}).embedHost, RBE.mergeSettings({ embedHost: 'fix.kyuubi.dev' }).embedHostV, RBE.mergeSettings({}).foxLink]);
  check('settings: a saved fix.kyuubi.dev (it has the 🦊 button now) goes back to redditez.com once; one picked by hand, or picked again after, stays; 🦊 on by default',
    eh.join() === 'redditez.com,vxreddit.com,fix.kyuubi.dev,redditez.com,3,true', eh);
  // ---------- upload body for fix.kyuubi.dev (push.js) ----------
  const pb = await E(async () => {
    const fastPost = RBE.fast.model.post({ id: 't3_vvv001', type: 'video', permalink: '/r/testsub/comments/vvv001/a_video/?x=1', title: 'A video', author: 'someone',
      created: '2026-12-11T10:00:00.000000+0000', score: '12', comments: '3', nsfw: true, text: '<p>line one</p><p>line <b>two</b></p><img src=x onerror="window.__pwned=1">',
      media: { items: [], video: { hls: 'https://v.redd.it/abc123/HLSPlaylist.m3u8?a=1&b=2', poster: 'https://preview.redd.it/p.jpg' }, thumb: 'https://preview.redd.it/p.jpg' } });
    const fast = await RBE.pushBody(fastPost.permalink, fastPost);
    const json = await RBE.pushBody('/r/testsub/comments/ggg001/gallery/', { name: 't3_ggg001', author: 'u1', title: 'Gallery', selftext: '', created_utc: 1765440000, score: 5, num_comments: 1, over_18: false,
      is_gallery: true, gallery_data: { items: [{ media_id: 'a', caption: 'first' }, { media_id: 'b' }, { media_id: 'c' }] },
      media_metadata: { a: { status: 'valid', e: 'Image', s: { u: 'https://preview.redd.it/a.jpg?width=10&amp;s=1', x: 10, y: 10 } }, b: { status: 'valid', e: 'Image', s: { u: 'https://evil.test/b.jpg', x: 1, y: 1 } },
        c: { status: 'valid', e: 'AnimatedImage', s: { mp4: 'https://preview.redd.it/c.gif?format=mp4', gif: 'https://preview.redd.it/c.gif', x: 1, y: 1 } } } });
    const broken = await RBE.redditVideoFiles('https://v.redd.it/broken/HLSPlaylist.m3u8');
    let threw = false;
    try { RBE.pushAfterCopy('https://fix.kyuubi.dev/r/x/comments/y/', '/r/x/comments/y/', null); } catch { threw = true; }
    return { fast, json, broken, threw, pwned: !!window.__pwned, fox: RBE.foxUrl('https://www.reddit.com/r/a/comments/b/c/?utm=1') };
  });
  const f = pb.fast || {}, j = pb.json || {};
  check('upload body: a Fast UI video post is its DASH video (tallest up to 1080) + best audio, text as plain lines, nsfw marked, the reddit.com link without a query; the manifest read without cookies',
    f.url === 'https://www.reddit.com/r/testsub/comments/vvv001/a_video/' && f.media.length === 1 && f.media[0].kind === 'video' &&
    f.media[0].url === 'https://v.redd.it/abc123/CMAF_1080.mp4' && f.media[0].audio === 'https://v.redd.it/abc123/CMAF_AUDIO_128.mp4' &&
    f.text === 'line one\nline two' && f.sensitive === true && f.title === 'A video' && f.author.handle === 'someone' && f.counts.likes === 12 && f.createdAt === '2026-12-11T10:00:00.000Z' &&
    !pb.pwned && !reqs.some(x => x.cookie), pb.fast);
  check('upload body: a post JSON gallery keeps Reddit\'s hosts only (an outside image dropped), an animated one as a gif, captions as alt; a manifest that fails gives the HLS playlist',
    j.media && j.media.map(m => m.kind + ':' + m.url + (m.alt ? '#' + m.alt : '')).join() === 'image:https://preview.redd.it/a.jpg?width=10&s=1#first,gif:https://preview.redd.it/c.gif?format=mp4' &&
    pb.broken && pb.broken.url === 'https://v.redd.it/broken/HLSPlaylist.m3u8' && !pb.broken.audio, { media: j.media, broken: pb.broken });
  check('🦊 link: fix.kyuubi.dev + the post path; without the extension nothing is uploaded and nothing throws', pb.fox === 'https://fix.kyuubi.dev/r/a/comments/b/c/' && !pb.threw, pb);
  const st = await E(() => RBE.fast.api.first('/r/streamsub/', { seen: new Set() }));
  check('streamed document: the feed and header inside nested <template for> chunks are read', st.ok && st.posts.map(p => p.id).join() === 't3_fff001,t3_fff002' &&
    st.sub && st.sub.name === 'streamsub' && st.sub.joined && since(i).length === 1, { kind: st.kind, why: st.why, ids: st.posts.map(p => p.id), sub: st.sub });
  // (a redirect such as /r/all/ → / is not faked here: Playwright sends a fulfilled redirect's next request to the real host)

  const nsfwText = await E(d => { const r = RBE.fast.parse.html(d, { seen: new Set() }); return r.posts[0] ? r.posts[0].text : null; },
    `<!doctype html><html><body><shreddit-feed>${post('nnn001', 'text', { nsfw: '' }, TEXT_NSFW('nnn001'))}</shreddit-feed></body></html>`);
  check('parse: an NSFW text body is the Markdown alone, not the blurred container\'s full-card title link', typeof nsfwText === 'string' && /Hidden body/.test(nsfwText) && !/A title|inset-0/.test(nsfwText), nsfwText);

  const ytThumb = await E(d => { const r = RBE.fast.parse.html(d, { seen: new Set() }); return r.posts.map(p => p.media && p.media.thumb); },
    `<!doctype html><html><body><shreddit-feed>${post('yyy001', 'video', {}, mediaBox('1.78', `<shreddit-embed providername="YouTube" html="${esc('<iframe src="https://www.youtube.com/embed/z2xcVTJIdPE?feature=oembed"></iframe>')}"></shreddit-embed>`))}${post('yyy002', 'video', {}, EMBED)}</shreddit-feed></body></html>`);
  check('parse: a YouTube embed (no picture in Reddit\'s markup) gets YouTube\'s own still; a malformed id gets none', ytThumb[0] === 'https://i.ytimg.com/vi/z2xcVTJIdPE/hqdefault.jpg' && !ytThumb[1], ytThumb);

  // a GIF post: the feed's player `src` is a plain MP4, not an HLS playlist (seen 2026-12-19, r/AnimeBooty): hls stays empty
  const gifV = await E(d => { const r = RBE.fast.parse.html(d, { seen: new Set() }); return r.posts.map(p => p.media && p.media.video); },
    `<!doctype html><html><body><shreddit-feed>${post('ggg001', 'video', {}, mediaBox('1.78', `<shreddit-player src="https://preview.redd.it/g1.gif?format=mp4&amp;s=ab" poster="https://preview.redd.it/g1.gif?format=png8&amp;s=cd"></shreddit-player>`))}</shreddit-feed></body></html>`);
  check('parse: a GIF post\'s MP4 player src is the mp4 (flagged gif, no hls) so it plays silent in the card and lightbox', gifV[0] && gifV[0].gif === true && gifV[0].hls === '' && gifV[0].mp4 === 'https://preview.redd.it/g1.gif?format=mp4&s=ab' && gifV[0].poster.includes('png8'), gifV);

  const TH = 'https://external-preview.redd.it/abc.jpeg?width=140&height=93&auto=webp&s=0f';
  const linkThumb = await E(d => { const r = RBE.fast.parse.html(d, { seen: new Set() }); return r.posts.map(p => ({ kind: p.kind, thumb: p.media && p.media.thumb })); },
    `<!doctype html><html><body><shreddit-feed>${post('lll001', 'link', { domain: 'example.com', 'content-href': 'https://example.com/a/story' },
      `<div data-testid="post-thumbnail" slot="thumbnail"><a href="https://example.com/a/story"><img src="${esc(TH)}" alt="" loading="lazy"></a></div>`)}${post('lll002', 'link', { domain: 'example.com', 'content-href': 'https://example.com/b' },
      `<div slot="thumbnail"><img src="https://www.redditstatic.com/shreddit/assets/link-post-fallback.svg"></div>`)}${post('lll003', 'link', { domain: 'example.com', 'content-href': 'https://example.com/c' })}</shreddit-feed></body></html>`);
  check('parse: a link post\'s preview comes from its own thumbnail slot (no media box); the fallback icon and no thumbnail give none, all stay links',
    linkThumb[0].kind === 'link' && linkThumb[0].thumb === TH && linkThumb[1].kind === 'link' && !linkThumb[1].thumb && linkThumb[2].kind === 'link' && !linkThumb[2].thumb, linkThumb);

  // ---------- M2: profile and search markup ----------
  const pu = await E(d => { const r = RBE.fast.parse.html(d, { seen: new Set() }); return { user: r.user, next: r.next, items: r.posts.map(p => ({ id: p.id, kind: p.kind, permalink: p.permalink, postPermalink: p.postPermalink, postTitle: p.postTitle, sub: p.subName, author: p.author, replyTo: p.replyTo, score: p.score, created: p.created, text: p.text })) }; }, USER_DOC);
  const c1 = pu.items.find(x => x.id === 't1_c1') || {};
  check('parse profile: header fields from data-testid (name, display, icon, karma, contributions, cake day)', pu.user && pu.user.name === 'tester' && pu.user.display === 'Test Person' &&
    pu.user.karma === 12345 && pu.user.contributions === 678 && /profileIcon/.test(pu.user.icon) && pu.user.cake === '2015-06-06T00:00:00.000Z' && pu.user.description === 'I test things', pu.user);
  check('parse profile: posts and <shreddit-profile-comment> in page order, the load-after URL', pu.items.map(x => x.id).join() === 't3_uuu001,t1_c1,t1_c2' && pu.next === USER_NEXT, pu);
  check('parse profile comment: thread, context link, sub, author, replied-to, score, time, body', c1.kind === 'comment' && c1.postPermalink === '/r/testsub/comments/ppp001/a_title/' &&
    c1.permalink === '/r/testsub/comments/ppp001/comment/c1/?context=3' && c1.postTitle === 'Thread ppp001' && c1.sub === 'testsub' && c1.author === 'tester' && c1.replyTo === 'other_user' &&
    c1.score === 7 && c1.created > 0 && /<strong>comment<\/strong>/.test(c1.text), c1);
  const ps = await E(d => { const r = RBE.fast.parse.html(d, { seen: new Set() }); return { hasFeed: r.hasFeed, next: r.next, posts: r.posts.map(p => ({ id: p.id, lite: p.lite, title: p.title, sub: p.subName, author: p.author, score: p.score, comments: p.comments, permalink: p.permalink, created: p.created })) }; }, SEARCH_DOC);
  check('parse search: units without shreddit-feed → lite posts (tracking context + counter row), the cursor partial', ps.hasFeed && ps.next === SEARCH_NEXT && ps.posts.length === 2 &&
    ps.posts[1].lite && ps.posts[1].title === 'Deck <b>layout</b>' && ps.posts[1].sub === 'othersub' && ps.posts[1].author === 'poster_sss002' && ps.posts[1].score === 3 && ps.posts[1].comments === 1 &&
    ps.posts[0].permalink === '/r/testsub/comments/sss001/a_title/' && ps.posts[0].created > 0, ps);
  const pe = await E(d => { const r = RBE.fast.parse.html(d, {}); return { hasFeed: r.hasFeed, n: r.posts.length, next: r.next }; }, SEARCH_EMPTY_DOC);
  check('parse search: a page with no results is a feed page (the end), not drift', pe.hasFeed && pe.n === 0 && !pe.next, pe);
  const routes = await E(() => ['/user/x_1/', '/u/x_1/comments/', '/search/?q=a+b&type=posts&cId=1&iId=2&sort=top&t=week', '/r/testsub/search/?q=a&restrict_sr=1&type=posts', '/search/?q=a', '/search/?q=a&type=communities', '/user/x_1/saved/']
    .map(u => { const r = RBE.fast.routeOf(u); return r ? r.key + ' ' + r.url : null; }));
  check('routes: profiles and post searches (normalized), not other search tabs or profile pages', JSON.stringify(routes) === JSON.stringify(['user /user/x_1/', 'user /user/x_1/comments/',
    'search /search/?q=a+b&type=posts&sort=top&t=week', 'search /r/testsub/search/?q=a&restrict_sr=1&type=posts', null, null, null]), routes);
  const posts = await E(() => ['/r/testsub/comments/abc123/a_title/', '/r/testsub/comments/abc123/comment/k9x/?context=3&utm=x', '/comments/abc123/', '/user/x_1/comments/abc123/t/', '/r/testsub/comments/abc123/a/b/c/', '/r/testsub/about/']
    .map(u => { const r = RBE.fast.routeOf(u); return r ? [r.key, r.id, r.comment, r.base, r.url].join(' ') : null; }));
  check('routes: comments pages (M4) with their base view; nothing deeper', JSON.stringify(posts) === JSON.stringify(['post abc123  /r/testsub/ /r/testsub/comments/abc123/a_title/',
    'post abc123 k9x /r/testsub/ /r/testsub/comments/abc123/comment/k9x/?context=3', 'post abc123  / /comments/abc123/', 'post abc123  /user/x_1/ /user/x_1/comments/abc123/t/', null, null]), posts);

  // ---------- breaker ----------
  i = mark();
  const d1 = await E(() => RBE.fast.api.page('/svc/shreddit/drift'));
  const d2 = await E(() => RBE.fast.api.page(window.location.origin + '/svc/shreddit/feeds/x?after=1'));
  check('drift: posts without id/permalink open the breaker; the next call sends nothing', d1.kind === 'drift' && d2.kind === 'open' && since(i).length === 1, { d1, d2, reqs: since(i) });
  const drift = await E(() => RBE.fast.api.getDrift());
  check('drift: getDrift() says what failed', drift.length && /without id\/permalink/.test(drift[drift.length - 1].why), drift);
  await E(() => RBE.fast.api.breaker.reset('feed'));
  const nf = await E(() => RBE.fast.api.page('/r/nofeed/'));
  check('drift: a route document without a feed trips the breaker', nf.kind === 'drift' && /no feed/.test(nf.why), nf);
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

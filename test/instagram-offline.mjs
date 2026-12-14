// Offline smoke test for the Instagram part of the userscript: runs dist/better-browsing-instagram.user.js (US_FILE= another bundle) in Chromium
// and answers every instagram.com / cdn request from fixtures below, so it never touches live Instagram.
// The last part runs it again in BROWSER (chromium, or firefox). Run: npm run test:instagram.
import { chromium, firefox } from 'playwright';
import { idleMutations, churnCost, costOk } from './lib/perf.mjs';
import { awayChecks, awayOk } from './lib/away.mjs';
import path from 'path'; import fs from 'fs';

const usFile = path.resolve(process.env.US_FILE || 'dist/better-browsing-instagram.user.js');
if (!fs.existsSync(usFile)) { console.log('FAIL  userscript built: ' + usFile + ' missing (npm run build)'); process.exit(1); }
const b1 = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await b1.newContext({ viewport: { width: 1400, height: 900 } });
await ctx.addInitScript({ path: usFile });

// ---------- fixtures ----------
const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const mediaId = code => { let n = 0n; for (const c of code.slice(0, 11)) n = n * 64n + BigInt(ALPHA.indexOf(c)); return n.toString(); };
const img = (name, w = 1080, h = 1350) => ({ candidates: [{ url: `https://cdn.example.test/${name}_small.jpg`, width: 320, height: 400 }, { url: `https://cdn.example.test/${name}_full.jpg`, width: w, height: h }] });
const posts = {
  PHOTOAAAAAA: { code: 'PHOTOAAAAAA', user: { username: 'alice' }, caption: { text: 'Carousel caption' }, like_count: 12,
    carousel_media: [{ image_versions2: img('a1') }, { image_versions2: img('a2') }, { image_versions2: img('a3') }] },
  VIDEOBBBBBB: { code: 'VIDEOBBBBBB', user: { username: 'bob' }, caption: { text: 'Video caption' }, like_count: 5,
    image_versions2: img('b1'), video_versions: [{ url: 'https://cdn.example.test/b_low.mp4', width: 360, height: 640 }, { url: 'https://cdn.example.test/b_high.mp4', width: 720, height: 1280 }] },
  SINGLECCCCC: { code: 'SINGLECCCCC', user: { username: 'carol' }, caption: { text: 'Single, see example.com/x. Thanks @dave #tag' }, like_count: 1, image_versions2: img('c1') },
};
const byId = Object.fromEntries(Object.values(posts).map(p => [mediaId(p.code), p]));

// Instagram-like behaviour: mute every video and play it, again a bit later
const igScript = `<script>
  function igMute() { document.querySelectorAll('video').forEach(v => { v.muted = true; v.volume = 1; v.play().catch(() => {}); }); }
  addEventListener('DOMContentLoaded', () => { igMute(); setTimeout(igMute, 400); });
  window.__igNav = 0; document.addEventListener('click', e => { if (e.target.closest('a[href]')) window.__igNav++; });
</script>`;
const feed = `<!doctype html><html><head><title>feed</title>${igScript}<style>body{-webkit-user-select:none;user-select:none}img{-webkit-user-drag:none}</style></head><body style="margin:0;background:#000;color:#fff">
<nav id="side" style="position:fixed;left:0;top:200px;width:60px"><div>
  <div><span><a href="/"><svg width="24" height="24" viewBox="0 0 24 24"><title>Home</title><path d="M2 2h20v20H2z"/></svg><span>Home</span></a></span></div>
  <div><span><a href="/reels/"><svg width="24" height="24" viewBox="0 0 24 24"><title>Reels</title><path d="M2 2h20v20H2z"/></svg><span>Reels</span></a></span></div>
  <div><span><a href="/explore/"><svg width="24" height="24" viewBox="0 0 24 24"><title>Search</title><path d="M2 2h20v20H2z"/></svg><span>Search</span></a></span></div>
</div></nav>
<main style="width:470px;margin:20px auto">
<article id="vid">
  <header><a href="/p/VIDEOBBBBBB/"><time>1h</time></a></header>
  <a href="/reels/VIDEOBBBBBB/" style="display:block">
    <div style="position:relative;width:468px;height:585px">
      <div style="position:absolute;inset:0"><video src="https://cdn.example.test/feed.mp4" playsinline style="width:100%;height:100%;display:block;background:#222"></video></div>
      <div><div aria-label="Video player" style="position:absolute;inset:0">
        <div role="presentation" style="position:absolute;inset:0"></div>
        <div role="button" aria-label="Audio is muted" style="position:absolute;right:8px;bottom:8px;width:28px;height:28px;background:#555"></div>
      </div></div>
    </div>
  </a>
</article>
<article id="photo">
  <header><a href="/p/PHOTOAAAAAA/"><time>2h</time></a></header>
  <div style="position:relative;width:468px;height:585px">
    <img src="https://cdn.example.test/a2_small.jpg" draggable="false" style="width:468px;height:585px;display:block">
    <div style="position:absolute;inset:0"></div>
    <div role="button" aria-label="Next" style="position:absolute;right:4px;top:280px;width:30px;height:30px;background:#777"></div>
  </div>
  <div><div aria-label="Go to slide 1"></div><div aria-label="Go to slide 2" aria-current="step"></div><div aria-label="Go to slide 3"></div></div>
</article>
<article id="single">
  <header><a href="/p/SINGLECCCCC/"><time>3h</time></a></header>
  <img src="https://cdn.example.test/c1_small.jpg" style="width:468px;height:585px;display:block">
</article>
<article id="vidov">
  <a href="/reels/VIDEOBBBBBB/" style="display:block;overflow:hidden;border-radius:4px">
    <div style="position:relative;width:468px;height:585px">
      <div style="position:absolute;inset:0"><video src="https://cdn.example.test/feed2.mp4" playsinline style="width:100%;height:100%;display:block;background:#222"></video></div>
      <div class="ovwrap" style="position:absolute;inset:0">
        <div class="tophdr" style="position:absolute;top:0;left:0;right:0;height:52px;display:flex;align-items:center;justify-content:space-between;padding:0 12px;background:linear-gradient(rgba(0,0,0,.6),transparent)">
          <a class="hdruser" href="/krizzitgames/" style="color:#fff">krizzitgames</a>
          <button type="button" class="hdrfollow">Follow</button>
          <button type="button" class="hdrmore" aria-label="More"><svg width="16" height="16"><circle cx="8" cy="8" r="2"/></svg></button>
        </div>
        <div role="presentation" style="position:absolute;inset:0"></div>
        <div class="mutecircle" style="position:absolute;right:12px;bottom:14px;width:28px;height:28px;border-radius:50%;background:#333">
          <span style="position:absolute;width:1px;height:1px;overflow:hidden">Audio is muted</span>
          <button type="button" aria-label="Toggle audio" style="width:28px;height:28px;background:none;border:0"><svg width="12" height="12"><title>Audio is muted</title><path d="M0 0h12v12z"/></svg></button>
        </div>
        <div class="tagcircle" style="position:absolute;left:12px;bottom:14px;width:28px;height:28px;border-radius:50%;background:#333">
          <a href="/tagged/" style="display:block;width:28px;height:28px"><svg width="12" height="12"><path d="M0 0h12v12z"/></svg></a>
        </div>
        <div class="emptycircle" style="position:absolute;right:84px;bottom:14px;width:28px;height:28px;border-radius:50%;background:#333"></div>
      </div>
    </div>
  </a>
</article>
</main><div style="height:1500px"></div></body></html>`;
const explore = `<!doctype html><html><head><title>explore</title>${igScript}</head><body style="margin:0">
<main style="display:grid;grid-template-columns:repeat(3,240px);gap:4px;padding:20px">
  <a href="/p/PHOTOAAAAAA/"><img src="https://cdn.example.test/a1_small.jpg" style="width:240px;height:300px;display:block"></a>
  <a href="/p/VIDEOBBBBBB/"><video id="tilevid" src="https://cdn.example.test/tile.mp4" muted style="width:240px;height:300px;display:block;background:#333"></video></a>
  <a href="/p/SINGLECCCCC/"><img src="https://cdn.example.test/c1_small.jpg" style="width:240px;height:300px;display:block"></a>
</main></body></html>`;
// Reels tab: a scroll-snap column, one reel per screen; the URL names the reel on screen
// Caption laid over the video: one line cut with "… more" in a role=button; a click opens it in place
const reel = n => `<div style="height:860px;scroll-snap-align:center;display:flex;align-items:center;justify-content:center">
  <div style="position:relative;width:420px;height:746px"><video id="r${n}" src="https://cdn.example.test/reel${n}.mp4" playsinline style="width:100%;height:100%;display:block;background:#222"></video>
    <div class="ovl" role="button" tabindex="0" style="position:absolute;inset:0">
      <div role="button" class="mute" style="position:absolute;right:4px;bottom:4px;width:28px;height:28px;background:#555"><svg width="12" height="12" aria-label="Audio is muted"><title>Audio is muted</title><path d="M0 0h12v12z"/></svg></div>
      <div id="cap${n}" style="position:absolute;left:0;right:0;bottom:0;height:0"><div style="position:absolute;left:10px;bottom:20px;width:280px;padding:10px;color:#fff;font:14px/18px sans-serif">
        <a href="/user${n}/" style="color:#fff">user${n}</a>
        <div role="button" tabindex="0" class="capbtn" style="display:flex"><span style="white-space:nowrap;overflow:hidden;text-overflow:clip;width:200px">Line one of a long caption that is cut off here</span><span aria-hidden="true">… more</span></div>
      </div></div>
    </div>
  </div></div>`;
const capScript = `<script>document.addEventListener('click', e => { const b = e.target.closest('.capbtn'); if (!b) return;
  const full = document.createElement('div'); full.className = 'capfull';
  full.innerHTML = '<span style="white-space:pre-line">Line one of a long caption that is cut off here\\nLinks: linktr.ee/foo, https://example.com/a?b=1. Mail me@mail.com <a href="/explore/tags/tag/">#tag</a></span>';
  b.replaceWith(full); });</script>`;
// Logged-in layout: the caption sits beside the video, cut by line-clamp inside a role=button
// Logged-in layout: captions beside the video, cut by line-clamp inside a role=button. Like Instagram,
// there's ONE open/folded state for all captions, and every toggle re-renders them as new elements.
const sideCap = `<div id="side" style="position:fixed;left:20px;bottom:20px;width:220px;color:#fff;font:14px/18px sans-serif"></div>
<script>
  window.__capOpen = false; window.__toggles = 0;
  function renderCaps() {
    document.getElementById('side').innerHTML = [1, 2, 3].map(n => '<div style="max-height:' + (__capOpen ? 475 : 110) + 'px;overflow:hidden"><div role="presentation"><div role="button" tabindex="0" class="clampbtn"><div dir="auto" style="'
      + (__capOpen ? 'display:block' : 'display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden') + '">Caption ' + n + ': ' + 'A long caption beside the reel. '.repeat(8)
      + '<a href="/explore/tags/cozy/">#cozy</a></div></div></div></div>').join('');
  }
  addEventListener('DOMContentLoaded', renderCaps);
  document.addEventListener('click', e => {
    if (e.target.closest('.clampbtn a')) { window.__tagClicks = (window.__tagClicks || 0) + 1; e.preventDefault(); }
    if (!e.target.closest('.clampbtn')) return;
    __capOpen = !__capOpen; __toggles++; setTimeout(renderCaps, 10);
  });
</script>`;
const reels = `<!doctype html><html><head><title>reels</title>${igScript}${capScript}</head><body style="margin:0;background:#000">
<main>${sideCap}<div id="col" style="height:900px;overflow-y:auto;scroll-snap-type:y mandatory">${[1, 2, 3].map(reel).join('')}</div></main></body></html>`;
const direct = `<!doctype html><html><head><title>direct</title>${igScript}<script>window.__gifPick=0;</script></head><body style="margin:0;background:#000;color:#fff">
<main style="padding:20px;display:flex;gap:20px">
  <div id="gif-picker" role="dialog" style="width:340px;display:grid;grid-template-columns:repeat(3,104px);gap:6px">
    <div role="button" onclick="window.__gifPick++"><video id="gif1" src="https://cdn.example.test/gif1.mp4" muted loop playsinline style="width:104px;height:90px;display:block;background:#333"></video></div>
    <button type="button" onclick="window.__gifPick++"><video id="gif2" src="https://cdn.example.test/gif2.mp4" muted loop playsinline style="width:104px;height:90px;display:block;background:#333"></video></button>
  </div>
  <video id="chatgif" src="https://media1.giphy.com/media/abc/giphy.mp4" muted loop playsinline style="width:240px;height:200px;display:block;background:#333"></video>
  <video id="dmvid" src="https://cdn.example.test/dmvid.mp4" playsinline style="width:280px;height:360px;display:block;background:#222"></video>
</main></body></html>`;

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const reqs = [];
const posted = [];
const gqlPosted = [];
const shareRecent = [
  { __typename: 'ShareSheetUser', pk: '101', username: 'alice_dm', full_name: 'Alice DM', profile_pic_url: 'https://cdn.example.test/u1.jpg' },
  { __typename: 'ShareSheetThread', thread_id: '9001', thread_title: 'Squad Chat', thread_image_url: 'https://cdn.example.test/g1.jpg', users: [] },
  { __typename: 'ShareSheetUser', pk: '102', username: 'bob_dm', full_name: 'Bob DM', profile_pic_url: '' }
];
const shareSearch = [
  { __typename: 'ShareSheetUser', pk: '103', username: 'charlie_dm', full_name: 'Charlie DM', profile_pic_url: '' }
];
const fixtures = async route => {
  const u = new URL(route.request().url());
  reqs.push(u.pathname);
  let m;
  if (u.pathname === '/api/graphql') {
    const rq = route.request();
    const form = Object.fromEntries(new URLSearchParams(rq.postData() || ''));
    const op = form.fb_api_req_friendly_name || rq.headers()['x-fb-friendly-name'] || '';
    const vars = JSON.parse(form.variables || '{}');
    gqlPosted.push({ op, docId: form.doc_id, vars, csrf: rq.headers()['x-csrftoken'] });
    if (op === 'PolarisShareSheetV3NullStateQuery') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { get_paginated_share_sheet_ranked_items: { ranked_items: shareRecent } } }) });
    }
    if (op === 'PolarisShareSheetV3SearchResultsListQuery') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { xfb_combinedIGSearchQuery: { search_messenger_contact_v2: shareSearch } } }) });
    }
    if (op === 'IGDirectMediaShareMutation') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { direct_media_share_with_slide_response: { message_id: 'm1', timestamp_ms: '1700000000000' } } }) });
    }
    if (op === 'IGDirectReelShareMutation') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { xig_direct_clip_share_with_slide_msg_response: { message_id: 'm2', timestamp_ms: '1700000000000' } } }) });
    }
    if (op === 'IGDirectTextSendMutation') {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { xig_direct_text_send: { message_id: 'm3' } } }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":{}}' });
  }
  if (/^\/api\/v1\/discover\/explore_report(_undo)?\/$/.test(u.pathname)) {
    const rq = route.request();
    posted.push({ path: u.pathname, method: rq.method(), csrf: rq.headers()['x-csrftoken'], body: Object.fromEntries(new URLSearchParams(rq.postData() || '')) });
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":"ok"}' });
  }
  if ((m = u.pathname.match(/^\/api\/v1\/media\/(\d+)\/info\/$/))) {
    const hdr = route.request().headers()['x-ig-app-id'];
    const p = byId[m[1]];
    return route.fulfill({ status: p && hdr ? 200 : 404, contentType: 'application/json', body: JSON.stringify(p ? { items: [p] } : {}) });
  }
  if (u.pathname === '/expired.jpg') return route.fulfill({ status: 403, body: '' });
  if (u.pathname.endsWith('.jpg')) return route.fulfill({ status: 200, contentType: 'image/png', body: PNG });
  if (u.pathname.endsWith('.mp4')) return route.fulfill({ status: 404, body: '' });
  if (u.pathname.startsWith('/explore')) return route.fulfill({ status: 200, contentType: 'text/html', body: explore });
  if (u.pathname.startsWith('/reels/')) return route.fulfill({ status: 200, contentType: 'text/html', body: reels });
  if (u.pathname.startsWith('/direct/')) return route.fulfill({ status: 200, contentType: 'text/html', body: direct });
  if (u.pathname === '/') return route.fulfill({ status: 200, contentType: 'text/html', body: feed });
  return route.fulfill({ status: 404, body: '' });
};
await ctx.route(/instagram\.com|example\.test|giphy\.com/, fixtures);
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://www.instagram.com' });
await ctx.addCookies([{ name: 'csrftoken', value: 'testcsrf', domain: '.instagram.com', path: '/' }]);

const logs = [];
const page = await ctx.newPage();
page.on('console', m => { if (m.type() === 'error' || /IGB/.test(m.text())) logs.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', e => logs.push('[pageerror] ' + e.message));

const r = {};
const ok = {};
const check = (name, cond, detail) => { ok[name] = !!cond; r[name] = detail; };

// ---------- feed: native controls + audio ----------
await page.goto('https://www.instagram.com/');
await page.waitForTimeout(1500);
const feedState = await page.evaluate(() => {
  const v = document.querySelector('#vid video'), vr = v.getBoundingClientRect();
  const at = (fx, fy) => document.elementFromPoint(vr.left + vr.width * fx, vr.top + vr.height * fy);
  return {
    attr: document.documentElement.dataset.igbVideo,
    controls: v.controls, muted: v.muted, volume: v.volume, loop: v.loop,
    overlays: document.querySelectorAll('.igb-ov').length,
    centerIsVideo: at(.5, .5) === v, cornerIsVideo: at(.97, .97) === v,
    linkHref: v.closest('a')?.getAttribute('href') ?? null,
  };
});
check('settings attribute', /"mode":"volume"/.test(feedState.attr || ''), feedState.attr);
check('feed video native controls', feedState.controls && feedState.loop, feedState);
check('Instagram overlay click-through', feedState.overlays >= 1 && feedState.centerIsVideo && feedState.cornerIsVideo, feedState);
check('Instagram mute blocked, volume 40%', feedState.muted === false && Math.abs(feedState.volume - 0.4) < 0.01, feedState);
check('reel link parked', feedState.linkHref === null, feedState.linkHref);

// clicking the video (its controls) must not reach Instagram's router
const vb = await page.locator('#vid video').boundingBox();
await page.mouse.click(vb.x + vb.width / 2, vb.y + vb.height / 2);
await page.waitForTimeout(300);
const afterVidClick = await page.evaluate(() => ({ nav: window.__igNav, url: location.pathname, lb: !!document.querySelector('.igb-lb') }));
check('video click stays on page', afterVidClick.nav === 0 && afterVidClick.url === '/' && !afterVidClick.lb, afterVidClick);

// Instagram mutes a video when you click it (to pause / resume): with browser controls on that's never the user's
await page.mouse.move(vb.x + vb.width / 2, vb.y + vb.height / 2);
await page.mouse.down(); await page.mouse.up();
const clickMute = await page.evaluate(() => { const v = document.querySelector('#vid video'); v.muted = true; return { muted: v.muted, user: v.dataset.igbUserAudio || null }; });
check('page mute right after a click on the video ignored (browser controls on)', clickMute.muted === false && !clickMute.user, clickMute);
// the user changes volume with the browser controls (no page setter: done through another frame's setter)
await page.mouse.down(); await page.mouse.up();
await page.evaluate(() => { const v = document.querySelector('#vid video'), f = document.createElement('iframe'); document.body.append(f);
  Object.getOwnPropertyDescriptor(f.contentWindow.HTMLMediaElement.prototype, 'volume').set.call(v, 0.9); f.remove(); });
await page.evaluate(() => new Promise(r => setTimeout(r, 300)));
await page.evaluate(() => { const v = document.querySelector('#vid video'); v.muted = true; });
const userVol = await page.evaluate(() => { const v = document.querySelector('#vid video'); return { volume: v.volume, muted: v.muted, user: v.dataset.igbUserAudio || null, sess: document.documentElement.dataset.bbSessionVol || null }; });
check('user volume from browser controls kept, page mute still ignored', Math.abs(userVol.volume - 0.9) < 0.01 && userVol.muted === false && userVol.user === '1' && Math.abs(+userVol.sess - 0.9) < 0.01, userVol);
// a second manual drag updates the session volume, and a new video on the same page inherits it (until reload)
await page.evaluate(() => { const v = document.querySelector('#vid video'), f = document.createElement('iframe'); document.body.append(f);
  Object.getOwnPropertyDescriptor(f.contentWindow.HTMLMediaElement.prototype, 'volume').set.call(v, 0.72); f.remove(); });
await page.evaluate(() => new Promise(r => setTimeout(r, 150)));
const nextVol = await page.evaluate(() => {
  const v2 = document.createElement('video');
  v2.style.cssText = 'width:320px;height:320px';
  document.querySelector('#vid').append(v2);
  v2.muted = true;
  v2.play().catch(() => {});
  const out = { volume: v2.volume, muted: v2.muted, sess: document.documentElement.dataset.bbSessionVol || null };
  v2.remove();
  return out;
});
check('subsequent video inherits updated manual session volume until reload', Math.abs(nextVol.volume - 0.72) < 0.01 && nextVol.muted === false && Math.abs(+nextVol.sess - 0.72) < 0.01, nextVol);

// ---------- feed photo → lightbox at the active carousel slide ----------
const pb = await page.locator('#photo img').boundingBox();
await page.mouse.dblclick(pb.x + 100, pb.y + 100);
await page.waitForTimeout(500);
check('double click (like) does not open lightbox', !(await page.$('.igb-lb')), null);

// swiping a carousel (press, drag, release on the photo) still ends in a click where it's released
await page.mouse.move(pb.x + 100, pb.y + 250);
await page.mouse.down();
await page.mouse.move(pb.x + 300, pb.y + 250, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(500);
check('carousel swipe does not open lightbox', !(await page.$('.igb-lb')), null);

await page.mouse.click(pb.x + 100, pb.y + 100);
await page.waitForSelector('.igb-lb .igb-lb-dots i', { timeout: 5000 });
await page.waitForTimeout(300);
const lbFeed = await page.evaluate(() => ({
  dots: document.querySelectorAll('.igb-lb-dots i').length,
  on: [...document.querySelectorAll('.igb-lb-dots i')].findIndex(i => i.classList.contains('on')),
  src: document.querySelector('.igb-lb-stage img')?.src,
  user: document.querySelector('.igb-lb-user')?.textContent,
  meta: document.querySelector('.igb-lb-meta')?.textContent,
  feedPaused: document.querySelector('#vid video').paused,
  lbAttr: document.documentElement.hasAttribute('data-igb-lb'),
}));
check('feed photo opens at active slide', lbFeed.dots === 3 && lbFeed.on === 1 && lbFeed.user === 'alice', lbFeed);
check('full-res image swapped in', /a2_full\.jpg$/.test(lbFeed.src || ''), lbFeed.src);
check('page videos paused while open', lbFeed.feedPaused && lbFeed.lbAttr, lbFeed);
const blocked = await page.evaluate(async () => { const v = document.querySelector('#vid video'); await v.play().catch(() => {}); return v.paused; });
check('page video cannot restart while open', blocked, blocked);

// ---------- explore grid → lightbox, stepping, closing ----------
await page.keyboard.press('Escape');
await page.goto('https://www.instagram.com/explore/');
await page.waitForTimeout(1200);
const tile = await page.evaluate(() => { const v = document.getElementById('tilevid'); return { controls: v.controls, muted: v.muted }; });
check('grid preview video left alone', !tile.controls && tile.muted, tile);

// ---------- chat GIF picker & Giphy GIFs left alone; real DM video keeps controls ----------
await page.goto('https://www.instagram.com/direct/t/123/');
await page.waitForTimeout(1200);
const dmState = await page.evaluate(() => {
  const info = id => { const v = document.getElementById(id); return { controls: v.controls, muted: v.muted, native: v.dataset.igbNative || null }; };
  return { gif1: info('gif1'), gif2: info('gif2'), chatgif: info('chatgif'), dmvid: info('dmvid') };
});
await page.click('#gif1');
await page.click('#gif2');
const gifPicks = await page.evaluate(() => window.__gifPick);
check('chat GIF picker tiles left alone and clickable', !dmState.gif1.controls && !dmState.gif1.native && dmState.gif1.muted && !dmState.gif2.controls && !dmState.gif2.native && dmState.gif2.muted && gifPicks === 2, { ...dmState, gifPicks });
check('sent Giphy GIF left alone, real DM video gets native controls', !dmState.chatgif.controls && dmState.chatgif.muted && dmState.dmvid.controls && !dmState.dmvid.muted, dmState);
await page.goto('https://www.instagram.com/explore/');
await page.waitForTimeout(800);

const histBefore = await page.evaluate(() => history.length);
await page.click('a[href="/p/PHOTOAAAAAA/"]');
await page.waitForSelector('.igb-lb .igb-lb-dots i', { timeout: 5000 });
const lbGrid = await page.evaluate(() => ({ url: location.pathname, nav: window.__igNav, meta: document.querySelector('.igb-lb-meta')?.textContent, cap: document.querySelector('.igb-lb-cap')?.textContent }));
check('grid tile opens lightbox, not Instagram', lbGrid.url === '/explore/' && lbGrid.nav === 0 && /1 \/ 3/.test(lbGrid.meta), lbGrid);
check('caption shown', lbGrid.cap === 'Carousel caption', lbGrid.cap);
const side = await page.evaluate(() => { const b = document.querySelector('.igb-lb-bar').getBoundingClientRect(), m = document.querySelector('.igb-lb-stage').getBoundingClientRect(); return { barLeft: Math.round(b.left), stageRight: Math.round(m.right), barTop: Math.round(b.top), barH: Math.round(b.height) }; });
check('caption panel beside the media', side.barLeft >= side.stageRight && side.barTop === 0 && side.barH === 900, side);

await page.keyboard.press('ArrowRight');
const slide2 = await page.evaluate(() => [...document.querySelectorAll('.igb-lb-dots i')].findIndex(i => i.classList.contains('on')));
check('arrow steps through carousel', slide2 === 1, slide2);

// wheel past the last slide → next post (a video, already prefetched)
const n0 = reqs.filter(p => p.startsWith('/api/')).length;
for (let i = 0; i < 2; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(300); }
await page.waitForSelector('.igb-lb-stage video', { timeout: 5000 });
const lbVid = await page.evaluate(() => { const v = document.querySelector('.igb-lb-stage video'); return { src: v.getAttribute('src'), controls: v.controls, muted: v.muted, volume: v.volume, meta: document.querySelector('.igb-lb-meta')?.textContent }; });
check('wheel moves on to next post', /2 \/ 3/.test(lbVid.meta), lbVid.meta);
check('lightbox video: best mp4, controls, 40%', lbVid.src.endsWith('b_high.mp4') && lbVid.controls && !lbVid.muted && Math.abs(lbVid.volume - 0.4) < 0.01, lbVid);
const n1 = reqs.filter(p => p.startsWith('/api/')).length;
check('next post came from prefetch', n1 === n0, { before: n0, after: n1 });

await page.keyboard.press('ArrowUp');
const backUp = await page.evaluate(() => document.querySelector('.igb-lb-meta')?.textContent);
check('ArrowUp goes to previous post', /1 \/ 3/.test(backUp), backUp);

await page.goBack();
await page.waitForTimeout(300);
const closed = await page.evaluate(() => ({ lb: !!document.querySelector('.igb-lb'), url: location.pathname, attr: document.documentElement.hasAttribute('data-igb-lb') }));
check('Back button closes lightbox', !closed.lb && closed.url === '/explore/' && !closed.attr, closed);

await page.click('a[href="/p/SINGLECCCCC/"]');
await page.waitForSelector('.igb-lb');
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
const escClosed = await page.evaluate(() => ({ lb: !!document.querySelector('.igb-lb'), len: history.length }));
check('Esc closes and pops its history entry', !escClosed.lb, { ...escClosed, histBefore });

// ---------- downloads ----------
await page.goto('https://www.instagram.com/');
await page.waitForTimeout(1200);
const photo = await page.locator('#photo img').boundingBox();
await page.mouse.move(photo.x + 200, photo.y + 200);
await page.waitForSelector('.igb-tools:not([hidden]) .igb-tool', { timeout: 3000 });
const toolCount = await page.locator('.igb-tools .igb-tool').count();
check('hover bar on carousel photo (this / all / open / share / copy / embed / fox / not interested)', toolCount === 8, toolCount);
let dl = page.waitForEvent('download', { timeout: 5000 });
await page.locator('.igb-tools .igb-tool').first().click();
let name = (await dl.catch(() => null))?.suggestedFilename();
check('download current slide, named from pattern', name === 'alice_PHOTOAAAAAA_2.jpg', name);
const names = [];
page.on('download', d => names.push(d.suggestedFilename()));
await page.locator('.igb-tools .igb-dl-all').click();
await page.waitForTimeout(1500);
check('download all slides', names.join() === 'alice_PHOTOAAAAAA_1.jpg,alice_PHOTOAAAAAA_2.jpg,alice_PHOTOAAAAAA_3.jpg', names);

// dragging a carousel moves the slide, not the column of buttons
await page.mouse.move(photo.x + 200, photo.y + 200);
await page.waitForTimeout(250);
const barBox = () => page.evaluate(() => { const b = document.querySelector('.igb-tools'), r = b?.getBoundingClientRect(); return r && { left: Math.round(r.left), top: Math.round(r.top), w: Math.round(r.width), hidden: b.hidden }; });
await page.waitForSelector('.igb-tools:not([hidden]) .igb-tool', { timeout: 3000 });
const bar0 = await barBox();
const dragTo = await page.locator('#vid video').boundingBox();
await page.mouse.down();
await page.mouse.move(dragTo.x + 150, dragTo.y + 150, { steps: 10 });
await page.waitForTimeout(150);
const bar1 = await barBox();
await page.mouse.up();
check('buttons stay put while a carousel is dragged', bar0 && bar1 && bar0.w > 0 && !bar0.hidden && !bar1.hidden && bar0.left === bar1.left && bar0.top === bar1.top, { bar0, bar1 });

await page.locator('#single img').scrollIntoViewIfNeeded();
await page.waitForTimeout(200);
const single = await page.locator('#single img').boundingBox();
await page.mouse.move(single.x + 200, single.y + 200);
await page.waitForTimeout(300);
dl = page.waitForEvent('download', { timeout: 5000 });
await page.keyboard.press('Alt+S');
name = (await dl.catch(() => null))?.suggestedFilename();
check('Alt+S downloads media under mouse', name === 'carol_SINGLECCCCC_1.jpg', name);
await page.mouse.click(single.x + 200, single.y + 200);
await page.waitForSelector('.igb-lb .igb-tools-inline .igb-tool', { timeout: 5000 });
const lbLinks = await page.evaluate(() => [...document.querySelectorAll('.igb-lb-cap a')].map(a => a.getAttribute('href') + (a.target ? ' new-tab' : '')));
check('lightbox caption: address, @mention and #hashtag are links', lbLinks.join() === 'https://example.com/x new-tab,/dave/,/explore/tags/tag/', lbLinks);
dl = page.waitForEvent('download', { timeout: 5000 });
await page.keyboard.press('d');
name = (await dl.catch(() => null))?.suggestedFilename();
check('lightbox D key downloads', name === 'carol_SINGLECCCCC_1.jpg', name);
await page.keyboard.press('Escape');

// ---------- buttons stay up; link for Discord ----------
await page.goto('https://www.instagram.com/');
await page.waitForTimeout(800);
await page.mouse.move(5, 5);
await page.waitForTimeout(500);
const stay = await page.evaluate(() => { const b = document.querySelector('.igb-tools'); const r = document.querySelector('#vid video').getBoundingClientRect(), br = b?.getBoundingClientRect();
  return { shown: !!b && !b.hidden, n: b?.querySelectorAll('.igb-tool').length, besideVideo: !!br && br.left >= r.right && br.top >= r.top }; });
check('buttons stay up beside the post in view, mouse elsewhere', stay.shown && stay.n >= 3 && stay.besideVideo, stay);
await page.locator('.igb-tools .igb-embed-btn').click().catch(() => {});
await page.waitForTimeout(400);
const copied = await page.evaluate(async () => ({ toast: document.querySelector('.igb-toast')?.textContent, clip: await navigator.clipboard.readText().catch(e => 'ERR ' + e.message) }));
check('link button copies Discord embed link (reel path for a video)', copied.clip === 'https://oginstagram.com/reel/VIDEOBBBBBB/' && /Copied https:\/\/oginstagram\.com\/reel\/VIDEOBBBBBB\//.test(copied.toast || ''), copied);
await page.locator('.igb-tools .igb-copy-btn').click().catch(() => {});
await page.waitForTimeout(300);
const copiedRaw = await page.evaluate(async () => ({ toast: document.querySelector('.igb-toast')?.textContent, clip: await navigator.clipboard.readText().catch(e => 'ERR ' + e.message) }));
check('copy button copies plain Instagram link (no embed fixer)', copiedRaw.clip === 'https://www.instagram.com/reel/VIDEOBBBBBB/' && /Copied https:\/\/www\.instagram\.com\/reel\/VIDEOBBBBBB\//.test(copiedRaw.toast || ''), copiedRaw);

// ---------- feed video overlays: top header lifted above video, bottom circles hidden ----------
await page.locator('#vidov video').scrollIntoViewIfNeeded();
await page.waitForTimeout(800);
const vidov = await page.evaluate(() => {
  const v = document.querySelector('#vidov video'), vr = v.getBoundingClientRect();
  const hdr = document.querySelector('#vidov .tophdr'), hr = hdr.getBoundingClientRect();
  const usr = document.querySelector('#vidov .hdruser'), ur = usr.getBoundingClientRect();
  const more = document.querySelector('#vidov .hdrmore');
  const mc = document.querySelector('#vidov .mutecircle');
  const tc = document.querySelector('#vidov .tagcircle');
  const ec = document.querySelector('#vidov .emptycircle');
  return {
    lifted: hdr.classList.contains('igb-lifted-top') && hr.bottom <= vr.top + 1 && hr.bottom >= vr.top - 12,
    hdrVisible: getComputedStyle(hdr).opacity === '1' && getComputedStyle(more).opacity === '1',
    hdrHit: document.elementFromPoint(ur.left + 4, ur.top + 4) === usr,
    muteCircleHidden: getComputedStyle(mc).opacity === '0',
    tagCircleHidden: getComputedStyle(tc).opacity === '0',
    emptyCircleHidden: getComputedStyle(ec).opacity === '0',
    cornerIsVideo: document.elementFromPoint(vr.right - 20, vr.bottom - 20) === v,
    uncropped: v.classList.contains('igb-feed-vid') && getComputedStyle(v).objectFit === 'contain',
  };
});
check('feed video: top header lifted above video, still clickable', vidov.lifted && vidov.hdrVisible && vidov.hdrHit, vidov);
check('feed video: bottom-right circle wrappers hidden, video controls reachable', vidov.muteCircleHidden && vidov.tagCircleHidden && vidov.emptyCircleHidden && vidov.cornerIsVideo, vidov);
check('feed video: uncropped via object-fit: contain', vidov.uncropped, vidov);

// ---------- modal opened over feed (e.g. from chat): buttons outside modal, copies modal post ----------
await page.evaluate(() => {
  history.pushState({}, '', '/p/SINGLECCCCC/');
  const dlg = document.createElement('div');
  dlg.id = 'igmodal';
  dlg.setAttribute('role', 'dialog');
  dlg.style.cssText = 'position:fixed;inset:0;z-index:100;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center';
  dlg.innerHTML = '<article id="modalcard" style="display:flex;width:960px;height:680px;background:#111">'
    + '<div style="width:600px;height:680px"><img src="https://cdn.example.test/c1_small.jpg" style="width:600px;height:680px;display:block"></div>'
    + '<div id="modalcomments" style="width:360px;height:680px;background:#181818;color:#fff;padding:12px">comments sidebar</div>'
    + '</article>';
  document.body.append(dlg);
});
await page.waitForTimeout(400);
// Move mouse over the modal's comments sidebar (where old buttons overlapped)
const mcBox = await page.locator('#modalcomments').boundingBox();
await page.mouse.move(mcBox.x + 50, mcBox.y + 80);
await page.waitForTimeout(400);
const modalBar = await page.evaluate(() => {
  const b = document.querySelector('.igb-tools');
  const card = document.getElementById('modalcard').getBoundingClientRect();
  const br = b?.getBoundingClientRect();
  return { shown: !!b && !b.hidden, onDark: b?.classList.contains('igb-on-dark'), outsideCard: !!br && br.left >= card.right, br, card: { left: card.left, right: card.right, top: card.top } };
});
await page.locator('.igb-tools .igb-embed-btn').click().catch(() => {});
await page.waitForTimeout(300);
const modalClip = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
check('modal over feed: buttons sit outside the modal card (off comments)', modalBar.shown && modalBar.onDark && modalBar.outsideCard, modalBar);
check('modal over feed: copy link copies modal post, not background feed', modalClip === 'https://oginstagram.com/p/SINGLECCCCC/', { modalClip });
await page.evaluate(() => { document.getElementById('igmodal')?.remove(); history.pushState({}, '', '/'); });

// ---------- not interested ----------
await page.goto('https://www.instagram.com/');
await page.waitForTimeout(1000);
await page.locator('#single img').scrollIntoViewIfNeeded();
const sb = await page.locator('#single img').boundingBox();
await page.mouse.move(sb.x + 200, sb.y + 200);
await page.waitForSelector('.igb-tools:not([hidden]) .igb-ni-btn', { timeout: 3000 }).catch(() => {});
await page.locator('.igb-tools .igb-ni-btn').click().catch(() => {});
await page.waitForSelector('.igb-toast', { timeout: 3000 }).catch(() => {});
const ni = await page.evaluate(() => ({ hidden: document.getElementById('single').classList.contains('igb-ni'), toast: document.querySelector('.igb-toast')?.textContent }));
const niReq = posted.find(p => p.path === '/api/v1/discover/explore_report/');
check('not interested: POST explore_report with media pk + csrf', niReq && niReq.method === 'POST' && niReq.body.m_pk === mediaId('SINGLECCCCC') && niReq.csrf === 'testcsrf', niReq);
check('not interested: feed post collapses, toast shown', ni.hidden && /Not interested/.test(ni.toast || ''), ni);
await page.locator('.igb-toast button').click().catch(() => {});
await page.waitForTimeout(300);
const undo = posted.find(p => p.path === '/api/v1/discover/explore_report_undo/');
const unhidden = await page.evaluate(() => !document.getElementById('single').classList.contains('igb-ni'));
check('not interested: Undo', undo?.body.m_pk === mediaId('SINGLECCCCC') && unhidden, { undo, unhidden });

// ---------- Quick Share popover: pinned people, search, 1-click send, multi-select + note, lightbox ----------
{
  const sb = await page.locator('#single img').boundingBox();
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
  await page.waitForSelector('.igb-tools:not([hidden]) .igb-share-btn', { timeout: 3000 }).catch(() => {});
  await page.locator('.igb-tools .igb-share-btn').click();
  await page.waitForSelector('.igb-share-pop .igb-share-row', { timeout: 3000 }).catch(() => {});
  const initialRows = await page.evaluate(() => [...document.querySelectorAll('.igb-share-row')].map(r => r.dataset.key));
  check('quick share: popover opens and loads recent users + group chats', initialRows.join(',') === 'user:101,thread:9001,user:102', { initialRows });

  // Pin group chat Squad Chat (thread:9001): moves to Pinned section and persists across reopen
  await page.locator('.igb-share-row[data-key="thread:9001"] .igb-share-pin').click();
  await page.waitForTimeout(250);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  const closedByEsc = !(await page.$('.igb-share-pop'));
  await page.locator('.igb-tools .igb-share-btn').click();
  await page.waitForSelector('.igb-share-pop .igb-share-row', { timeout: 3000 }).catch(() => {});
  const afterPin = await page.evaluate(() => ({
    secs: [...document.querySelectorAll('.igb-share-sec')].map(s => s.textContent),
    keys: [...document.querySelectorAll('.igb-share-row')].map(r => r.dataset.key),
    pinnedFirst: document.querySelector('.igb-share-row')?.dataset.key === 'thread:9001'
  }));
  check('quick share: pin persists to top across reopen and Esc closes', closedByEsc && afterPin.pinnedFirst && afterPin.secs[0] === 'Pinned' && afterPin.keys[0] === 'thread:9001', { closedByEsc, afterPin });

  // Search queries PolarisShareSheetV3SearchResultsListQuery
  await page.locator('.igb-share-search').fill('char');
  await page.waitForTimeout(450);
  const searchKeys = await page.evaluate(() => [...document.querySelectorAll('.igb-share-row')].map(r => r.dataset.key));
  const searchReq = gqlPosted.find(g => g.op === 'PolarisShareSheetV3SearchResultsListQuery' && g.vars.search_text === 'char');
  check('quick share: search calls GraphQL and renders results', !!searchReq && searchKeys.includes('user:103'), { searchReq, searchKeys });
  await page.locator('.igb-share-search').fill('');
  await page.waitForTimeout(250);

  // Quick 1-click send to Alice DM (user:101)
  const beforeOne = gqlPosted.length;
  await page.locator('.igb-share-row[data-key="user:101"] .igb-share-one').click();
  await page.waitForTimeout(300);
  const oneReq = gqlPosted.slice(beforeOne).find(g => g.op === 'IGDirectMediaShareMutation');
  const oneMarked = await page.evaluate(() => document.querySelector('.igb-share-row[data-key="user:101"] .igb-share-one')?.textContent === '✓');
  check('quick share: 1-click send calls IGDirectMediaShareMutation', oneReq?.vars?.data?.media_id === mediaId('SINGLECCCCC') && oneReq?.vars?.send_data?.recipient_users === '["101"]' && oneMarked, { oneReq, oneMarked });

  // Multi-select (pinned group thread:9001 + user:102) + optional note + Send to 2
  await page.locator('.igb-share-row[data-key="thread:9001"] .igb-share-cb').click();
  await page.locator('.igb-share-row[data-key="user:102"] .igb-share-cb').click();
  const btnText = await page.locator('.igb-share-send-all').textContent();
  await page.locator('.igb-share-note').fill('check this out');
  const beforeMulti = gqlPosted.length;
  await page.locator('.igb-share-send-all').click();
  await page.waitForTimeout(400);
  const multiReqs = gqlPosted.slice(beforeMulti);
  const mediaSends = multiReqs.filter(g => g.op === 'IGDirectMediaShareMutation');
  const textSends = multiReqs.filter(g => g.op === 'IGDirectTextSendMutation');
  const sentToThread = mediaSends.some(g => g.vars?.send_data?.thread_id === '9001' && g.vars?.send_data?.recipient_users === null);
  const sentToUser = mediaSends.some(g => g.vars?.send_data?.recipient_users === '["102"]' && g.vars?.send_data?.thread_id === null);
  const notesOk = textSends.length === 2 && textSends.every(g => g.vars?.text?.sensitive_string_value === 'check this out');
  const popClosedAfterSend = !(await page.$('.igb-share-pop'));
  check('quick share: multi-select + note sends to user and group thread', btnText === 'Send to 2' && sentToThread && sentToUser && notesOk && popClosedAfterSend, { btnText, sentToThread, sentToUser, notesOk, popClosedAfterSend });

  // Click-hold & drag multi-select + Quick Groups (create, persist, toggle-select, 1-click send, delete)
  await page.locator('.igb-tools .igb-share-btn').click();
  await page.waitForSelector('.igb-share-pop .igb-share-row', { timeout: 3000 }).catch(() => {});
  const r0Box = await page.locator('.igb-share-row').nth(0).boundingBox();
  const r2Box = await page.locator('.igb-share-row').nth(2).boundingBox();
  await page.mouse.move(r0Box.x + 40, r0Box.y + r0Box.height / 2);
  await page.mouse.down();
  await page.mouse.move(r2Box.x + 40, r2Box.y + r2Box.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  const dragSelected = await page.evaluate(() => [...document.querySelectorAll('.igb-share-row.sel')].map(r => r.dataset.key));
  const dragBtnText = await page.locator('.igb-share-send-all').textContent();
  check('quick share: click-hold & drag multi-selects across rows', dragSelected.length === 3 && dragBtnText === 'Send to 3', { dragSelected, dragBtnText });

  // Save selected 3 as a Quick Group "Squad", close & reopen to verify persistence
  await page.locator('.igb-share-new-grp').click();
  await page.locator('.igb-share-gname').fill('Meme Squad');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(250);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  await page.locator('.igb-tools .igb-share-btn').click();
  await page.waitForSelector('.igb-share-group-row', { timeout: 3000 }).catch(() => {});
  const grpState = await page.evaluate(() => {
    const g = document.querySelector('.igb-share-group-row');
    return g ? { name: g.querySelector('.igb-share-name')?.textContent, count: g.querySelector('.igb-share-gbadge')?.textContent, firstSec: document.querySelector('.igb-share-sec')?.textContent } : null;
  });
  // Clicking group row selects all 3 members
  await page.locator('.igb-share-group-row').click();
  await page.waitForTimeout(150);
  const grpSelectedCount = await page.locator('.igb-share-row.sel').count();
  // 1-click Send on the group sends to all 3 members
  const beforeGrpSend = gqlPosted.length;
  await page.locator('.igb-share-group-row .igb-share-one').click();
  await page.waitForTimeout(400);
  const grpSends = gqlPosted.slice(beforeGrpSend).filter(g => g.op === 'IGDirectMediaShareMutation');
  const grpMarked = await page.evaluate(() => document.querySelector('.igb-share-group-row .igb-share-one')?.textContent === '✓');
  // Delete group
  await page.locator('.igb-share-group-row .igb-share-gdel').click();
  await page.waitForTimeout(200);
  const grpDeleted = !(await page.$('.igb-share-group-row'));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(150);
  check('quick share: Quick Groups create, persist, select-all, 1-click send, and delete',
    grpState?.name === 'Meme Squad' && grpState?.count === '3' && grpState?.firstSec === 'Groups' &&
    grpSelectedCount === 3 && grpSends.length === 3 && grpMarked && grpDeleted,
    { grpState, grpSelectedCount, grpSendsCount: grpSends.length, grpMarked, grpDeleted });

  // Hover flyout: shows pinned chat when pinned + 1-click send; falls back to Top 5 when nothing pinned
  const shareBox = await page.locator('.igb-tools .igb-share-btn').boundingBox();
  await page.mouse.move(shareBox.x + shareBox.width / 2, shareBox.y + shareBox.height / 2);
  await page.waitForSelector('.igb-share-hover .igb-share-hitem', { timeout: 3000 }).catch(() => {});
  const hoverPinned = await page.evaluate(() => ({
    head: document.querySelector('.igb-share-hhead')?.textContent,
    keys: [...document.querySelectorAll('.igb-share-hitem')].map(el => el.dataset.key)
  }));
  const beforeHoverSend = gqlPosted.length;
  await page.locator('.igb-share-hover .igb-share-hitem').first().click();
  await page.waitForTimeout(300);
  const hoverSent = gqlPosted.slice(beforeHoverSend).some(g => g.op === 'IGDirectMediaShareMutation' && g.vars?.send_data?.thread_id === '9001');
  // Unpin thread:9001 and re-hover: should show Top 5 recent
  await page.mouse.move(5, 5);
  await page.waitForTimeout(300);
  await page.evaluate(() => IGB.saveSetting('pinnedShareRecipients', []));
  await page.waitForTimeout(250);
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
  await page.waitForSelector('.igb-tools:not([hidden]) .igb-share-btn', { timeout: 3000 }).catch(() => {});
  const shareBox2 = await page.locator('.igb-tools .igb-share-btn').boundingBox();
  await page.mouse.move(shareBox2.x + shareBox2.width / 2, shareBox2.y + shareBox2.height / 2);
  await page.waitForSelector('.igb-share-hover .igb-share-hitem', { timeout: 3000 }).catch(() => {});
  const hoverTop5 = await page.evaluate(() => ({
    head: document.querySelector('.igb-share-hhead')?.textContent,
    count: document.querySelectorAll('.igb-share-hitem').length
  }));
  await page.mouse.move(5, 5);
  await page.waitForTimeout(300);
  check('quick share: hover flyout shows pinned (1-click send) or Top 5 when unpinned',
    hoverPinned.head === 'Quick send' && hoverPinned.keys.join(',') === 'thread:9001' && hoverSent &&
    hoverTop5.head === 'Top 5' && hoverTop5.count === 3,
    { hoverPinned, hoverSent, hoverTop5 });

  // A pin whose picture URL has expired gets the current one, saved back to the pin
  await page.evaluate(() => IGB.saveSetting('pinnedShareRecipients',
    [{ type: 'user', id: '101', name: 'Alice DM', sub: '@alice_dm', avatar: 'https://cdn.example.test/expired.jpg' }]));
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
  const shareBox3 = await page.locator('.igb-tools .igb-share-btn').boundingBox();
  await page.mouse.move(shareBox3.x + shareBox3.width / 2, shareBox3.y + shareBox3.height / 2);
  await page.waitForSelector('.igb-share-hover img[src$="/u1.jpg"]', { timeout: 3000 }).catch(() => {});
  const refreshed = await page.evaluate(() => ({
    img: document.querySelector('.igb-share-hover img')?.getAttribute('src'),
    saved: IGB.settings.pinnedShareRecipients[0]?.avatar
  }));
  await page.mouse.move(5, 5);
  await page.waitForTimeout(300);
  await page.evaluate(() => IGB.saveSetting('pinnedShareRecipients', []));
  check('quick share: an expired pinned picture is replaced and saved',
    refreshed.img === 'https://cdn.example.test/u1.jpg' && refreshed.saved === refreshed.img, refreshed);

  // Bonus fix: non-media modal [role="dialog"] in viewport center hides .igb-tools
  await page.evaluate(() => {
    const dlg = document.createElement('div');
    dlg.id = 'ig-share-modal';
    dlg.setAttribute('role', 'dialog');
    dlg.style.cssText = 'position:fixed;left:450px;top:150px;width:500px;height:600px;background:#262626;z-index:9999';
    dlg.textContent = 'Share';
    document.body.append(dlg);
  });
  await page.waitForTimeout(500);
  const hiddenOverModal = await page.evaluate(() => !!document.querySelector('.igb-tools')?.hidden);
  await page.evaluate(() => document.getElementById('ig-share-modal')?.remove());
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
  await page.waitForTimeout(500);
  const restoredAfterModal = await page.evaluate(() => document.querySelector('.igb-tools')?.hidden === false);
  check('non-media modal hides floating toolbar and restores when closed', hiddenOverModal && restoredAfterModal, { hiddenOverModal, restoredAfterModal });

  // Lightbox inline tools also include Quick Share button
  await page.locator('#single img').click();
  await page.waitForSelector('.igb-lb .igb-tools-inline .igb-share-btn', { timeout: 3000 }).catch(() => {});
  const lbHasShare = !!(await page.$('.igb-lb .igb-tools-inline .igb-share-btn'));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  check('lightbox inline tools include Quick Share button', lbHasShare, { lbHasShare });
}

// ---------- Reels tab: auto-scroll, not interested moves on ----------
await page.goto('https://www.instagram.com/reels/REELAAAAAAA/');
await page.waitForTimeout(1200);
const rLoop = await page.evaluate(() => [...document.querySelectorAll('#col video')].map(v => v.loop));
check('reels tab: no looping while auto-scroll is on', rLoop.length === 3 && rLoop.every(l => l === false), rLoop);
const centerOf = () => page.evaluate(() => [...document.querySelectorAll('#col video')].findIndex(v => { const r = v.getBoundingClientRect(); return r.top < 450 && r.bottom > 450; }));
const r0 = await centerOf();
await page.evaluate(() => document.getElementById('r1').dispatchEvent(new Event('ended')));
await page.waitForTimeout(900);
const r1 = await centerOf();
check('reels tab: reel ends -> next reel scrolled in', r0 === 0 && r1 === 1, { r0, r1 });
const rb = await page.locator('#r2').boundingBox();
await page.mouse.move(rb.x + 200, rb.y + 300);
await page.waitForSelector('.igb-tools:not([hidden]) .igb-ni-btn', { timeout: 3000 }).catch(() => {});
const before = posted.length;
await page.locator('.igb-tools .igb-ni-btn').click().catch(() => {});
await page.waitForTimeout(900);
const r2 = await centerOf();
const rReq = posted.slice(before).find(p => p.path === '/api/v1/discover/explore_report/');
check('reels tab: not interested marks the reel and moves on', rReq?.body.m_pk === mediaId('REELAAAAAAA') && r2 === 2, { rReq, r2 });

// captions: opened in full, addresses linked, caption kept visible and clickable over the video
await page.mouse.move(5, 5);
await page.waitForTimeout(900);
const cap = await page.evaluate(() => {
  const c = document.getElementById('cap3'), full = c.querySelector('.capfull');
  const links = [...c.querySelectorAll('a.igb-link')].map(a => a.getAttribute('href'));
  const user = c.querySelector('a[href="/user3/"]'), ur = user.getBoundingClientRect();
  const v = document.getElementById('r3'), vr = v.getBoundingClientRect(), mute = document.querySelector('#r3 ~ .ovl .mute');
  return { full: !!full, btn: !!c.querySelector('.capbtn'), links, text: full?.textContent,
    cls: c.closest('.igb-cap') ? 'igb-cap' : 'none', hiddenAncestor: !!c.closest('.igb-ov'), opacity: getComputedStyle(c).opacity,
    userHit: document.elementFromPoint(ur.left + 5, ur.top + 5) === user,
    centerIsVideo: document.elementFromPoint(vr.left + vr.width / 2, vr.top + vr.height / 2) === v,
    muteHidden: mute.classList.contains('igb-ov') && getComputedStyle(mute).opacity === '0', controls: v.controls };
});
check('reels caption opened in full', cap.full && !cap.btn, cap);
check('caption addresses become links (not e-mail)', cap.links.join() === 'https://linktr.ee/foo,https://example.com/a?b=1' && /Mail me@mail\.com/.test(cap.text || ''), cap);
check('caption over the video stays visible and clickable', cap.cls === 'igb-cap' && !cap.hiddenAncestor && cap.opacity === '1' && cap.userHit, cap);
check('reels: tap layer click-through, mute icon (corner, SVG title) hidden, controls on', cap.centerIsVideo && cap.muteHidden && cap.controls, cap);
const sideCapState = await page.evaluate(() => { const t = document.querySelector('#side [dir=auto]'); return { h: t.clientHeight, sh: t.scrollHeight, clamp: getComputedStyle(t).webkitLineClamp }; });
// clicks on the open caption don't fold it; its links still reach the page
const sideBox = await page.locator('#side [dir=auto]').first().boundingBox();
await page.mouse.click(sideBox.x + 30, sideBox.y + 8);
await page.waitForTimeout(300);
const afterText = await page.evaluate(() => getComputedStyle(document.querySelector('#side [dir=auto]')).webkitLineClamp);
const capsState = await page.evaluate(() => ({ toggles: window.__toggles, open: [...document.querySelectorAll('#side [dir=auto]')].map(t => getComputedStyle(t).webkitLineClamp) }));
const markedBefore = await page.evaluate(() => document.querySelectorAll('#side [data-igb-caption]').length);
await page.locator('#side a').first().click().catch(() => {});
await page.waitForTimeout(300);
const locked = await page.evaluate(() => ({ tag: window.__tagClicks || 0 }));
check('reels: open caption stays open on click, Instagram links still reach the page', afterText === 'none' && locked.tag === 1 && markedBefore === 3, { afterText, markedBefore, ...locked });
check('reels: shared caption state opened with one click, no open/fold loop', capsState.toggles === 1 && capsState.open.every(c => c === 'none'), capsState);
check('reels: caption beside the video (line-clamp) opened in full', sideCapState.clamp === 'none' && sideCapState.h > 54 && sideCapState.h >= sideCapState.sh - 2, sideCapState);

// auto-scroll button switches the setting
// in the button column beside the reel
const asState = () => page.evaluate(() => { const b = document.querySelector('.igb-tools:not([hidden]) .igb-as-btn'); return b ? b.getAttribute('aria-pressed') + ' ' + b.textContent : null; });
const as0 = await asState();
await page.click('.igb-tools .igb-as-btn').catch(() => {});
await page.waitForTimeout(500);
const as1 = await asState();
const loop1 = await page.evaluate(() => document.getElementById('r3').loop);
await page.click('.igb-tools .igb-as-btn').catch(() => {});
await page.waitForTimeout(500);
const as2 = await asState();
check('auto-scroll button in the column toggles it', as0 === 'true Auto' && as1 === 'false Off' && loop1 === true && as2 === 'true Auto', { as0, as1, loop1, as2 });
const look = await page.evaluate(() => { const b = document.querySelector('.igb-tools .igb-dl'), cs = getComputedStyle(b);
  return { bg: cs.backgroundColor, svg: !!b.querySelector('svg[stroke="currentColor"]'), w: Math.round(b.getBoundingClientRect().width) }; });
check('buttons look like Instagram action buttons (bare line icons)', look.bg === 'rgba(0, 0, 0, 0)' && look.svg && look.w === 40, look);

// a reel that comes up muted after the page has had a click gets the user's level back
const unmuted = await page.evaluate(() => new Promise(r => {
  document.getElementById('col').insertAdjacentHTML('beforeend', '<video id="rm" muted src="https://cdn.example.test/m.mp4" style="width:300px;height:300px"></video>');
  const v = document.getElementById('rm');
  Object.defineProperty(v, 'paused', { get: () => false });
  setTimeout(() => r({ muted: v.muted, volume: v.volume, active: navigator.userActivation.hasBeenActive }), 1000);
}));
check('reel stuck muted after a click gets unmuted', unmuted.active && unmuted.muted === false && Math.abs(unmuted.volume - 0.4) < 0.01, unmuted);
const asOff = await page.evaluate(() => { history.pushState({}, '', '/'); document.body.append(document.createElement('div')); return new Promise(r => setTimeout(() => r(!document.querySelector('.igb-tools:not([hidden]) .igb-as-btn')), 700)); });
check('auto-scroll button only on the Reels tab', asOff === true, asOff);

// ---------- settings panel: sidebar gear, Alt+W ----------
await page.goto('https://www.instagram.com/');
await page.waitForSelector('.igb-gear', { timeout: 3000 }).catch(() => {});
const gear = await page.evaluate(() => { const g = document.querySelector('.igb-gear'); return g && { text: g.querySelector('a > span').textContent, last: g === g.parentElement.lastElementChild, href: g.querySelector('a').getAttribute('href'), svg: g.querySelector('svg title')?.textContent }; });
check('sidebar gear entry cloned from Search', gear?.text === 'Better Browsing' && gear.last && gear.href === '#' && gear.svg === 'Better Browsing', gear);
await page.click('.igb-gear a');
await page.waitForSelector('.igb-settings', { timeout: 3000 }).catch(() => {});
const fInputs = await page.evaluate(() => document.querySelector('.igb-settings')?.shadowRoot?.querySelectorAll('[data-key]').length || 0);
check('gear opens settings panel', fInputs === 21 && page.url().endsWith('/'), { fInputs, url: page.url() });
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
const escP = await page.$('.igb-settings');
await page.keyboard.press('Alt+W');
await page.waitForTimeout(200);
const altP = await page.$('.igb-settings');
await page.keyboard.press('Alt+W');
await page.waitForTimeout(200);
check('Esc closes, Alt+W toggles panel', !escP && !!altP && !(await page.$('.igb-settings')), { esc: !!escP, alt: !!altP });

// ---------- settings panel → live settings change ----------
try {
  await page.keyboard.press('Alt+W');
  await page.waitForSelector('.igb-settings', { timeout: 3000 });
  await page.locator('.igb-settings select[data-key="videoMode"]').selectOption('muted');
  await page.waitForTimeout(600);
  const attr = await page.evaluate(() => document.documentElement.dataset.igbVideo);
  check('settings change reaches the page', /"mode":"muted"/.test(attr), attr);

  // Embed domain: a picker like the Reddit one, and the link button follows it
  await page.locator('.igb-settings input[data-key="embedHost"]').fill('vxinstagram.com');
  await page.locator('.igb-settings input[data-key="embedHost"]').dispatchEvent('change');
  await page.waitForTimeout(600);
  const hostSaved = await page.evaluate(() => IGB.api.storage.sync.get('settings').then(({ settings = {} }) => settings.embedHost));
  const hostOptions = await page.locator('.igb-settings #igb-embed-hosts option').count();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  await page.bringToFront();
  await page.mouse.move(5, 5);
  await page.waitForTimeout(300);
  const vb = await page.locator('#vid video').boundingBox().catch(() => null);
  if (vb) await page.mouse.move(vb.x + vb.width / 2, vb.y + vb.height / 2);
  await page.waitForTimeout(500);
  await page.locator('.igb-tools .igb-embed-btn').click().catch(() => {});
  await page.waitForTimeout(300);
  const clip2 = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
  check('embed domain picker changes the copied link', hostSaved === 'vxinstagram.com' && hostOptions === 5 && /^https:\/\/vxinstagram\.com\/reel\/VIDEOBBBBBB\//.test(clip2), { hostSaved, hostOptions, clip2 });
} catch (e) {
  check('settings change reaches the page', false, 'panel not reachable: ' + e.message);
}

// ---------- again in BROWSER: panel, perf and away checks ----------
{
  // BROWSER=firefox runs this part in Firefox (the part above always runs in Chromium)
  const FF = process.env.BROWSER === 'firefox', bt = FF ? firefox : chromium, bname = FF ? 'firefox' : 'chromium';
  const launchOpts = FF ? { firefoxUserPrefs: { 'media.autoplay.default': 0 } } : { args: ['--autoplay-policy=no-user-gesture-required'] };
  const b2 = await bt.launch(launchOpts);
  const c2 = await b2.newContext({ viewport: { width: 1400, height: 900 } });
  await c2.route(/instagram\.com|example\.test/, fixtures);
  await c2.addInitScript({ path: usFile });
  const p2 = await c2.newPage();
  p2.on('pageerror', e => logs.push('[userscript pageerror] ' + e.message));
  await p2.goto('https://www.instagram.com/');
  await p2.waitForTimeout(1500);
  check('userscript: idle page, the script changes nothing on its own, no feedback loop (' + bname + ')', (await idleMutations(p2)) <= 10, await p2.evaluate(() => window.__idleMut));
  const us = await p2.evaluate(() => { const v = document.querySelector('#vid video'); return { controls: v.controls, muted: v.muted, volume: v.volume, css: !!document.getElementById('igb-css') }; });
  check('userscript: controls + sound', us.controls && !us.muted && Math.abs(us.volume - 0.4) < 0.01 && us.css, us);
  await p2.keyboard.press('Alt+W');
  await p2.waitForTimeout(300);
  const panel = await p2.evaluate(() => { const r = document.querySelector('.igb-settings')?.shadowRoot; return { inputs: r?.querySelectorAll('[data-key]').length, vol: r?.querySelector('[data-key="videoVolume"]')?.value }; });
  check('userscript: Alt+W settings panel', panel.inputs === 21 && panel.vol === '40', panel);
  // real clicks inside the panel (shadow DOM) must not close it; a click on the backdrop does
  await p2.locator('.igb-settings [data-key="videoLoop"]').click().catch(() => {});
  await p2.waitForTimeout(300);
  const afterInside = await p2.evaluate(() => ({ open: !!document.querySelector('.igb-settings'), loop: JSON.parse(localStorage.getItem('igb-userscript-settings') || '{}').settings?.videoLoop }));
  await p2.mouse.click(10, 10);
  await p2.waitForTimeout(300);
  const afterOutside = await p2.evaluate(() => !!document.querySelector('.igb-settings'));
  check('userscript: clicks inside the panel keep it open, backdrop closes it', afterInside.open && afterInside.loop === false && !afterOutside, { afterInside, afterOutside });
  await p2.keyboard.press('Alt+W');
  await p2.waitForTimeout(300);
  await p2.evaluate(() => { const sel = document.querySelector('.igb-settings')?.shadowRoot?.querySelector('[data-key="videoMode"]'); if (!sel) return; sel.value = 'muted'; sel.dispatchEvent(new Event('change')); });
  await p2.waitForTimeout(400);
  const attr2 = await p2.evaluate(() => document.documentElement.dataset.igbVideo);
  check('userscript: settings change applies live', /"mode":"muted"/.test(attr2), attr2);
  for (const [k, v] of Object.entries(awayOk('userscript (' + bname + ')', await awayChecks(p2)))) check(k, v, null);
  await b2.close();
  const cost = await churnCost({ browserType: bt, name: bname, launchOpts, route: { re: /instagram\.com|example\.test/, fn: fixtures }, url: 'https://www.instagram.com/', usFile });
  check('userscript: on a page that keeps changing, the script adds little work (' + bname + ')', costOk(bname, cost), cost);
}

let fails = 0;
for (const [k, v] of Object.entries(ok)) {
  if (!v) fails++;
  console.log(`${v ? 'PASS' : 'FAIL'}  ${k}${v ? '' : '  ' + JSON.stringify(r[k])}`);
}
if (logs.length) console.log('\nconsole:\n' + logs.join('\n'));
await b1.close();
process.exit(fails ? 1 : 0);

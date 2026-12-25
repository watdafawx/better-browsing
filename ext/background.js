/* Better Browsing MV3 background (Chrome service worker / Firefox event page). ext/build.js fills in the
   __BB_* tokens. Event-driven, no state in module variables that must survive: the worker can sleep at any time.
     1. DNR: a per-site table of rules that block a site's own JS while that site's Fast UI owns the page
        (X 1001..1003, Pinterest 2001..2002, Reddit 3010..3013; Instagram is tweak-in-place and has none). The
        state per site lives in storage.local (`bb:block:<site>`); content scripts read and set it by message (bb-ext-get/set; xbb-*, pin-* aliases).
     2. `bb-load-hls`: injects reddit/hls.js into the asking tab on first Reddit video (scripting.executeScript).
     3. `bb-open-site-settings`: opens a site in a new tab and its settings panel once the page is ready.
     4. Dev builds only: polls the dev server (/version) to hot-reload the extension and the active covered tabs,
        and forwards the content scripts' logs to its /log (tagged [site]). */
(() => {
  const DEV = __BB_DEV__;
  const BUILD_ID = __BB_BUILD_ID__;
  const SITES = __BB_SITES__;
  const DEV_URL = 'http://127.0.0.1:47910';
  const api = typeof browser !== 'undefined' && browser.runtime ? browser : chrome;

  // ---- sites: which one a URL belongs to (patterns come from build-lib.js SITES) ----
  const res = SITES.map(s => ({ key: s.key, match: s.match.map(m => new RegExp(m)), exclude: s.exclude.map(m => new RegExp(m)) }));
  const siteOf = url => {
    if (!url) return '';
    for (const s of res) if (s.match.some(r => r.test(url)) && !s.exclude.some(r => r.test(url))) return s.key;
    return '';
  };
  const homeOf = key => (SITES.find(s => s.key === key) || {}).home || '';

  // ---- DNR rule registry. Rule ID ranges: X 1000-1099, Pinterest 2000-2099, Reddit 3000, Instagram 4000. ----
  // Uses session rules (`updateSessionRules`) with `excludedTabIds` so escaping to Native X / Native Pinterest
  // in one tab leaves every other tab of that site in Zero-JS mode.
  const blockRule = (id, urlFilter, initiatorDomains, resourceTypes, excludedTabIds) => {
    const condition = Object.assign({ urlFilter, initiatorDomains }, resourceTypes ? { resourceTypes } : {});
    if (excludedTabIds && excludedTabIds.length) condition.excludedTabIds = excludedTabIds;
    return { id, priority: 1, action: { type: 'block' }, condition };
  };
  const DNR = {
    x: {
      ids: [1001, 1002, 1003],
      build: excl => [
        blockRule(1001, '||abs.twimg.com/responsive-web/client-web/', ['x.com'], ['script'], excl),
        blockRule(1002, '||api.x.com/live_pipeline/', ['x.com'], null, excl),
        blockRule(1003, '||ingest.us.sentry.io/', ['x.com'], null, excl)
      ]
    },
    // Pinterest Fast UI (Zero-JS): `pinterest.com` covers www.pinterest.com and all regional subdomains (de., uk., …)
    pinterest: {
      ids: [2001, 2002, 2003],
      build: excl => [
        blockRule(2001, '||s.pinimg.com/webapp/', ['pinterest.com'], ['script'], excl),
        blockRule(2002, '||s.pinimg.com/webapp/', ['pinterest.com'], ['stylesheet'], excl)
      ]
    },
    // Reddit Fast UI (Zero-JS, M3). Captured on a logged-in www.reddit.com page (2026-12-10): the app is the
    // www.redditstatic.com/js/concat?chunks=… module bundles; Google sign-in and reCAPTCHA are only used by that app
    // (votes, saves, joins carry no captcha token, FAST-UI-PLAN.md §11.1). A comment does: the first Fast UI reply in a
    // tab asks `bb-allow-captcha`, which adds that tab to the reCAPTCHA rules' exclusions only (the app stays blocked).
    // Never blocked: documents, media, /svc/shreddit/*, graphql.
    reddit: {
      ids: [3010, 3011, 3012, 3013],
      build: (excl, cap) => {
        const capExcl = [...new Set(excl.concat(cap || []))];
        return [
          blockRule(3010, '||www.redditstatic.com/js/concat', ['reddit.com'], ['script'], excl),
          blockRule(3011, '||accounts.google.com/gsi/', ['reddit.com'], ['script', 'stylesheet', 'sub_frame'], excl),
          blockRule(3012, '||www.google.com/recaptcha/', ['reddit.com'], ['script', 'sub_frame', 'xmlhttprequest'], capExcl),
          blockRule(3013, '||www.gstatic.com/recaptcha/', ['reddit.com'], ['script'], capExcl)
        ];
      }
    },
    instagram: { ids: [], build: () => [] }
  };
  // Always-on verified telemetry & ad endpoints for Reddit (3001..3006) and Instagram (4001..4002)
  const NOISE_RULES = [
    blockRule(3001, '||id.rlcdn.com/', ['reddit.com']),
    blockRule(3002, '||pi.reddit.com/', ['reddit.com']),
    blockRule(3003, '||w3-reporting.reddit.com/', ['reddit.com']),
    blockRule(3004, '||www.reddit.com/svc/events', ['reddit.com']),
    blockRule(3005, '||www.redditstatic.com/shreddit/sentry-', ['reddit.com'], ['script']),
    blockRule(4001, '||graph.instagram.com/logging_client_events', ['instagram.com']),
    blockRule(4002, '||www.instagram.com/ads/igwww_ads_graphql', ['instagram.com'])
  ];
  // 3006 (/svc/shreddit/events) is retired: Reddit's comment box and delete wait on its answer, so blocking it left
  // a reply spinning forever (2026-12-10). Still listed so an old session rule is removed.
  const NOISE_IDS = NOISE_RULES.map(r => r.id).concat(3006);
  const blockKey = site => 'bb:block:' + site;
  const exclKey = site => 'bb:excl:' + site;
  const sess = api.storage && api.storage.session ? api.storage.session : api.storage.local;

  function devLog(level, args, meta) {
    if (!DEV) return;
    try {
      fetch(DEV_URL + '/log', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ t: Date.now(), level: level || 'log', args: args || [], meta: meta || null })
      }).catch(() => {});
    } catch {}
  }

  async function getExcl(site) {
    try { const r = await sess.get(exclKey(site)); return Array.isArray(r[exclKey(site)]) ? r[exclKey(site)] : []; } catch { return []; }
  }
  async function setExcl(site, list) {
    const clean = [...new Set(list.filter(n => typeof n === 'number' && n >= 0))];
    try { await sess.set({ [exclKey(site)]: clean }); } catch {}
    return clean;
  }
  // tabs where a Fast UI comment needed reCAPTCHA (Reddit only): the reCAPTCHA rules skip them, nothing else does
  const capKey = site => 'bb:cap:' + site;
  async function getCap(site) {
    try { const r = await sess.get(capKey(site)); return Array.isArray(r[capKey(site)]) ? r[capKey(site)] : []; } catch { return []; }
  }
  async function setCap(site, list) {
    const clean = [...new Set(list.filter(n => typeof n === 'number' && n >= 0))];
    try { await sess.set({ [capKey(site)]: clean }); } catch {}
    return clean;
  }
  async function syncRules(site, on, excl) {
    const d = DNR[site];
    if (!d || !d.ids.length) return false;
    const blocking = !!on;
    const rules = blocking ? d.build(excl, await getCap(site)) : [];
    const dnr = api.declarativeNetRequest;
    try {
      if (dnr.updateSessionRules) {
        await dnr.updateSessionRules({ removeRuleIds: d.ids, addRules: rules });
        // Clean up any legacy dynamic rules from pre-0.3.0 installs
        if (dnr.updateDynamicRules) await dnr.updateDynamicRules({ removeRuleIds: d.ids }).catch(() => {});
      } else if (dnr.updateDynamicRules) {
        await dnr.updateDynamicRules({ removeRuleIds: d.ids, addRules: rules });
      }
    } catch (e) { devLog('error', ['DNR update failed:', site, String(e)]); }
    return blocking;
  }
  async function getBlock(site) {
    try { const r = await api.storage.local.get(blockKey(site)); return !!r[blockKey(site)]; } catch { return false; }
  }
  async function applyBlock(site, on, opts = {}) {
    const d = DNR[site];
    if (!d || !d.ids.length) return false;
    const tabId = opts.tabId;
    const tabOnly = opts.tabOnly && tabId != null && !on;
    let excl = await getExcl(site);
    if (tabOnly) {
      // Unblock ONLY this tab; keep global blocking active for every other tab of this site
      if (!excl.includes(tabId)) excl = await setExcl(site, [...excl, tabId]);
      const globalOn = await getBlock(site);
      await syncRules(site, globalOn, excl);
      return false;
    }
    if (on && tabId != null && excl.includes(tabId)) {
      excl = await setExcl(site, excl.filter(id => id !== tabId));
    }
    const blocking = !!on;
    try { await api.storage.local.set({ [blockKey(site)]: blocking }); } catch {}
    await syncRules(site, blocking, excl);
    return blocking;
  }
  // Clean up closed tabs from excludedTabIds so session rules stay compact
  if (api.tabs && api.tabs.onRemoved) {
    api.tabs.onRemoved.addListener(async closedId => {
      for (const site of Object.keys(DNR)) {
        if (!DNR[site].ids.length) continue;
        const cap = await getCap(site);
        if (cap.includes(closedId)) await setCap(site, cap.filter(id => id !== closedId));
        const excl = await getExcl(site);
        if (!excl.includes(closedId)) { if (cap.includes(closedId)) await syncRules(site, await getBlock(site), excl); continue; }
        const next = await setExcl(site, excl.filter(id => id !== closedId));
        await syncRules(site, await getBlock(site), next);
      }
    });
  }
  // Restore every site's session rules + verified telemetry/ad rules on worker start
  (async () => {
    for (const site of Object.keys(DNR)) {
      if (DNR[site].ids.length) await syncRules(site, await getBlock(site), await getExcl(site));
    }
    try {
      const dnr = api.declarativeNetRequest;
      if (dnr.updateSessionRules) await dnr.updateSessionRules({ removeRuleIds: NOISE_IDS, addRules: NOISE_RULES });
      else if (dnr.updateDynamicRules) await dnr.updateDynamicRules({ removeRuleIds: NOISE_IDS, addRules: NOISE_RULES });
    } catch (e) { devLog('error', ['DNR noise rules failed:', String(e)]); }
  })();

  // ---- open a site's settings: new tab, then ask its content script once it has loaded ----
  async function openSiteSettings(site) {
    const url = homeOf(site);
    if (!url) return { ok: false };
    const tab = await api.tabs.create({ url });
    await new Promise(done => {
      const to = setTimeout(finish, 20000);
      function finish() { clearTimeout(to); api.tabs.onUpdated.removeListener(on); done(); }
      function on(id, info) { if (id === tab.id && info.status === 'complete') finish(); }
      api.tabs.onUpdated.addListener(on);
    });
    for (let i = 0; i < 10; i++) {
      try { const r = await api.tabs.sendMessage(tab.id, { type: 'bb-open-settings' }); if (r && r.ok) return { ok: true }; } catch {}
      await new Promise(r => setTimeout(r, 400));
    }
    return { ok: false };
  }

  // ---- upload a post to the user's embed fixer (X:\Dev\embed-fixer\API.md): POST https://fix.kyuubi.dev/_push ----
  // The content script builds the body from what the page shows; here: the key, a sanity check, no cookies.
  const PUSH_KEY = 'bb:pushKey', PUSH_URL = 'https://fix.kyuubi.dev/_push';
  const POST_RE = /^https:\/\/(?:(?:www\.|old\.|new\.)?reddit\.com|(?:www\.)?(?:x|twitter)\.com|(?:www\.)?instagram\.com|fix\.kyuubi\.dev)\//i;
  async function pushKey() {
    try { const r = await api.storage.local.get(PUSH_KEY); return typeof r[PUSH_KEY] === 'string' ? r[PUSH_KEY] : ''; } catch { return ''; }
  }
  async function pushPost(body) {
    const key = await pushKey();
    if (!key) return { ok: false, skip: true, error: 'no upload key' };
    if (!body || typeof body !== 'object' || !POST_RE.test(String(body.url || ''))) return { ok: false, error: 'not a post link' };
    const media = (Array.isArray(body.media) ? body.media : []).filter(m => m && /^https:\/\//i.test(String(m.url || ''))).slice(0, 20)
      .map(m => { const o = { kind: m.kind, url: m.url }; if (m.audio && /^https:\/\//i.test(m.audio)) o.audio = m.audio; if (m.alt) o.alt = String(m.alt).slice(0, 1000); return o; });
    const out = Object.assign({}, body, { media });
    if (!media.length) delete out.media;
    if (!out.media && !out.text && !out.title) return { ok: false, error: 'nothing to upload' };
    const json = JSON.stringify(out);
    if (json.length > 250000) return { ok: false, error: 'post too large' };
    const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 240000);
    try {
      const r = await fetch(PUSH_URL, { method: 'POST', credentials: 'omit', cache: 'no-store', signal: ctl.signal,
        headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, body: json });
      let j = null;
      try { j = await r.json(); } catch {}
      if (r.ok && j && j.ok) return { ok: true, link: String(j.link || ''), media: Number(j.media) || 0 };
      return { ok: false, status: r.status, error: (j && j.error) || ('HTTP ' + r.status) };
    } catch (e) {
      return { ok: false, error: ctl.signal.aborted ? 'timed out' : String(e && e.message || e) };
    } finally { clearTimeout(to); }
  }

  // ---- visited links: purple is the browser's history, so "forgetting" a link deletes it from there ----
  // `history` is optional: asked on the first use, from a click the browser counts (a menu item, history.html).
  const MENU_ID = 'bb-forget';
  // "Clear visited links for this site" (settings panel). The job lives here, so it goes on with the panel or the
  // tab closed; every history call keeps the worker awake.
  const HISTORY_HOSTS = { reddit: ['reddit.com', 'redd.it'], instagram: ['instagram.com'], x: ['x.com', 'twitter.com'], pinterest: ['pinterest.com'] };
  const jobs = {};
  async function siteUrls(site) {
    const hosts = HISTORY_HOSTS[site], urls = new Set();
    const ours = url => { try { const h = new URL(url).hostname; return hosts.some(d => h === d || h.endsWith('.' + d)); } catch { return false; } };
    for (const text of hosts) {
      for (const e of await api.history.search({ text, startTime: 0, maxResults: 1000000 })) if (ours(e.url)) urls.add(e.url);
    }
    return [...urls];
  }
  async function clearSite(job, urls) {
    try {
      for (let i = 0; i < urls.length; i += 50) {
        await Promise.all(urls.slice(i, i + 50).map(url => api.history.deleteUrl({ url })));
        job.done = Math.min(i + 50, urls.length);
      }
    } catch (e) { job.error = String(e && e.message || e); }
    job.over = true;
  }
  // op: check (what there is to delete, or the running job), grant (open the page that asks), clear, status
  async function historyOp(op, site, tab) {
    if (!HISTORY_HOSTS[site]) return { ok: false, error: 'unknown site' };
    if (op === 'grant') {
      await api.tabs.create({ url: api.runtime.getURL('popup/history.html'), ...(tab ? { index: tab.index + 1, windowId: tab.windowId, openerTabId: tab.id } : {}) });
      return { ok: true };
    }
    if (!(await api.permissions.contains({ permissions: ['history'] }))) return { ok: true, need: true };
    const job = jobs[site];
    if (op === 'status' || (job && !job.over)) return { ok: true, job: job || null };
    const urls = await siteUrls(site);
    if (op !== 'clear') return { ok: true, total: urls.length };
    const next = jobs[site] = { done: 0, total: urls.length, over: false };
    clearSite(next, urls);
    return { ok: true, job: next };
  }
  // an X hashtag has two addresses (/hashtag/tag, /search?q=%23tag&src=...); forgetting one forgets every form
  const tagOf = url => {
    try {
      const u = new URL(url);
      if (!/^(x|twitter)\.com$/.test(u.hostname.replace(/^(www|mobile)\./, ''))) return '';
      const h = /^\/hashtag\/([^/?#]+)\/?$/.exec(u.pathname);
      if (h) return decodeURIComponent(h[1]).toLowerCase();
      const q = u.pathname === '/search' ? (u.searchParams.get('q') || '').trim().toLowerCase() : '';
      return /^#[^\s#]+$/.test(q) ? q.slice(1) : '';
    } catch { return ''; }
  };
  async function forgetLink(url) {
    await api.history.deleteUrl({ url });
    const tag = tagOf(url);
    if (!tag) return;
    for (const e of await api.history.search({ text: tag, startTime: 0, maxResults: 100000 })) {
      if (tagOf(e.url) === tag) await api.history.deleteUrl({ url: e.url });
    }
  }
  if (api.contextMenus) {
    api.contextMenus.onClicked.addListener(info => {
      if (info.menuItemId !== MENU_ID || !info.linkUrl) return;
      // no await before request(): it would lose the click
      api.permissions.request({ permissions: ['history'] })
        .then(ok => ok && forgetLink(info.linkUrl))
        .catch(e => devLog('error', ['forget link failed:', String(e)]));
    });
    Promise.resolve(api.contextMenus.removeAll()).then(() => api.contextMenus.create({
      id: MENU_ID, title: 'Forget this visit', contexts: ['link'], documentUrlPatterns: SITES.flatMap(s => s.patterns)
    })).catch(e => devLog('error', ['context menu failed:', String(e)]));
  }

  api.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return;
    const tab = sender && sender.tab, tabId = tab && tab.id;
    const site = msg.site || siteOf(tab && tab.url) || (/^xbb-/.test(msg.type) ? 'x' : /^pin-/.test(msg.type) ? 'pinterest' : '');
    switch (msg.type) {
      case 'bb-ext-get':
      case 'xbb-ext-get':
      case 'pin-ext-get':
        Promise.all([getBlock(site), getExcl(site)]).then(([b, excl]) => {
          const excluded = tabId != null && excl.includes(tabId);
          sendResponse({ ok: true, blocking: b && !excluded, globalBlocking: b, dev: DEV, buildId: BUILD_ID });
        });
        return true;
      case 'bb-ext-set':
      case 'xbb-ext-set':
      case 'pin-ext-set':
        (async () => {
          // Tab-scoped unblock when escaping to Native in one tab; global when enabling or explicitly global
          const tabOnly = !msg.block && msg.scope !== 'global' && tabId != null && msg.reason !== 'need-learn';
          const next = await applyBlock(site, !!msg.block, { tabId, tabOnly });
          devLog('info', ['[' + site + ']', 'DNR block ->', next, tabOnly ? '(tab-only)' : '(global)', msg.reason || ''], { site, tab: tabId });
          sendResponse({ ok: true, blocking: next, globalBlocking: await getBlock(site) });
          if (msg.reload && tabId != null) {
            try { if (msg.url) await api.tabs.update(tabId, { url: msg.url }); else await api.tabs.reload(tabId); } catch {}
          }
        })();
        return true;
      case 'bb-download':
        (async () => {
          try {
            const u = new URL(String(msg.url || ''));
            if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('bad protocol');
            if (!api.downloads || !api.downloads.download) throw new Error('downloads API unavailable');
            const id = await api.downloads.download({ url: u.href, filename: String(msg.filename || 'download').replace(/^[\\/]+/, ''), saveAs: false });
            sendResponse({ ok: true, id });
          } catch (e) {
            sendResponse({ ok: false, error: String(e) });
          }
        })();
        return true;
      // Upload key for fix.kyuubi.dev: only here (storage.local), never handed back to a page. { set } when given one.
      case 'bb-push-key':
        (async () => {
          if (typeof msg.set === 'string') {
            const k = msg.set.trim();
            try { if (k) await api.storage.local.set({ [PUSH_KEY]: k }); else await api.storage.local.remove(PUSH_KEY); } catch {}
          }
          const key = await pushKey();
          // a new key is checked at once: an empty body answers 400 with a good key, 401 with a wrong one (nothing uploaded)
          let valid = null;
          if (key && typeof msg.set === 'string') {
            try {
              const r = await fetch(PUSH_URL, { method: 'POST', credentials: 'omit', cache: 'no-store', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, body: '{}' });
              valid = r.status !== 401 && r.status !== 403;
            } catch {}
          }
          sendResponse({ ok: true, set: !!key, valid });
        })();
        return true;
      case 'bb-push':
        pushPost(msg.body).then(sendResponse, e => sendResponse({ ok: false, error: String(e && e.message || e) }));
        return true;
      case 'bb-history':
        historyOp(msg.op, site, tab).then(sendResponse, e => sendResponse({ ok: false, error: String(e && e.message || e) }));
        return true;
      case 'bb-load-hls':
        if (tabId == null) { sendResponse({ ok: false, error: 'no tab' }); return; }
        api.scripting.executeScript({ target: { tabId, frameIds: [sender.frameId || 0] }, files: ['reddit/hls.js'], world: 'ISOLATED' })
          .then(() => sendResponse({ ok: true }), e => { devLog('error', ['[reddit]', 'hls inject failed', String(e)]); sendResponse({ ok: false, error: String(e) }); });
        return true;
      case 'bb-tag-tab':
        // an X hashtag: switch to a tab already showing its search (/search?q=#tag, any src/f, or /hashtag/tag);
        // with none, open one next to the sender when it asked for a new tab
        (async () => {
          const want = String(msg.tag || '').replace(/^#/, '').toLowerCase();
          if (!want || !api.tabs) { sendResponse({ ok: false }); return; }
          const isTag = url => {
            try {
              const u = new URL(url);
              if (!/^(x|twitter)\.com$/.test(u.hostname.replace(/^(www|mobile)\./, ''))) return false;
              const h = /^\/hashtag\/([^/?#]+)\/?$/.exec(u.pathname);
              if (h) return decodeURIComponent(h[1]).toLowerCase() === want;
              return u.pathname === '/search' && (u.searchParams.get('q') || '').trim().toLowerCase() === '#' + want;
            } catch { return false; }
          };
          try {
            const tabs = await api.tabs.query({ url: ['https://x.com/*', 'https://twitter.com/*', 'https://mobile.x.com/*'] });
            const hit = tabs.filter(t => t.id !== tabId && isTag(t.url || '')).sort((a, b) => (b.windowId === (tab && tab.windowId)) - (a.windowId === (tab && tab.windowId)))[0];
            if (hit) {
              await api.tabs.update(hit.id, { active: true });
              if (api.windows && hit.windowId !== (tab && tab.windowId)) await Promise.resolve(api.windows.update(hit.windowId, { focused: true })).catch(() => {});
              sendResponse({ ok: true, focused: true }); return;
            }
            if (msg.open && /^https:\/\/(x|twitter)\.com\//.test(String(msg.url || ''))) {
              await api.tabs.create({ url: msg.url, active: !!msg.active, ...(tab ? { index: tab.index + 1, openerTabId: tab.id, windowId: tab.windowId } : {}) });
              sendResponse({ ok: true, opened: true }); return;
            }
            sendResponse({ ok: true });
          } catch (e) { sendResponse({ ok: false, error: String(e && e.message || e) }); }
        })();
        return true;
      case 'bb-open-site-settings':
        openSiteSettings(msg.site).then(sendResponse, () => sendResponse({ ok: false }));
        return true;
      case 'bb-allow-captcha':
        (async () => {
          if (site !== 'reddit' || tabId == null) { sendResponse({ ok: false }); return; }
          const cap = await getCap('reddit');
          if (!cap.includes(tabId)) {
            await setCap('reddit', [...cap, tabId]);
            await syncRules('reddit', await getBlock('reddit'), await getExcl('reddit'));
            devLog('info', ['[reddit]', 'reCAPTCHA allowed for a comment in this tab'], { site, tab: tabId });
          }
          sendResponse({ ok: true });
        })();
        return true;
      case 'bb-pause-frames':
        if (tabId != null && api.tabs && api.tabs.sendMessage) {
          try { Promise.resolve(api.tabs.sendMessage(tabId, { type: 'bb-rg-pause' })).catch(() => {}); } catch {}
        }
        sendResponse({ ok: true });
        return;
      case 'bb-translate-tags':
        (async () => {
          try {
            const raw = Array.isArray(msg.tags) ? msg.tags : [];
            const seen = new Set(), items = [];
            for (const x of raw) {
              const orig = String(x || '').replace(/^#+/, '').trim();
              const k = orig.toLowerCase();
              if (!orig || seen.has(k)) continue;
              seen.add(k);
              const q = orig.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
              if (q) items.push({ k, q });
              if (items.length >= 30) break;
            }
            if (!items.length) { sendResponse({ ok: true, map: {} }); return; }
            const sl = /^[a-z]{2,3}(?:-[a-zA-Z]{2,4})?$/.test(String(msg.sl || '')) ? String(msg.sl) : 'auto';
            const tl = /^[a-z]{2,3}(?:-[a-zA-Z]{2,4})?$/.test(String(msg.tl || '')) ? String(msg.tl) : 'en';
            const gtx = async q => {
              const u = 'https://translate.googleapis.com/translate_a/single?client=gtx&dt=t&sl=' +
                encodeURIComponent(sl) + '&tl=' + encodeURIComponent(tl) + '&q=' + encodeURIComponent(q);
              const r = await fetch(u);
              if (!r.ok) throw new Error('HTTP ' + r.status);
              const j = await r.json();
              return Array.isArray(j && j[0]) ? j[0].map(s => (Array.isArray(s) && typeof s[0] === 'string' ? s[0] : '')).join('') : '';
            };
            const map = {};
            if (items.length === 1) {
              map[items[0].k] = (await gtx(items[0].q)).trim();
            } else {
              const joined = await gtx(items.map(i => i.q).join('\n'));
              const lines = joined.split(/\r?\n/).map(s => s.trim()).filter((_, idx, arr) => idx < arr.length - 1 || _ !== '');
              if (lines.length === items.length) {
                items.forEach((it, idx) => { map[it.k] = lines[idx]; });
              } else {
                await Promise.all(items.slice(0, 12).map(async it => {
                  try { map[it.k] = (await gtx(it.q)).trim(); } catch {}
                }));
              }
            }
            sendResponse({ ok: true, map });
          } catch (e) {
            sendResponse({ ok: false, error: String(e) });
          }
        })();
        return true;
      case 'bb-dev-log':
      case 'xbb-dev-log':
        devLog(msg.level, msg.args, { site, url: tab && tab.url });
        sendResponse({ ok: true });
        return;
    }
  });

  // ---- host permission badge (Firefox MV3 leaves new host_permissions opt-in on install/update) ----
  async function syncPermBadge() {
    if (!api.permissions || !api.permissions.contains || !api.action || !api.action.setBadgeText) return;
    const origins = (api.runtime.getManifest().host_permissions || []).filter(o => !o.startsWith('http://127.0.0.1'));
    if (!origins.length) return;
    let ok = true;
    try { ok = await api.permissions.contains({ origins }); } catch { ok = true; }
    try {
      await api.action.setBadgeText({ text: ok ? '' : '!' });
      if (!ok && api.action.setBadgeBackgroundColor) await api.action.setBadgeBackgroundColor({ color: '#f0b429' });
      if (api.action.setTitle) await api.action.setTitle({ title: ok ? 'Better Browsing' : 'Better Browsing — click to grant new site permissions' });
    } catch {}
  }
  if (api.runtime && api.runtime.onInstalled) api.runtime.onInstalled.addListener(() => syncPermBadge());
  if (api.permissions && api.permissions.onAdded) api.permissions.onAdded.addListener(() => syncPermBadge());
  if (api.permissions && api.permissions.onRemoved) api.permissions.onRemoved.addListener(() => syncPermBadge());
  syncPermBadge();

  // ---- unpacked Chrome auto-reload: if build.json on disk has a newer build id, reload automatically ----
  if (!DEV) {
    api.storage.local.get('bb:autoReloadTab').then(async r => {
      const tid = r && r['bb:autoReloadTab'];
      if (tid == null) return;
      await api.storage.local.remove('bb:autoReloadTab');
      try { await api.tabs.reload(tid); } catch {}
    }).catch(() => {});
    let lastDiskCheck = 0, diskReloading = false;
    const loadedVer = api.runtime.getManifest().version;
    const checkDiskBuild = async reloadTabId => {
      const now = Date.now();
      if (diskReloading || now - lastDiskCheck < 1500) return;
      lastDiskCheck = now;
      try {
        let changed = false;
        const r = await fetch(api.runtime.getURL('build.json'), { cache: 'no-store' });
        if (r.ok) {
          const j = await r.json();
          if (j && j.id && String(j.id) !== String(BUILD_ID)) changed = true;
        } else {
          const m = await fetch(api.runtime.getURL('manifest.json'), { cache: 'no-store' });
          if (m.ok) {
            const j = await m.json();
            if (j && j.version && j.version !== loadedVer) changed = true;
          }
        }
        if (changed) {
          diskReloading = true;
          if (reloadTabId != null) { try { await api.storage.local.set({ 'bb:autoReloadTab': reloadTabId }); } catch {} }
          api.runtime.reload();
        }
      } catch {}
    };
    if (api.tabs && api.tabs.onActivated) api.tabs.onActivated.addListener(() => checkDiskBuild(null));
    if (api.tabs && api.tabs.onUpdated) api.tabs.onUpdated.addListener((tabId, info, tab) => {
      if (info.status === 'loading') checkDiskBuild(tab && siteOf(tab.url) ? tabId : null);
    });
  }

  // ---- dev: hot reload + live log ----
  if (DEV) {
    let reloading = false;
    const patterns = SITES.flatMap(s => s.patterns);
    // If the previous worker triggered a hot reload, refresh active covered tabs now that the NEW build is live
    api.storage.local.get('bb:devReloadTabs').then(async r => {
      if (!r || !r['bb:devReloadTabs']) return;
      await api.storage.local.remove('bb:devReloadTabs');
      try {
        for (const t of await api.tabs.query({ active: true, url: patterns })) if (t.id != null) api.tabs.reload(t.id).catch(() => {});
      } catch {}
    }).catch(() => {});
    const checkReload = async () => {
      if (reloading) return;
      try {
        const r = await fetch(DEV_URL + '/version', { cache: 'no-store' });
        if (!r.ok) return;
        const j = await r.json();
        if (j && j.id && String(j.id) !== String(BUILD_ID)) {
          reloading = true;
          devLog('info', ['Hot reload triggered:', BUILD_ID, '->', j.id]);
          try { await api.storage.local.set({ 'bb:devReloadTabs': 1 }); } catch {}
          try { api.runtime.reload(); } catch {}
        }
      } catch {}
    };
    setInterval(checkReload, 1200);
    if (api.alarms) {
      try {
        api.alarms.create('bb-dev-poll', { periodInMinutes: 0.5 });
        api.alarms.onAlarm.addListener(a => { if (a && a.name === 'bb-dev-poll') checkReload(); });
      } catch {}
    }
    devLog('info', ['Extension worker ready', { buildId: BUILD_ID }]);
  }
})();

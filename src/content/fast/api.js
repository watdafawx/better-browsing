/* Reddit Fast UI: where feed pages come from. The rule (FAST-UI-PLAN.md): only requests Reddit's own page sends —
   the route's HTML document and the `load-after` / `reload-url` fragments Reddit wrote into it. Never a JSON listing,
   never a /svc/shreddit/ URL we built ourselves.
     RBE.fast.api.landed(opts)          the landed document's feed: 0 requests (also learns its reload-url)
     RBE.fast.api.first(routeUrl, opts) first page of a route after an in-app navigation: the landed document when it is
                                        that route, else its learned reload-url, else the route's own document (1 request)
     RBE.fast.api.page(url, opts)       one page: fetch (same-origin route document or /svc/shreddit/ only) + parse
       every call resolves { ok, kind, status, posts, next, reload, sub, counts, why } and never throws.
       kind: ok | end | auth (401) | rate (429, paused) | drift (400/403/404, schema guard) | http | net | timeout
             | refused (URL not allowed) | open (breaker open) | paused
       opts.seen: Set of listed ids (dupes dropped); opts.source: breaker key (default 'feed'); opts.signal
     RBE.fast.api.breaker               per source: isOpen(src), open(src, why), reset(src), state()
     RBE.fast.api.getDrift()            what tripped each breaker, newest last
     RBE.fast.api.pausedFor()           ms left of a 429 pause
     RBE.fast.api.learned()             localStorage['rbe-ops-v1']: { v, reload: { '<route key>': url } }
     RBE.fast.api.writes()              localStorage['rbe-writes-v1']: request shapes main-world-api.js learned
     RBE.fast.api.communities(opts)     the joined communities for the rail: Reddit's own left-nav partial (its signed URL
                                        from the landed page, a request Reddit's page sends on every load), at most once
                                        per 15 min, cached in localStorage['rbe-fast-communities']; resolves the list or null
     RBE.fast.api.setJoined(sub, on)    keep that cache right after a join / leave of ours
   One request in flight per source; a 429 pauses every call until Retry-After (else 30 s) and never trips a breaker. */
(() => {
  const RBE = globalThis.RBE;
  const fast = RBE.fast || (RBE.fast = {});
  const P = () => fast.parse;

  const OPS_KEY = 'rbe-ops-v1';
  const WRITES_KEY = 'rbe-writes-v1';
  const ORIGIN = 'https://www.reddit.com';
  const TRANSIENT_MAX = 5;
  const pageFetch = (typeof content !== 'undefined' && content && content.fetch) ? content.fetch.bind(content) : fetch.bind(globalThis);

  // ---------- which URLs we may ask for ----------
  // subreddit names are [A-Za-z0-9_] (multis join them with +), user names [A-Za-z0-9_-]: no dots, so `/r/x.json` never passes
  const ROUTE_DOC = /^\/(?:$|\?|r\/[A-Za-z0-9_+]{2,200}\/?(?:(?:hot|new|top|rising|controversial|best)\/?)?(?:\?|$)|(?:user|u)\/[A-Za-z0-9_-]{2,40}\/?(?:(?:submitted|comments)\/?)?(?:\?|$)|(?:r\/[A-Za-z0-9_]{2,200}\/)?search\/?(?:\?|$))/i;
  function allowed(url) {
    try {
      const u = new URL(String(url || ''), ORIGIN);
      if (u.origin !== ORIGIN && u.origin !== location.origin) return '';
      if (!/^https:$/.test(u.protocol)) return '';
      if (u.pathname.startsWith('/svc/shreddit/')) return u.href;
      return ROUTE_DOC.test(u.pathname + u.search) ? u.href : '';
    } catch { return ''; }
  }

  // Route key for learned reload-urls: path without trailing slash, lowercased ('/' for Home)
  function routeKey(url) {
    try { const u = new URL(String(url || '/'), ORIGIN); return (u.pathname.replace(/\/+$/, '') || '/').toLowerCase(); } catch { return ''; }
  }

  // ---------- storage (same-origin localStorage; every access may throw in private modes) ----------
  function readJson(key) { try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v && typeof v === 'object' ? v : null; } catch { return null; } }
  function learned() { const v = readJson(OPS_KEY); return v && v.v === 1 && v.reload && typeof v.reload === 'object' ? v : { v: 1, reload: {} }; }
  function learnReload(route, url) {
    const key = routeKey(route);
    if (!key || !url || !allowed(url) || !new URL(url, ORIGIN).pathname.startsWith('/svc/shreddit/')) return;
    const ops = learned();
    if (ops.reload[key] === url) return;
    ops.reload[key] = url;
    const keys = Object.keys(ops.reload);
    if (keys.length > 200) delete ops.reload[keys[0]];
    try { localStorage.setItem(OPS_KEY, JSON.stringify(ops)); } catch {}
  }
  function forget(key) {
    const ops = learned();
    if (!(key in ops.reload)) return;
    delete ops.reload[key];
    try { localStorage.setItem(OPS_KEY, JSON.stringify(ops)); } catch {}
  }
  const writes = () => readJson(WRITES_KEY) || {};

  // ---------- breaker ----------
  const br = new Map();     // source -> { open, why, at, transient }
  const drift = [];
  const B = src => { if (!br.has(src)) br.set(src, { open: false, why: '', at: 0, transient: 0 }); return br.get(src); };
  const breaker = {
    isOpen: src => B(src).open,
    open(src, why) { const b = B(src); b.open = true; b.why = why; b.at = Date.now(); drift.push({ src, why, at: b.at }); if (drift.length > 20) drift.shift(); },
    reset(src) { const b = B(src); b.open = false; b.why = ''; b.transient = 0; },
    state: () => Object.fromEntries([...br].map(([k, v]) => [k, { ...v }]))
  };

  // ---------- 429 pause + one in flight per source ----------
  let pausedUntil = 0;
  const pausedFor = () => Math.max(0, pausedUntil - Date.now());
  const chains = new Map();
  function serial(src, fn) {
    const prev = chains.get(src) || Promise.resolve();
    const run = prev.then(fn, fn);
    chains.set(src, run.catch(() => {}));
    return run;
  }

  const result = (kind, extra) => Object.assign({ ok: kind === 'ok' || kind === 'end', kind, status: 0, posts: [], next: '', reload: '', sub: null, user: null, counts: null, why: '', moved: '' }, extra);

  async function fetchHtml(url, { signal, timeoutMs = 15000 } = {}) {
    const ctl = new AbortController();
    const onAbort = () => ctl.abort();
    if (signal) { if (signal.aborted) ctl.abort(); else signal.addEventListener('abort', onAbort, { once: true }); }
    const timer = setTimeout(() => ctl.abort('timeout'), timeoutMs);
    try {
      // no-store: a restored Firefox tab answered the fixed reload-url from its cache (max-age=1 or not): yesterday's feed
      const r = await pageFetch(url, { credentials: 'include', cache: 'no-store', headers: { Accept: 'text/html' }, signal: ctl.signal });
      const text = r.ok ? await r.text() : '';
      return { status: r.status, text, url: r.redirected ? r.url : '', retryAfter: Number(r.headers.get('retry-after')) || 0 };
    } catch (e) {
      return { status: 0, text: '', error: ctl.signal.aborted && !(signal && signal.aborted) ? 'timeout' : (signal && signal.aborted ? 'aborted' : 'net') };
    } finally { clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); }
  }

  // Schema guard: what a parsed page must look like for us to trust it
  function guard(parsed, isDoc) {
    if (parsed.counts.seen === 0) {
      if (isDoc && !parsed.hasFeed) return 'no feed in the document';
      return '';                                        // an empty page / the end of the feed
    }
    if (!parsed.posts.length && parsed.counts.bad > 0) return parsed.counts.bad + ' posts without id/permalink';
    if (parsed.counts.bad > parsed.posts.length) return 'most posts unreadable (' + parsed.counts.bad + ' bad)';
    return '';
  }

  function page(url, opts = {}) {
    const src = opts.source || 'feed';
    const abs = allowed(url);
    if (!abs) return Promise.resolve(result('refused', { why: 'not a Reddit route document or /svc/shreddit/ URL' }));
    return serial(src, async () => {
      if (B(src).open) return result('open', { why: B(src).why });
      if (pausedFor()) return result('paused', { why: 'rate limited for ' + Math.ceil(pausedFor() / 1000) + ' s' });
      const r = await fetchHtml(abs, opts);
      const b = B(src);
      if (r.error === 'aborted') return result('net', { why: 'aborted' });
      if (r.status === 429) { pausedUntil = Date.now() + Math.min(Math.max(r.retryAfter || 30, 1), 300) * 1000; return result('rate', { status: 429, why: 'HTTP 429' }); }
      if (r.status === 401) return result('auth', { status: 401, why: 'signed out' });
      if (r.status === 400 || r.status === 403 || r.status === 404) { breaker.open(src, 'HTTP ' + r.status + ' ' + new URL(abs).pathname); return result('drift', { status: r.status, why: 'HTTP ' + r.status }); }
      if (r.status < 200 || r.status >= 300) {
        if (++b.transient >= TRANSIENT_MAX) breaker.open(src, TRANSIENT_MAX + ' transient failures in a row');
        return result(r.error === 'timeout' ? 'timeout' : r.status ? 'http' : 'net', { status: r.status, why: r.error || 'HTTP ' + r.status });
      }
      b.transient = 0;
      const isDoc = !new URL(abs).pathname.startsWith('/svc/shreddit/');
      let parsed;
      try { parsed = P().html(r.text, { seen: opts.seen }); } catch (e) { parsed = null; }
      const bad = parsed ? guard(parsed, isDoc) : 'parse error';
      if (bad) { breaker.open(src, bad); return result('drift', { status: r.status, why: bad }); }
      // a route Reddit redirects (/r/all/ → /): the posts are the new route's, and the caller retargets its view
      let moved = '';
      if (isDoc && r.url) { const a = new URL(abs), b = new URL(r.url); if (b.origin === a.origin && routeKey(b.href) !== routeKey(a.href)) moved = b.pathname + b.search; }
      if (isDoc && parsed.reload) learnReload(moved || abs, parsed.reload);
      return result(parsed.posts.length || parsed.next ? 'ok' : 'end', { status: r.status, posts: parsed.posts, next: parsed.next, reload: parsed.reload, sub: parsed.sub, user: parsed.user, counts: parsed.counts, moved });
    });
  }

  function landed(opts = {}) {
    try {
      const parsed = P().root(P().landedNode(document), { seen: opts.seen });
      const bad = guard(parsed, true);
      if (bad) { breaker.open(opts.source || 'feed', 'landed page: ' + bad); return result('drift', { why: bad }); }
      if (parsed.reload) learnReload(location.href, parsed.reload);
      return result(parsed.posts.length || parsed.next ? 'ok' : 'end', { posts: parsed.posts, next: parsed.next, reload: parsed.reload, sub: parsed.sub, user: parsed.user, counts: parsed.counts });
    } catch (e) { return result('drift', { why: 'landed parse error' }); }
  }

  function first(routeUrl, opts = {}) {
    const key = routeKey(routeUrl);
    if (opts.allowLanded !== false && key && key === routeKey(location.href) && P().isFeedPage(P().landedNode(document))) return Promise.resolve(landed(opts));
    const re = learned().reload[key];
    if (re && allowed(re)) {
      // A stale learned URL must not trip the route's breaker: it gets its own, and the document is the fallback.
      const src = (opts.source || 'feed') + ':reload';
      return page(re, Object.assign({}, opts, { source: src })).then(r => {
        if ((r.ok && r.posts.length) || r.kind === 'rate' || r.kind === 'paused') return r;
        if (r.kind === 'drift') forget(key);
        breaker.reset(src);
        return page(routeUrl, opts);
      });
    }
    return page(routeUrl, opts);
  }

  // ---------- joined communities (rail) ----------
  const COMM_KEY = 'rbe-fast-communities';
  const COMM_TTL = 15 * 60 * 1000;
  const commCache = () => { const v = readJson(COMM_KEY); return v && v.v === 1 && Array.isArray(v.list) ? v : null; };
  const commSave = list => { try { localStorage.setItem(COMM_KEY, JSON.stringify({ v: 1, at: Date.now(), list })); } catch {} };
  let commRun = null;
  function communities(opts = {}) {
    const c = commCache();
    if (c && !opts.force && Date.now() - c.at < COMM_TTL) return Promise.resolve(c.list);
    const el = document.querySelector('faceplate-partial[src*="/common-left-nav"]');
    const abs = el && allowed(el.getAttribute('src'));
    if (!abs || pausedFor()) return Promise.resolve(c ? c.list : null);
    return commRun || (commRun = serial('nav', async () => {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 15000);
      try {
        // Reddit's faceplate-partial asks for its partial type; a plain text/html answer leaves the sections out
        const r = await pageFetch(abs, { credentials: 'include', headers: { Accept: 'text/vnd.reddit.partial+html, text/html;q=0.9' }, signal: ctl.signal });
        if (r.status === 429) { pausedUntil = Date.now() + Math.min(Math.max(Number(r.headers.get('retry-after')) || 30, 1), 300) * 1000; return c ? c.list : null; }
        const list = r.ok ? P().communities(await r.text()) : null;
        if (!list) return c ? c.list : null;
        commSave(list);
        return list;
      } catch { return c ? c.list : null; } finally { clearTimeout(timer); commRun = null; }
    }));
  }
  function setJoined(sub, on) {
    const c = commCache();
    if (!c || !sub || !sub.name) return;
    const k = sub.name.toLowerCase();
    const list = c.list.filter(x => x.n.toLowerCase() !== k);
    if (on) list.push({ n: sub.name, id: sub.id || '', fav: false, i: sub.icon || '' });
    try { localStorage.setItem(COMM_KEY, JSON.stringify({ v: 1, at: c.at, list })); } catch {}
  }

  fast.api = { page, first, landed, allowed, routeKey, breaker, getDrift: () => drift.slice(), pausedFor, learned, writes, communities, setJoined, _fetchHtml: fetchHtml };
})();

// main-world-api.js announces each write request shape it learns once (the user voted/saved/joined by hand)
document.addEventListener('rbe-api-learn', e => {
  try { const d = JSON.parse(typeof e.detail === 'string' ? e.detail : 'null'); if (d && d.key) console.info('[RBE] Fast UI learned a write request:', d.key, d.status); } catch {}
});

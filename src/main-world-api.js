/* Reddit Fast UI: learns the shape of the write requests Reddit's own page sends (vote, save, hide, join), so Fast UI
   can later send the same request instead of guessing one (FAST-UI-PLAN.md §3.4). Runs in the PAGE's JS world, after
   main-world.js. Passive and local: it wraps fetch and XMLHttpRequest once, looks only at POSTs to
   /svc/shreddit/graphql and the classic /api/<write> paths, and after Reddit's response records
     localStorage['rbe-writes-v1'] = { '<gql:Operation | /api/path>': { path, method, type, headers: [names], body, status, at } }
   `body` is a shape, never the real values: thing ids → '{id}', any key that looks like a token/csrf/captcha → '{token}',
   short ALL_CAPS enums (UP, DOWN, NONE) and the GraphQL operation name kept, every other string → '{str}'. Header
   values are never stored. Reddit's own promise / XHR is returned untouched; everything here is in try/catch.
   Each newly learned key is announced as CustomEvent('rbe-api-learn', { detail: JSON string }) on document. */
(() => {
  if (window.__rbeMainApi) return;
  window.__rbeMainApi = true;

  const KEY = 'rbe-writes-v1';
  const MAX = 40;
  const WRITE_API = /^\/api\/(vote|save|unsave|hide|unhide|subscribe|del|report|marknsfw|unmarknsfw|spoiler|unspoiler)\/?$/;
  const SECRET = /csrf|token|captcha|modhash|^uh$|auth|session|password|secret/i;
  const KEEP = /^(operation|operationName|id_kind|kind|dir|action|state|voteState|isSaved|isHidden|isSubscribed)$/;

  const rawFetch = window.fetch;
  window.__rbeRawFetch = rawFetch;

  function pathOf(url) {
    try {
      const u = new URL(String(url), location.href);
      if (u.origin !== location.origin) return '';
      if (u.pathname === '/svc/shreddit/graphql' || WRITE_API.test(u.pathname)) return u.pathname;
    } catch {}
    return '';
  }

  function shape(v, key, depth) {
    if (depth > 6) return '{deep}';
    if (key && SECRET.test(key)) return '{token}';
    if (Array.isArray(v)) return v.slice(0, 5).map(x => shape(x, '', depth + 1));
    if (v && typeof v === 'object') {
      const o = {};
      Object.keys(v).slice(0, 40).forEach(k => { o[k] = shape(v[k], k, depth + 1); });
      return o;
    }
    if (typeof v === 'string') {
      if (/^t[1-6]_[a-z0-9]{1,16}$/i.test(v)) return '{id}';
      if (key && KEEP.test(key) && v.length <= 64 && /^[\w.-]+$/.test(v)) return v;
      if (v.length <= 24 && /^[A-Z][A-Z_]*$/.test(v)) return v;
      return '{str}';
    }
    return typeof v === 'number' || typeof v === 'boolean' || v === null ? v : '{' + typeof v + '}';
  }

  function bodyShape(body, type) {
    if (body == null) return { kind: 'none', body: null };
    if (typeof body === 'string') {
      if (/json/i.test(type) || /^\s*[{[]/.test(body)) { try { return { kind: 'json', body: shape(JSON.parse(body), '', 0) }; } catch {} }
      try { return { kind: 'form', body: shape(Object.fromEntries(new URLSearchParams(body)), '', 0) }; } catch {}
      return { kind: 'text', body: '{str}' };
    }
    if (body instanceof URLSearchParams) return { kind: 'form', body: shape(Object.fromEntries(body), '', 0) };
    if (typeof FormData !== 'undefined' && body instanceof FormData) {
      const o = {}; for (const [k, v] of body) o[k] = typeof v === 'string' ? v : '{file}';
      return { kind: 'multipart', body: shape(o, '', 0) };
    }
    return { kind: Object.prototype.toString.call(body).slice(8, -1).toLowerCase(), body: null };
  }

  function save(info, status) {
    try {
      const b = bodyShape(info.body, info.type);
      const op = info.path === '/svc/shreddit/graphql' && b.body && typeof b.body === 'object' ? (b.body.operation || b.body.operationName || '') : '';
      const key = op ? 'gql:' + op : info.path;
      let all = {};
      try { all = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch {}
      const isNew = !all[key];
      all[key] = { path: info.path, method: info.method, type: info.type || '', kind: b.kind, headers: info.headers.slice(0, 30), body: b.body, status, at: Date.now() };
      const keys = Object.keys(all).sort((a, z) => (all[z].at || 0) - (all[a].at || 0));
      keys.slice(MAX).forEach(k => delete all[k]);
      localStorage.setItem(KEY, JSON.stringify(all));
      if (isNew) document.dispatchEvent(new CustomEvent('rbe-api-learn', { detail: JSON.stringify({ key, status }) }));
    } catch {}
  }

  const headerNames = h => {
    try {
      if (!h) return [];
      if (typeof Headers !== 'undefined' && h instanceof Headers) return [...h.keys()];
      if (Array.isArray(h)) return h.map(x => String(x[0]).toLowerCase());
      return Object.keys(h).map(k => k.toLowerCase());
    } catch { return []; }
  };
  const headerValue = (h, name) => {
    try {
      if (!h) return '';
      if (typeof Headers !== 'undefined' && h instanceof Headers) return h.get(name) || '';
      if (Array.isArray(h)) { const e = h.find(x => String(x[0]).toLowerCase() === name); return e ? String(e[1]) : ''; }
      const k = Object.keys(h).find(x => x.toLowerCase() === name); return k ? String(h[k]) : '';
    } catch { return ''; }
  };

  // ---------- fetch ----------
  if (typeof rawFetch === 'function') {
    window.fetch = function (input, init) {
      let info = null;
      try {
        const url = typeof input === 'string' ? input : input && input.url;
        const method = String((init && init.method) || (input && typeof input === 'object' && input.method) || 'GET').toUpperCase();
        if (method === 'POST' && url && (url.indexOf('/svc/shreddit/graphql') !== -1 || url.indexOf('/api/') !== -1)) {
          const path = pathOf(url);
          if (path) {
            const h = init && init.headers;
            info = { path, method, headers: headerNames(h), type: headerValue(h, 'content-type'), body: init ? init.body : null };
          }
        }
      } catch { info = null; }
      // Reddit's tracking beacons while Fast UI owns the page: Reddit's hidden app keeps sending them (18 on one load)
      // for a page nobody sees, so answer here like Reddit does (200 "{}") and nothing leaves the page. Never on
      // Reddit's own page (no attribute, or "native"): its comment box and delete wait on the real answer, and a stub
      // or a block left a reply spinning forever (2026-12-10).
      try {
        const u = typeof input === 'string' ? input : input && input.url;
        const own = document.documentElement.getAttribute('data-rbe-fast');
        if (own && own !== 'native' && u && u.indexOf('/svc/shreddit/events') !== -1 && /^(https:\/\/www\.reddit\.com)?\/svc\/shreddit\/events(\?|$)/.test(String(u)))
          return Promise.resolve(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }));
      } catch {}
      const p = rawFetch.apply(this, arguments);
      if (info) { try { p.then(r => save(info, r.status), () => {}); } catch {} }
      return p;
    };
  }

  // ---------- XMLHttpRequest ----------
  try {
    const XP = XMLHttpRequest.prototype;
    const open = XP.open, send = XP.send, setHeader = XP.setRequestHeader;
    const meta = new WeakMap();
    XP.open = function (method, url) {
      try {
        const m = String(method || '').toUpperCase();
        const path = m === 'POST' ? pathOf(url) : '';
        if (path) meta.set(this, { path, method: m, headers: [], type: '' }); else meta.delete(this);
      } catch {}
      return open.apply(this, arguments);
    };
    XP.setRequestHeader = function (name, value) {
      try { const i = meta.get(this); if (i) { const n = String(name).toLowerCase(); i.headers.push(n); if (n === 'content-type') i.type = String(value); } } catch {}
      return setHeader.apply(this, arguments);
    };
    XP.send = function (body) {
      try {
        const i = meta.get(this);
        if (i) { i.body = body; this.addEventListener('loadend', () => save(i, this.status), { once: true }); }
      } catch {}
      return send.apply(this, arguments);
    };
  } catch {}
})();

/* Reddit Fast UI: Reddit's router is a Navigation API `navigate` listener. Fast UI's own history entries
   (pushState, and Back/Forward between them) would make it load each route again in the hidden page: the document,
   graphql, recaptcha and every image, for nothing. While Fast UI owns the page (<html data-rbe-fast> set and not
   "native") this listener, registered at document_start before Reddit's, keeps every navigate event from Reddit's:
   same-document entries then just change the URL (Fast UI's popstate listener renders them), and a real navigation
   (location.assign, a plain link) is the browser's normal page load. In "native" mode Reddit's router works as usual. */
(() => {
  try {
    if (window.__rbeNavGuard || typeof navigation === 'undefined' || !navigation.addEventListener) return;
    window.__rbeNavGuard = true;
    const root = document.documentElement;
    navigation.addEventListener('navigate', e => {
      const a = root.getAttribute('data-rbe-fast');
      if (a && a !== 'native') e.stopImmediatePropagation();
    });
  } catch {}
})();

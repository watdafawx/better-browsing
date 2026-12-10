/* Reddit Fast UI: who owns the page. Runs at document_start, before Reddit paints, from the settings snapshot.
   <html data-rbe-fast="<route>"> while Fast UI owns the route (content.css then hides Reddit's page: it stays loaded,
   unpainted), "native" while the user asked for Reddit's own page, absent otherwise (setting off, a route we do not own,
   or a route whose breaker tripped this session).
     RBE.fast.routeOf(url)    { key: 'home' | 'sub', sub, sort, path, url } or null
     RBE.fast.owns(url)       Fast UI would own that URL now (setting on, route on, not escaped, not broken)
     RBE.fast.apply()         set the attribute for the current URL; returns the route or null
     RBE.fast.escape(on)      the user's escape hatch, kept for this tab (sessionStorage)
     RBE.fast.fail(key, why)  hand a route back to Reddit for the rest of the session
     RBE.fast.palette()       { bg, card, hover, border, text, weak, accent, dark } from the user's theme or Reddit's own */
(() => {
  const RBE = globalThis.RBE;
  const fast = RBE.fast || (RBE.fast = {});
  const root = document.documentElement;
  const ATTR = 'data-rbe-fast';
  const ESC = 'rbe-fast-native', BROKEN = 'rbe-fast-broken';
  const SORTS = ['best', 'hot', 'new', 'top', 'rising', 'controversial'];
  const SUB = /^\/r\/([A-Za-z0-9_+]{2,200})\/?(?:(best|hot|new|top|rising|controversial)\/?)?$/i;

  function routeOf(url) {
    let u;
    try { u = new URL(url || location.href, location.origin); } catch { return null; }
    if (u.origin !== location.origin) return null;
    const p = u.pathname;
    if (p === '/') return { key: 'home', sub: '', sort: '', path: '/', url: '/' + u.search };
    const m = SUB.exec(p);
    if (m) return { key: 'sub', sub: m[1], sort: (m[2] || '').toLowerCase(), path: p, url: p + u.search };
    return null;
  }

  const ss = {
    get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch {} }
  };
  let escaped = ss.get(ESC) === '1';
  try { if (new URLSearchParams(location.search).get('rbe') === 'native') escaped = true; } catch {}
  let broken = {};
  try { broken = JSON.parse(ss.get(BROKEN) || '{}') || {}; } catch { broken = {}; }

  const enabled = () => !!(RBE.settings && RBE.settings.fastUi);
  const routeOn = r => !!r && (RBE.settings.fastUiRoutes || {})[r.key] !== false;
  function owns(url) {
    const r = routeOf(url);
    return enabled() && !escaped && routeOn(r) && !broken[r.key] && Object.keys(broken).length < 2;
  }

  function apply() {
    const r = routeOf();
    const want = owns() ? r.key : enabled() && escaped && routeOn(r) ? 'native' : null;
    if (want) { if (root.getAttribute(ATTR) !== want) root.setAttribute(ATTR, want); }
    else if (root.hasAttribute(ATTR)) root.removeAttribute(ATTR);
    if (want && want !== 'native') root.style.setProperty('--rbe-fast-bg', palette().bg);
    return want && want !== 'native' ? r : null;
  }

  function escape(on) {
    escaped = !!on;
    ss.set(ESC, on ? '1' : null);
    return apply();
  }

  function fail(key, why) {
    if (!key || broken[key]) return;
    broken[key] = String(why || 'failed').slice(0, 200);
    ss.set(BROKEN, JSON.stringify(broken));
    console.warn('[RBE fast] route handed back to Reddit:', key, broken[key]);
    apply();
  }

  // Colours: the user's theme, else Reddit's own light/dark look
  const DARK = { dark: 1, bg: '#0b1416', card: '#0b1416', hover: '#1a282d', border: '#2a3c42', text: '#eef1f3', weak: '#8ba2ad', accent: '#ff4500' };
  const LIGHT = { dark: 0, bg: '#ffffff', card: '#ffffff', hover: '#eaedef', border: '#dbe0e3', text: '#0f1a1c', weak: '#576f76', accent: '#d93a00' };
  function palette() {
    const s = RBE.settings || {};
    let t = (RBE.THEMES || {})[s.theme];
    if (!t) {
      const c = root.classList;
      const dark = c.contains('theme-dark') ? true : c.contains('theme-light') ? false : !!(window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
      t = dark ? DARK : LIGHT;
    }
    return Object.assign({}, t, s.accent ? { accent: s.accent } : null);
  }

  Object.assign(fast, { routeOf, owns, apply, escape, fail, palette, SORTS, isEscaped: () => escaped, broken: () => Object.assign({}, broken) });
  fast.route = apply();
})();

/* Extension build only, Reddit only (right after ext/bridge.js): Zero-JS DNR blocking of Reddit's own app while
   Fast UI owns the page (FAST-UI-PLAN.md §2.3). Adds to `RBE.ext`: blocking(), setBlock(on, opts), nativeLoad(url, why).
   Same shape as ext/bridge-pinterest.js.
     - the worker keeps the real state (`bb:block:reddit`, DNR rules 3010..3013: the app bundles
       www.redditstatic.com/js/concat, Google sign-in, reCAPTCHA); localStorage `rbe-ext-blocking` mirrors the global
       flag and sessionStorage `rbe-ext-tab-off` this tab's exclusion, so the first paint knows before the worker answers
     - without the app the custom elements never upgrade: the SSR markup is inert data Fast UI already parses
     - auto-enable: Fast UI on, owning this (unblocked) load and showing posts -> block from the next load on.
       Writes still need a shape learned on Reddit's own page (Alt+Shift+R unblocks this tab for that)
     - leaving Fast UI (Native, Alt+Shift+R, ?rbe=native, a route handed back, a link to a page Fast UI does not own):
       nativeLoad() unblocks this tab only, waits for the worker's ack, then the worker loads the page
     - safety net: a page loaded with the rules on that Fast UI does not own (decided at document_start, again at
       DOMContentLoaded) gets this tab unblocked and one reload (sessionStorage `rbe-fast-reloaded` stops a loop) */
(() => {
  const { send } = bbExt, log = RBE.ext.log;
  const SNAP = 'rbe-ext-blocking', TAB_OFF = 'rbe-ext-tab-off', RELOADED = 'rbe-fast-reloaded';
  const root = document.documentElement;
  const ss = {
    get(k) { try { return sessionStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch {} }
  };

  let blocking = false;
  try { blocking = localStorage.getItem(SNAP) === '1' && ss.get(TAB_OFF) !== '1'; } catch {}
  if (blocking) root.setAttribute('data-rbe-ext-block', '1');

  // global: the worker's flag for every Reddit tab; tab: this tab's rules (global and not excluded)
  function setLocal(tab, global) {
    blocking = !!tab;
    if (typeof global === 'boolean') { try { localStorage.setItem(SNAP, global ? '1' : '0'); } catch {} ss.set(TAB_OFF, global && !tab ? '1' : null); }
    if (blocking) root.setAttribute('data-rbe-ext-block', '1');
    else root.removeAttribute('data-rbe-ext-block');
  }
  async function setBlock(on, opts = {}) {
    const res = await send({ type: 'bb-ext-set', site: 'reddit', block: !!on, reload: !!opts.reload, url: opts.url || '', scope: opts.scope || '', reason: opts.reason || '' });
    if (res && typeof res.blocking === 'boolean') setLocal(res.blocking, typeof res.globalBlocking === 'boolean' ? res.globalBlocking : undefined);
    else if (!res && opts.reload) { opts.url ? location.assign(opts.url) : location.reload(); }   // no worker: load anyway
    return blocking;
  }
  let leaving = false;
  // Leave Fast UI for Reddit's own page: unblock this tab, then the worker loads `url` (or reloads). false when the
  // rules are off here (the caller loads the page itself)
  function nativeLoad(url, why) {
    if (!blocking) return false;
    if (leaving) return true;
    leaving = true;
    let href = '';
    try { href = url ? new URL(url, location.href).href : ''; } catch {}
    log('info', '[RBE ext] leaving Fast UI: un-blocking this tab', why || '', href || location.href);
    setBlock(false, { reload: true, url: href, reason: why || 'native' });
    return true;
  }
  // A Fast UI comment needs Reddit's reCAPTCHA: the worker lets it through for this tab (the app stays blocked)
  let capOk = null;
  function allowCaptcha() {
    if (!blocking) return Promise.resolve(true);
    if (!capOk) capOk = send({ type: 'bb-allow-captcha', site: 'reddit' }).then(r => { if (!r || !r.ok) capOk = null; return !!(r && r.ok); });
    return capOk;
  }
  RBE.ext = Object.assign(RBE.ext || {}, { blocking: () => blocking, setBlock, nativeLoad, allowCaptcha });

  const fast = () => RBE.fast || {};
  const ownedNow = () => { const a = root.getAttribute('data-rbe-fast'); return !!a && a !== 'native'; };
  function notOwned(why) {
    if (leaving) return;
    leaving = true;
    const again = ss.get(RELOADED) === '1';
    ss.set(RELOADED, '1');
    log('warn', '[RBE ext] rules on but the page is not Fast UI\'s (' + why + '): un-blocking this tab' + (again ? '' : ' and reloading'));
    if (!again) { try { window.stop(); } catch {} }
    setBlock(false, { reload: !again, reason: 'not-owned' });
  }

  // document_start: flag.js has run by the end of this content script (one synchronous run), so check in a microtask.
  // The worker's answer is the truth (the snapshot may be stale); the app is blocked while we wait anyway.
  queueMicrotask(() => {
    send({ type: 'bb-ext-get', site: 'reddit' }).then(res => {
      if (!res) return;
      setLocal(!!res.blocking, !!res.globalBlocking);
      if (!RBE.settings || !RBE.settings.fastUi) {
        if (res.globalBlocking) { log('info', '[RBE ext] Fast UI is off: dropping the Zero-JS rules'); setBlock(false, { scope: 'global', reload: !!res.blocking, reason: 'fast-off' }); }
        return;
      }
      if (blocking && !fast().route && document.readyState === 'loading') notOwned('route');
    });
  });

  addEventListener('DOMContentLoaded', () => {
    if (!blocking || ownedNow()) { if (!blocking) ss.set(RELOADED, null); return; }
    notOwned('dom');
  });
  // a page we owned with posts on screen, rules off: block from the next load (removes this tab's exclusion too)
  addEventListener('load', () => {
    ss.set(RELOADED, null);
    if (blocking || !RBE.settings || !RBE.settings.fastUi || !ownedNow()) return;
    const s = typeof fast().state === 'function' ? fast().state() : null;
    if (!s || !s.posts) return;
    log('info', '[RBE ext] Fast UI owns this page: enabling Zero-JS from the next load');
    send({ type: 'bb-ext-set', site: 'reddit', block: true, reason: 'auto-enable' }).then(res => {
      if (res && typeof res.globalBlocking === 'boolean') { try { localStorage.setItem(SNAP, res.globalBlocking ? '1' : '0'); } catch {} if (res.globalBlocking) ss.set(TAB_OFF, null); }
    });
  });

  // A plain link (a viewer link, a comment's permalink…) to a page Fast UI does not own: Reddit's own page needs its
  // app, so unblock this tab first. Bubble phase: the shell's own handlers (data-go, data-act) ran and prevented theirs.
  addEventListener('click', e => {
    if (!blocking || e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    const a = e.composedPath().find(n => n && n.tagName === 'A' && n.href);
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
    let u;
    try { u = new URL(a.href, location.href); } catch { return; }
    if (u.origin !== location.origin || (typeof fast().owns === 'function' && fast().owns(u.href))) return;
    if (u.pathname === location.pathname && u.search === location.search && u.hash) return;
    e.preventDefault();
    nativeLoad(u.href, 'link');
  });

  // the setting turned off on this page: the app is not here, so drop the rules and load Reddit's own page
  queueMicrotask(() => {
    if (typeof RBE.onSettings !== 'function') return;
    let was = !!RBE.settings.fastUi;
    RBE.onSettings(s => {
      const on = !!(s && s.fastUi);
      if (was && !on) setBlock(false, { scope: 'global', reload: blocking, reason: 'fast-off' });
      was = on;
    });
  });
  log('info', '[RBE ext] reddit bridge', { blocking });
})();

/* Shared by every site: the "pause zone" (setting `videoZone`: {top, bottom}, the percent of the screen cut off at each
   edge; null = the whole screen, each site's own rules). With a zone set, a video counts as in view while its middle is
   between the two lines; outside it, it pauses and the next one plays. Videos in a viewer / lightbox / dialog are exempt.
     bbZone.use(get, save)                    the site's saved zone and how to write it
     bbZone.observer(cb, options, exempt?)    an IntersectionObserver that reports the zone instead of the screen while set
     bbZone.edit()                            the on-page editor: drag the lines, try it, Save */
const bbZone = (() => {
  const MODAL = '.rbe-lb, .rbe-viewer, .igb-lb, .pin-lb, dialog, [role="dialog"]';
  let get = () => null, save = () => {}, preview, last = 'null', editor = null, frame = 0, timer = 0;
  const observers = new Set(), subs = new Set();

  const pct = n => Math.max(0, Math.min(90, Math.round(+n) || 0));
  const clean = z => {
    if (!z) return null;
    const top = pct(z.top), bottom = Math.min(pct(z.bottom), 90 - top);
    return top || bottom ? { top, bottom } : null;
  };
  const zone = () => clean(preview !== undefined ? preview : get());
  const active = () => !!zone();
  const band = () => { const z = zone() || { top: 0, bottom: 0 }; return { top: innerHeight * z.top / 100, bottom: innerHeight * (1 - z.bottom / 100) }; };
  const mid = () => { const b = band(); return (b.top + b.bottom) / 2; };
  // A just-inserted player often has no size yet: judge it by the nearest ancestor that has one (through shadow hosts)
  const rectOf = el => {
    for (let n = el, i = 0; n && i < 12; i++) {
      const r = n.getBoundingClientRect();
      if (r.width && r.height) return r;
      n = n.parentElement || (n.getRootNode && n.getRootNode().host) || null;
    }
    return null;
  };
  // true / false; null while nothing is laid out (unknown)
  const test = el => {
    if (!el.isConnected) return false;
    const r = rectOf(el);
    if (!r) return null;
    const c = (r.top + r.bottom) / 2, b = band();
    return r.right > 0 && r.left < innerWidth && c >= b.top && c <= b.bottom;
  };
  const onScreen = el => {
    if (!el.isConnected) return false;
    const r = rectOf(el);
    return r ? r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth : null;
  };
  const exempt = el => !!el.closest(MODAL);

  // ---------- observers ----------
  function observer(cb, options, skip = exempt) {
    const state = new Map();   // target -> what it was last told (undefined: nothing yet)
    let native = null;
    const check = () => {
      const out = [];
      for (const [el, was] of state) {
        if (!el.isConnected && was === undefined) continue;   // observed before it was inserted
        const now = skip(el) ? onScreen(el) : test(el);
        if (!el.isConnected) state.delete(el);   // told once that it left; a re-inserted player is observed anew
        if (now === null || now === was) continue;
        if (el.isConnected) state.set(el, now);
        out.push({ target: el, isIntersecting: now, intersectionRatio: now ? 1 : 0 });
      }
      if (out.length) cb(out);
    };
    // switch between the browser's observer (no zone) and our own checks (zone set)
    const mode = () => {
      native?.disconnect();
      native = null;
      if (active()) { for (const el of state.keys()) state.set(el, undefined); return; }
      native = new IntersectionObserver(cb, options);
      for (const el of state.keys()) if (el.isConnected) native.observe(el); else state.delete(el);
    };
    const o = {
      check, mode, targets: () => [...state.keys()],
      observe(el) {
        // most sites never unobserve: drop players that left the page long ago
        if (state.size > 200) for (const old of state.keys()) if (!old.isConnected) { state.delete(old); native?.unobserve(old); }
        state.set(el, undefined);
        if (native) native.observe(el); else schedule();
      },
      unobserve(el) { state.delete(el); native?.unobserve(el); },
      disconnect() { state.clear(); native?.disconnect(); }
    };
    observers.add(o);
    mode();
    return o;
  }
  const checkAll = () => { frame = 0; if (active()) for (const o of observers) o.check(); };
  const schedule = () => { if (!frame && active()) frame = requestAnimationFrame(checkAll); };
  addEventListener('scroll', schedule, { passive: true, capture: true });
  addEventListener('resize', schedule, { passive: true });

  // The zone may have changed (a setting, or a line being dragged)
  function refresh() {
    const json = JSON.stringify(zone());
    if (json === last) return;
    last = json;
    // players appear and grow without any scroll: look again now and then, only while a zone is set
    clearInterval(timer);
    timer = active() ? setInterval(() => { if (!document.hidden) schedule(); }, 500) : 0;
    for (const o of observers) o.mode();
    for (const fn of subs) fn();
    schedule();
  }

  // ---------- the editor ----------
  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; font: 600 13px/1.35 -apple-system, "Segoe UI", Roboto, sans-serif; }
    .shade { position: fixed; left: 0; right: 0; background: rgba(229, 72, 77, .26); color: #fff; display: flex; align-items: center; justify-content: center; overflow: hidden; text-shadow: 0 1px 3px #000; pointer-events: none; }
    .line { position: fixed; left: 0; right: 0; height: 18px; cursor: ns-resize; pointer-events: auto; touch-action: none; }
    .line::before { content: ""; position: absolute; left: 0; right: 0; top: 7px; height: 4px; background: #30c85e; box-shadow: 0 0 6px #000; }
    .line span { position: absolute; left: 50%; top: -3px; transform: translateX(-50%); background: #30c85e; color: #06210f; border-radius: 999px; padding: 3px 14px; white-space: nowrap; }
    .box { position: fixed; border: 3px solid; border-radius: 8px; pointer-events: none; }
    .box span { position: absolute; left: 4px; top: 4px; border-radius: 6px; padding: 2px 8px; color: #fff; white-space: nowrap; }
    .bar { position: fixed; right: 16px; top: 50%; transform: translateY(-50%); width: 230px; padding: 14px; border-radius: 14px; background: #171a21; color: #e8eaf0; box-shadow: 0 12px 40px rgba(0,0,0,.55); pointer-events: auto; }
    .bar p { margin: 0 0 10px; font-weight: 400; }
    .bar b { display: block; margin-bottom: 6px; font-size: 14px; }
    .bar div { display: flex; gap: 6px; }
    button { flex: 1; padding: 7px 0; border: 1px solid rgba(255,255,255,.18); border-radius: 9px; background: #262b36; color: inherit; cursor: pointer; }
    button.save { background: #30c85e; border-color: #30c85e; color: #06210f; }
  `;
  function close() {
    if (!editor) return;
    clearInterval(editor.tick);
    removeEventListener('keydown', editor.key, true);
    removeEventListener('resize', editor.draw);
    editor.host.remove();
    editor = null;
    preview = undefined;
    refresh();
  }
  function edit() {
    if (editor) return;
    const make = (cls, text) => { const n = document.createElement(cls === 'save' || cls === 'btn' ? 'button' : 'div'); n.className = cls; if (text) n.textContent = text; return n; };
    const host = document.createElement('bb-zone');
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483646;pointer-events:none;visibility:visible;display:block';
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;
    const shades = [make('shade top'), make('shade bottom')], boxes = make('boxes');
    const lines = [make('line top'), make('line bottom')];
    const read = make('read');
    preview = zone() || { top: 20, bottom: 20 };
    const draw = () => {
      const z = preview, h = innerHeight, y = [h * z.top / 100, h * (1 - z.bottom / 100)];
      shades[0].style.cssText = `top:0;height:${y[0]}px`;
      shades[1].style.cssText = `top:${y[1]}px;bottom:0`;
      shades[0].textContent = z.top >= 6 ? 'Videos up here pause' : '';
      shades[1].textContent = z.bottom >= 6 ? 'Videos down here pause' : '';
      lines.forEach((l, i) => {
        l.style.top = Math.max(0, Math.min(h - 18, y[i] - 9)) + 'px';
        l.firstChild.textContent = '⇕ ' + (i ? 'bottom ' + z.bottom : 'top ' + z.top) + '%';
      });
      read.textContent = `Cut off: top ${z.top}%, bottom ${z.bottom}%`;
    };
    // the videos the site watches, outlined with what the zone says about each
    const outline = () => {
      const found = new Set(document.querySelectorAll('video'));
      // Fast UI draws in a shadow root, which querySelectorAll does not enter
      for (const h of document.querySelectorAll('rbe-fast, xbb-fast, pin-fast')) for (const v of h.shadowRoot?.querySelectorAll('video') || []) found.add(v);
      for (const o of observers) for (const el of o.targets()) found.add(el);
      // a watched media box and the video inside it are one outline
      for (const el of [...found]) if (el.tagName !== 'VIDEO' && found.has(el.querySelector('video'))) found.delete(el);
      const out = [];
      for (const el of found) {
        if (!el.isConnected || exempt(el) || !onScreen(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 80 || r.height < 80) continue;
        const inside = !!test(el), v = el.tagName === 'VIDEO' ? el : el.querySelector('video');
        const box = make('box'), tag = document.createElement('span');
        const color = inside ? '#30c85e' : '#e5484d';
        box.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;border-color:${color}`;
        tag.style.background = color;
        tag.textContent = (inside ? 'in zone' : 'out of zone') + (v ? (v.paused ? ' · paused' : ' · playing') : '');
        box.append(tag);
        out.push(box);
      }
      boxes.replaceChildren(...out);
    };
    const set = (top, bottom) => { preview = { top, bottom }; refresh(); draw(); outline(); };
    lines.forEach((line, i) => {
      line.append(document.createElement('span'));
      line.addEventListener('pointerdown', e => { e.preventDefault(); line.setPointerCapture(e.pointerId); });
      line.addEventListener('pointermove', e => {
        if (!line.hasPointerCapture(e.pointerId)) return;
        const p = pct(100 * e.clientY / innerHeight);
        // the two lines keep at least 10% between them
        if (i) set(preview.top, Math.max(0, Math.min(90 - preview.top, 100 - Math.round(100 * e.clientY / innerHeight))));
        else set(Math.min(p, 90 - preview.bottom), preview.bottom);
      });
    });
    const bar = make('bar'), title = document.createElement('b'), help = document.createElement('p'), row = make('row');
    title.textContent = 'Video pause zone';
    help.textContent = 'Drag the green lines. A video plays while its middle is between them; scroll to try it.';
    const keep = make('save', 'Save'), full = make('btn', 'Full screen'), cancel = make('btn', 'Cancel');
    keep.addEventListener('click', async () => {
      const z = clean(preview), want = JSON.stringify(z);
      await save(z);
      // the site re-reads its settings from storage.onChanged: close once it has the new zone (2 s at most)
      for (let i = 0; i < 40 && JSON.stringify(clean(get())) !== want; i++) await new Promise(r => setTimeout(r, 50));
      close();
    });
    full.addEventListener('click', () => set(0, 0));
    cancel.addEventListener('click', close);
    row.append(keep, full, cancel);
    bar.append(title, help, read, row);
    read.style.cssText = 'margin-bottom:10px;opacity:.75';
    root.append(style, ...shades, boxes, ...lines, bar);
    const key = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); close(); } };
    addEventListener('keydown', key, true);
    addEventListener('resize', draw);
    editor = { host, key, draw, tick: setInterval(outline, 150) };
    document.documentElement.append(host);
    refresh();
    draw();
    outline();
  }

  return {
    use(g, s) { get = g; save = s; refresh(); },
    zone, active, test, mid, exempt, observer, refresh, edit, close,
    onChange(fn) { subs.add(fn); }
  };
})();

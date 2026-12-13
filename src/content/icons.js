/* Reddit's own action icons (upvote, downvote, comment, save, …), read from Reddit's page, never shipped with us.
   Reddit draws them as <svg icon-name="upvote" viewBox="0 0 20 20"><path d="…"/></svg>, in the document and in its
   components' shadow roots. Once per page (idle, a few seconds after load) and only when something is missing or a week
   old, we copy the viewBox and path data of the names below into localStorage['rbe-icons-v1'] ({ at, scan, i: { name:
   { vb, d: [..] } } }). Only plain <path d> survive (validated, rebuilt with createElementNS: no markup is copied).
     RBE.icon(name, fallback)        → an <svg class="rbe-ic"> in currentColor, or <span class="rbe-ic-t">fallback</span>
                                       until Reddit's page has been seen with it (null when there is no fallback)
     RBE.iconLabel(el, name, text, fallback)  → el's content = icon + text
   Fast UI pages under Zero-JS hold few of them (Reddit's components never run there); any page of Reddit's own fills
   the rest. */
(() => {
  const RBE = globalThis.RBE;
  const KEY = 'rbe-icons-v1';
  const WANT = ['upvote', 'upvote-fill', 'downvote', 'downvote-fill', 'comment', 'share', 'save', 'hide', 'reply',
    'edit', 'delete', 'external', 'close', 'arrow-back', 'overflow-horizontal', 'home', 'popular', 'notifications'];
  const CORE = ['upvote', 'upvote-fill', 'downvote', 'downvote-fill', 'comment', 'save'];
  const D = /^[\d\s.,eE+\-MmLlHhVvCcSsQqTtAaZz]{1,6000}$/;
  const VB = /^-?[\d.]+(?:[\s,]+-?[\d.]+){3}$/;
  const SVG = 'http://www.w3.org/2000/svg';
  let cache = null;

  function load() {
    if (cache) return cache;
    try { cache = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch {}
    if (!cache || typeof cache !== 'object' || !cache.i || typeof cache.i !== 'object') cache = { at: 0, scan: 0, i: {} };
    return cache;
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch {} }

  RBE.icon = function (name, fallback) {
    const ic = load().i[name];
    if (!ic || !Array.isArray(ic.d) || !VB.test(ic.vb || '')) {
      if (fallback == null) return null;
      const s = document.createElement('span');
      s.className = 'rbe-ic-t';
      s.textContent = fallback;
      return s;
    }
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('class', 'rbe-ic');
    svg.setAttribute('viewBox', ic.vb);
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    for (const d of ic.d) {
      if (typeof d !== 'string' || !D.test(d)) continue;
      const p = document.createElementNS(SVG, 'path');
      p.setAttribute('d', d);
      svg.append(p);
    }
    return svg;
  };
  RBE.iconLabel = function (el, name, text, fallback) {
    const i = RBE.icon(name, fallback);
    el.replaceChildren(...(i ? [i] : []), ...(text ? [document.createTextNode(text)] : []));
    return el;
  };

  function read(svg) {
    if (svg.querySelector('circle, rect, ellipse, line, polyline, polygon, use, image, g, mask, clipPath')) return null;
    const vb = (svg.getAttribute('viewBox') || '').trim();
    if (!VB.test(vb)) return null;
    const d = [...svg.querySelectorAll('path')].map(p => (p.getAttribute('d') || '').trim());
    if (!d.length || d.length > 4 || d.some(x => !D.test(x))) return null;
    return { vb, d };
  }

  function harvest() {
    const c = load();
    const now = Date.now();
    const missingCore = CORE.some(n => !c.i[n]);
    const missing = WANT.filter(n => !c.i[n]);
    // a page without some icon (no comments → no reply) must not rescan every page: once a minute while the core set
    // is incomplete, otherwise once a day while anything is missing, and weekly to follow Reddit's changes
    // a name added to WANT since the last scan is looked for at once
    const wait = missingCore || c.want !== WANT.join() ? 60e3 : missing.length ? 864e5 : 7 * 864e5;
    if (now - (c.scan || 0) < wait) return;
    const want = new Set(now - (c.at || 0) > 7 * 864e5 ? WANT : missing);
    const found = {};
    let n = 0;
    const walk = root => {
      for (const s of root.querySelectorAll('svg[icon-name]')) {
        const name = s.getAttribute('icon-name');
        if (!want.has(name) || found[name]) continue;
        const ic = read(s);
        if (ic) { found[name] = ic; n++; }
      }
      if (n >= want.size) return;
      for (const e of root.querySelectorAll('*')) if (e.shadowRoot) { walk(e.shadowRoot); if (n >= want.size) return; }
    };
    try { walk(document); } catch {}
    c.scan = now;
    c.want = WANT.join();
    Object.assign(c.i, found);
    if (WANT.every(k => c.i[k])) c.at = now;
    save();
  }

  function later() {
    const go = () => (window.requestIdleCallback ? requestIdleCallback(harvest, { timeout: 5000 }) : harvest());
    setTimeout(go, 4000);
  }
  if (document.readyState === 'complete') later();
  else window.addEventListener('load', later, { once: true });
})();

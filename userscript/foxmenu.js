/* Shared by every site with a fox button (userscripts + MV3 extension): hovering it offers two more actions:
   "Media only", which copies the fix.kyuubi.dev link with `/m` on the end. The server (X:\Dev\embed-fixer\bare.py)
   answers that with the post's card without title or text, keeping every picture and video.
   "No embed", which adds `/f`: the server (push.ts) answers with the first picture or video file itself, so
   Discord shows it like a sent file, with no card.
   A click on the button still copies the normal link. The others are the same click with `bbFox.url()`
   adding the suffix, so a site's foxUrl must go through it, before its first await.
   One delegated listener; no DOM and no timers until a fox button is hovered. */
const bbFox = (() => {
  const BUTTONS = '.rbe-fox-btn, .igb-fox-btn, .xbb-fox, [data-act="fox"]';
  let suffix = '', menu = null, btn = null, openT = 0, closeT = 0, under = null;
  const url = link => suffix ? link.replace(/\/+$/, '') + suffix : link;
  const as = s => b => { suffix = s; try { b.click(); } finally { suffix = ''; } };

  const hide = () => {
    clearTimeout(openT); clearTimeout(closeT);
    openT = closeT = 0; btn = null;
    if (menu) { menu.remove(); menu = null; }
  };
  const item = (text, run) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = text;
    b.style.cssText = 'all:unset;display:block;box-sizing:border-box;width:100%;padding:7px 12px;border-radius:7px;cursor:pointer;white-space:nowrap';
    b.onpointerenter = () => { b.style.background = '#2f3336'; };
    b.onpointerleave = () => { b.style.background = 'none'; };
    b.onclick = () => { const target = btn; hide(); if (target && target.isConnected) run(target); };
    return b;
  };
  function show() {
    const r = btn.getBoundingClientRect();
    if (!r.width) return;
    menu = document.createElement('div');
    menu.setAttribute('popover', 'manual');   // top layer: above the lightboxes and their <dialog>s
    menu.setAttribute('data-bb-fox-menu', '');
    menu.style.cssText = 'all:initial;position:fixed;margin:0;inset:auto;padding:4px;background:#16181c;color:#e7e9ea;' +
      'border:1px solid #38444d;border-radius:10px;box-shadow:0 6px 24px rgba(0,0,0,.45);font:600 13px/1.3 system-ui,sans-serif;z-index:2147483647';
    menu.append(
      item('Copy link', b => b.click()),
      item('Media only', as('/m')),
      item('No embed', as('/f')));
    // its clicks are its own: a lightbox or card under it must not take them as theirs
    for (const t of ['click', 'pointerdown', 'pointerup', 'mousedown', 'mouseup']) menu.addEventListener(t, e => e.stopPropagation());
    menu.addEventListener('pointerenter', () => clearTimeout(closeT));
    menu.addEventListener('pointerleave', later);
    // next to the button, so it is inside the same modal <dialog> or shadow root
    const root = btn.getRootNode();
    (btn.closest('dialog') || (root === document ? document.body : root)).append(menu);
    try { menu.showPopover(); } catch {}
    const m = menu.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(r.left, innerWidth - m.width - 8)) + 'px';
    menu.style.top = (r.bottom + m.height + 4 > innerHeight ? r.top - m.height - 4 : r.bottom + 4) + 'px';
  }
  function later() { clearTimeout(closeT); closeT = setTimeout(hide, 200); }

  // Pointer movement, not pointerover: a move between two elements inside one shadow root (the Fast UIs) is not
  // dispatched outside it as an "over". Work is done only when the element under the pointer changes.
  document.addEventListener('pointermove', e => {
    if (e.pointerType === 'touch') return;
    const path = e.composedPath();
    if (path[0] === under) return;
    under = path[0];
    let hit = null;
    for (let i = 0; i < path.length && i < 5 && !hit; i++) if (path[i].matches && path[i].matches(BUTTONS)) hit = path[i];
    if (hit) {
      clearTimeout(closeT);
      if (hit === btn) return;
      hide(); btn = hit;
      openT = setTimeout(() => { if (btn === hit && hit.isConnected) show(); }, 180);
    } else if (btn && !(menu && path.includes(menu)) && !path.includes(btn)) {
      clearTimeout(openT);
      if (menu) later(); else hide();
    }
  }, true);
  document.addEventListener('click', e => { if (menu && !e.composedPath().includes(menu)) hide(); }, true);
  addEventListener('scroll', () => { if (btn) hide(); }, { capture: true, passive: true });

  return { url };
})();

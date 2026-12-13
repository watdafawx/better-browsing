/* Shared across all four sites (userscripts + MV3 extension):
   1. RMB + wheel on any non-GIF <video> adjusts volume in 5% steps, shows a brief % HUD,
      and suppresses the context menu on RMB release (plain right-click keeps its normal menu).
   2. Quick controls at the top left of a hovered video: loop, pause when you switch tab or window, and a
      speaker that opens a volume slider (also the wheel over the pill). They change the site's own settings
      (the running site leaves them on globalThis.__bbQuickVideo = { get(), set(key, value) }). A video
      under 200px wide with native controls gets the speaker only. The pill fades while the pointer rests.
      Zero DOM nodes or timers when idle. */
(() => {
  if (window.__bbVolCtrl) return;
  window.__bbVolCtrl = true;

  const NARROW_MIN = 60;
  const FULL_MIN = 200;          // room for the two switches beside the slider
  const REST_MS = 2500;
  const STEP = 0.05;
  const lastVol = new WeakMap();

  const isSilent = v => !(v instanceof HTMLVideoElement) ||
    v.hasAttribute('data-xbb-gif') ||
    v.hasAttribute('data-rbe-silent') ||
    v.hasAttribute('data-bb-silent') ||
    /\/tweet_video\//.test(v.currentSrc || v.src || '');

  function setVol(v, vol, muted) {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(vol) ? vol : 0));
    const m = !!muted || clamped === 0;
    if (!m && clamped > 0) {
      lastVol.set(v, clamped);
      try { document.documentElement.dataset.bbSessionVol = String(clamped); } catch {}
    }
    try {
      v.dataset.rbeUserAudio = '1';
      v.dataset.igbUserAudio = '1';
      v.dataset.pinUserAudio = '1';
      v.dataset.xbbUserAudio = '1';
      v.dataset.xbbUserAudioSrc = v.currentSrc || v.src || '1';
    } catch {}
    v.setAttribute('data-bb-vol-write', '1');
    try {
      if (clamped > 0 || !m) v.volume = clamped;
      v.muted = m;
    } catch {} finally {
      v.removeAttribute('data-bb-vol-write');
    }
  }

  function effVol(v) {
    return v.muted ? 0 : Math.max(0, Math.min(1, v.volume));
  }

  function stepVol(v, dir) {
    const cur = effVol(v);
    const next = Math.max(0, Math.min(1, Math.round((cur + dir * STEP) * 20) / 20));
    setVol(v, next, next === 0);
    return next;
  }

  function toggleMute(v) {
    if (v.muted || v.volume === 0) {
      const restore = lastVol.get(v) || (v.volume > 0 ? v.volume : 0.5);
      setVol(v, restore, false);
    } else {
      lastVol.set(v, v.volume);
      setVol(v, v.volume, true);
    }
  }

  function videoFromPath(path) {
    if (!path) return null;
    for (let i = 0; i < path.length; i++) {
      const n = path[i];
      if (n instanceof HTMLVideoElement) return isSilent(n) ? null : n;
      if (n && n.nodeType === 1 && n.matches && n.matches('.vid, .ph.v, [data-testid="videoPlayer"], .rbe-media, .pin-lb-media')) {
        const v = n.querySelector('video');
        if (v && !isSilent(v)) return v;
      }
    }
    return null;
  }

  // The video under the pointer, also under its own player's layers (tap targets, custom controls)
  function videoAt(e) {
    const path = e.composedPath ? e.composedPath() : [e.target];
    const direct = videoFromPath(path);
    if (direct) return direct;
    const top = path[0];
    const root = top && top.getRootNode && top.getRootNode();
    if (!root || !root.elementsFromPoint) return null;
    const v = root.elementsFromPoint(e.clientX, e.clientY).find(n => n instanceof HTMLVideoElement);
    if (!v || isSilent(v)) return null;
    // only layers inside the player's box, never a dialog or a menu lying over the video
    const a = v.getBoundingClientRect();
    let box = v;
    while (box.parentElement) {
      const b = box.parentElement.getBoundingClientRect();
      if (Math.abs(b.width - a.width) > 8 || Math.abs(b.height - a.height) > 8) break;
      box = box.parentElement;
    }
    return box !== v && box.contains(top) ? v : null;
  }
  // 'full', 'sound' (speaker only) or '' (no pill)
  function kindFor(v) {
    const r = v.getBoundingClientRect();
    if (r.width <= NARROW_MIN || r.height <= NARROW_MIN) return '';
    // a muted preview inside a link (grids) is not a player
    if (!v.controls && v.closest('a[href]') && !v.closest('article')) return '';
    if (r.width >= FULL_MIN && globalThis.__bbQuickVideo) return 'full';
    return v.controls ? 'sound' : '';
  }

  // ---------- lazy single shadow-DOM overlay (popover="manual" so it sits above <dialog> modals) ----------
  let host = null, sr = null, pill = null, muteBtn = null, range = null, pctEl = null, hud = null, hudIcon = null, hudTxt = null, hudFill = null;
  let pillVideo = null, pillHideT = 0, restT = 0, saveT = 0, hudHideT = 0, dragging = false, popOpen = false;
  let sound = null, loopBtn = null, awayBtn = null;

  const SVG_MUTE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5z"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
  const SVG_LOW = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/></svg>';
  const SVG_HIGH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a9 9 0 0 1 0 14"/></svg>';
  const iconFor = vol => vol <= 0 ? SVG_MUTE : vol < 0.5 ? SVG_LOW : SVG_HIGH;
  const SVG_LOOP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 2l4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3"/></svg>';
  const SVG_AWAY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="14" rx="2"/><path d="M10 9v4M14 9v4M8 22h8"/></svg>';
  const SWITCHES = { videoLoop: ['Loop videos', SVG_LOOP], videoPauseOnHide: ['Pause when you switch tab or window', SVG_AWAY] };

  const CSS = `
:host { all: initial; }
.pill {
  position: fixed; z-index: 2147483647; pointer-events: auto;
  display: inline-flex; align-items: center; height: 26px; padding: 0 3px;
  border-radius: 999px; color: #fff; font: 600 9px/1 system-ui, -apple-system, sans-serif;
  background: rgba(15, 20, 25, 0.78); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
  border: 1px solid rgba(255, 255, 255, 0.18); box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
  opacity: 0; visibility: hidden; transition: opacity .12s ease;
  user-select: none; -webkit-user-select: none;
}
.pill.on { opacity: 1; visibility: visible; }
.mute {
  all: unset; cursor: pointer; width: 20px; height: 20px; border-radius: 50%;
  display: grid; place-items: center; color: #fff; flex: none;
}
.mute:hover { background: rgba(255, 255, 255, 0.14); }
.tg {
  all: unset; cursor: pointer; width: 20px; height: 20px; border-radius: 50%; margin-right: 2px;
  display: grid; place-items: center; color: rgba(255, 255, 255, 0.65); flex: none;
}
.tg:hover { background: rgba(255, 255, 255, 0.14); color: #fff; }
.tg[aria-pressed="true"] { background: #fff; color: #0f1419; }
.tg[hidden] { display: none; }
.snd { display: inline-flex; align-items: center; }
.mute svg, .tg svg { width: 12px; height: 12px; display: block; }
.hud svg { width: 14px; height: 14px; display: block; }
.wrap {
  display: inline-flex; align-items: center; gap: 4px;
  max-width: 0; opacity: 0; overflow: hidden; padding: 0;
  transition: max-width .16s ease, opacity .14s ease, padding .16s ease;
}
.snd:hover .wrap, .pill.open .wrap { max-width: 96px; opacity: 1; padding: 0 4px 0 3px; }
input[type=range] {
  -webkit-appearance: none; appearance: none; width: 56px; height: 3px; margin: 0;
  background: rgba(255, 255, 255, 0.28); border-radius: 999px; outline: none; cursor: pointer;
}
input[type=range]::-webkit-slider-thumb {
  -webkit-appearance: none; appearance: none; width: 9px; height: 9px; border-radius: 50%;
  background: #fff; box-shadow: 0 0 3px rgba(0,0,0,.45);
}
input[type=range]::-moz-range-thumb {
  width: 9px; height: 9px; border: 0; border-radius: 50%;
  background: #fff; box-shadow: 0 0 3px rgba(0,0,0,.45);
}
.pct { min-width: 22px; text-align: right; font-variant-numeric: tabular-nums; color: rgba(255,255,255,.92); }
.hud {
  position: fixed; z-index: 2147483647; pointer-events: none;
  transform: translateX(-50%);
  display: inline-flex; align-items: center; gap: 7px; padding: 5px 10px;
  border-radius: 999px; color: #fff; font: 600 12px/1 system-ui, -apple-system, sans-serif;
  background: rgba(15, 20, 25, 0.84); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
  border: 1px solid rgba(255, 255, 255, 0.16); box-shadow: 0 3px 12px rgba(0, 0, 0, 0.4);
  opacity: 0; visibility: hidden; transition: opacity .12s ease;
  font-variant-numeric: tabular-nums;
}
.hud.on { opacity: 1; visibility: visible; }
.bar { width: 52px; height: 4px; border-radius: 999px; background: rgba(255,255,255,.24); overflow: hidden; }
.bar > i { display: block; height: 100%; background: #fff; border-radius: 999px; }
`;

  // Inside an open <dialog> when the video is in one (anything outside a modal dialog cannot be clicked), else on
  // <html>: the Fast UIs hide every other child of <body>
  function mountFor(v) {
    let into = document.documentElement;
    for (let n = v; n; n = n.parentNode || n.host) if (n.nodeName === 'DIALOG' && n.open) { into = n; break; }
    if (host.parentNode === into) return;
    popOpen = false;
    into.append(host);
  }
  function ensureUI(v) {
    if (!document.body) return false;
    if (host) { mountFor(v); return true; }
    host = document.createElement('div');
    host.className = 'bb-vol-host';
    host.setAttribute('popover', 'manual');
    host.style.cssText = 'position:fixed;inset:0;width:0;height:0;margin:0;padding:0;border:0;background:transparent;overflow:visible;pointer-events:none;z-index:2147483647;';
    sr = host.attachShadow({ mode: 'open' });
    const st = document.createElement('style');
    st.textContent = CSS;
    pill = document.createElement('div');
    pill.className = 'pill';
    muteBtn = document.createElement('button');
    muteBtn.className = 'mute';
    muteBtn.type = 'button';
    muteBtn.title = 'Mute / unmute (scroll to adjust volume)';
    const wrap = document.createElement('span');
    wrap.className = 'wrap';
    range = document.createElement('input');
    range.type = 'range';
    range.min = '0';
    range.max = '100';
    range.step = '1';
    range.setAttribute('aria-label', 'Volume');
    pctEl = document.createElement('span');
    pctEl.className = 'pct';
    wrap.append(range, pctEl);
    sound = document.createElement('span');
    sound.className = 'snd';
    sound.append(muteBtn, wrap);
    // the switches come first, so the slider opening does not move them from under the pointer
    [loopBtn, awayBtn] = Object.keys(SWITCHES).map(key => {
      const b = document.createElement('button');
      b.className = 'tg';
      b.type = 'button';
      b.dataset.key = key;
      b.innerHTML = SWITCHES[key][1];
      b.addEventListener('click', e => {
        e.preventDefault(); e.stopPropagation();
        const site = globalThis.__bbQuickVideo, v = pillVideo;
        if (!site || !v) return;
        const on = !site.get()[key];
        paintSwitch(b, on);
        Promise.resolve(site.set(key, on)).then(() => { if (key === 'videoLoop' && v.loop !== on) v.loop = on; }, () => paintSwitch(b, !on));
      });
      return b;
    });
    pill.append(loopBtn, awayBtn, sound);

    hud = document.createElement('div');
    hud.className = 'hud';
    hudIcon = document.createElement('span');
    const bar = document.createElement('span');
    bar.className = 'bar';
    hudFill = document.createElement('i');
    bar.append(hudFill);
    hudTxt = document.createElement('span');
    hud.append(hudIcon, bar, hudTxt);

    sr.append(st, pill, hud);
    mountFor(v);

    const stop = e => e.stopPropagation();
    pill.addEventListener('pointerdown', stop);
    pill.addEventListener('click', stop);
    muteBtn.addEventListener('click', e => {
      e.preventDefault(); e.stopPropagation();
      if (!pillVideo) return;
      toggleMute(pillVideo);
      syncPill();
    });
    range.addEventListener('pointerdown', () => { dragging = true; pill.classList.add('open'); });
    const endDrag = () => { if (!dragging) return; dragging = false; pill.classList.remove('open'); };
    addEventListener('pointerup', endDrag, true);
    addEventListener('pointercancel', endDrag, true);
    range.addEventListener('input', () => {
      if (!pillVideo) return;
      const v = Math.max(0, Math.min(1, (+range.value || 0) / 100));
      setVol(pillVideo, v, v === 0);
      syncPill();
    });
    range.addEventListener('change', () => keepVolume(+range.value));
    pill.addEventListener('wheel', e => {
      if (!pillVideo) return;
      e.preventDefault(); e.stopPropagation();
      const next = stepVol(pillVideo, e.deltaY < 0 ? 1 : -1);
      syncPill();
      showHud(pillVideo, next);
      keepVolume(Math.round(next * 100), 500);
    }, { passive: false });
    pill.addEventListener('pointerenter', () => { clearTimeout(pillHideT); clearTimeout(restT); });
    pill.addEventListener('pointerleave', () => { if (!dragging) scheduleHidePill(); });
    return true;
  }

  function syncPopover() {
    if (!host || !host.isConnected) return;
    const need = (pill && pill.classList.contains('on')) || (hud && hud.classList.contains('on'));
    try {
      if (need && !popOpen) { host.showPopover(); popOpen = true; }
      else if (need && popOpen && !host.matches(':popover-open')) { host.showPopover(); }
      else if (!need && popOpen) { host.hidePopover(); popOpen = false; }
    } catch {}
  }

  // the volume chosen here is the site's setting from now on (not just until the next reload)
  function keepVolume(pct, wait = 0) {
    const site = globalThis.__bbQuickVideo;
    if (!site) return;
    clearTimeout(saveT);
    saveT = setTimeout(() => { if (pct !== site.get().videoVolume) site.set('videoVolume', pct); }, wait);
  }
  function paintSwitch(b, on) {
    b.setAttribute('aria-pressed', String(!!on));
    b.title = SWITCHES[b.dataset.key][0] + (on ? ': on' : ': off');
    b.setAttribute('aria-label', b.title);
  }

  function syncPill() {
    if (!pill || !pillVideo) return;
    const v = effVol(pillVideo);
    const pct = Math.round(v * 100);
    muteBtn.innerHTML = iconFor(v);
    range.value = String(pct);
    pctEl.textContent = pct + '%';
  }

  const onPillVolChange = () => { if (pillVideo) syncPill(); };

  function detachPill() {
    if (pillVideo) {
      pillVideo.removeEventListener('volumechange', onPillVolChange);
      pillVideo = null;
    }
    under = null; over = false;
    clearTimeout(restT);
    if (pill) pill.classList.remove('on', 'open');
    dragging = false;
    syncPopover();
  }

  function scheduleHidePill() {
    clearTimeout(pillHideT);
    pillHideT = setTimeout(() => { if (!dragging) detachPill(); }, 180);
  }

  function showPill(v, kind) {
    if (!ensureUI(v)) return;
    clearTimeout(pillHideT);
    if (pillVideo !== v) {
      if (pillVideo) pillVideo.removeEventListener('volumechange', onPillVolChange);
      pillVideo = v;
      pillVideo.addEventListener('volumechange', onPillVolChange);
    }
    const settings = kind === 'full' ? globalThis.__bbQuickVideo.get() : null;
    for (const b of [loopBtn, awayBtn]) { b.hidden = !settings; if (settings) paintSwitch(b, settings[b.dataset.key]); }
    place(v);
    syncPill();
    pill.classList.add('on');
    syncPopover();
    rest();
  }
  function place(v) {
    const r = v.getBoundingClientRect();
    pill.style.left = Math.max(6, Math.round(r.left + 8)) + 'px';
    pill.style.top = Math.max(6, Math.min(Math.round(r.bottom - 34), Math.round(r.top + 8))) + 'px';
  }
  // out of the way while the pointer rests on the video; back on the next move
  function rest() {
    clearTimeout(restT);
    restT = setTimeout(() => {
      if (!pill || dragging || pill.matches(':hover')) return;
      pill.classList.remove('on');
      syncPopover();
    }, REST_MS);
  }
  function wake() {
    if (!pillVideo) return;
    if (!pill.classList.contains('on')) { place(pillVideo); pill.classList.add('on'); syncPopover(); }
    rest();
  }

  function showHud(v, vol) {
    if (!ensureUI(v)) return;
    const r = v.getBoundingClientRect();
    const pct = Math.round(vol * 100);
    hudIcon.innerHTML = iconFor(vol);
    hudFill.style.width = pct + '%';
    hudTxt.textContent = pct === 0 ? 'Muted' : pct + '%';
    hud.style.left = Math.round(r.left + r.width / 2) + 'px';
    hud.style.top = Math.max(10, Math.round(r.top + 14)) + 'px';
    hud.classList.add('on');
    syncPopover();
    clearTimeout(hudHideT);
    hudHideT = setTimeout(() => {
      if (hud) hud.classList.remove('on');
      syncPopover();
    }, 850);
  }

  // ---------- RMB + wheel on any video ----------
  let suppressCtx = 0;
  addEventListener('pointerdown', e => {
    if (e.button === 2) suppressCtx = 0;
  }, true);

  addEventListener('wheel', e => {
    if ((e.buttons & 2) === 0) return;
    const path = e.composedPath ? e.composedPath() : [e.target];
    const v = videoFromPath(path);
    if (!v) return;
    e.preventDefault();
    e.stopPropagation();
    suppressCtx = Date.now();
    const next = stepVol(v, e.deltaY < 0 ? 1 : -1);
    showHud(v, next);
    if (pillVideo === v) syncPill();
  }, { capture: true, passive: false });

  addEventListener('contextmenu', e => {
    if (suppressCtx && Date.now() - suppressCtx < 1500) {
      e.preventDefault();
      e.stopPropagation();
      suppressCtx = 0;
    }
  }, true);

  // ---------- quick controls on the hovered video ----------
  // Pointer movement, not mouseover: inside a shadow root (the Fast UIs) a move from a card onto its video
  // never reaches window as a mouseover. Work is done only when the element under the pointer changes.
  let under = null, over = false;
  addEventListener('mousemove', e => {
    if (dragging) return;
    const path = e.composedPath ? e.composedPath() : [e.target];
    if (host && path.includes(host)) { under = null; clearTimeout(pillHideT); clearTimeout(restT); return; }
    if (path[0] === under) { if (over) wake(); return; }
    under = path[0];
    const v = videoAt(e);
    const kind = v && kindFor(v);
    over = !!kind;
    if (kind) { showPill(v, kind); return; }
    if (v) under = null;                 // not laid out yet: look again on the next move
    if (pillVideo) scheduleHidePill();
  }, { capture: true, passive: true });

  const hideOnMove = () => { if (pillVideo && !dragging) detachPill(); };
  addEventListener('scroll', hideOnMove, { capture: true, passive: true });
  addEventListener('resize', hideOnMove, { passive: true });
})();

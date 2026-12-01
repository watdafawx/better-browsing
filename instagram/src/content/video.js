/* Native controls on Instagram's videos, offscreen pause, audio settings for the page world */
(() => {
  const root = document.documentElement;
  // Grid previews (explore, profile) are silent loops inside a link; chat/comment GIFs
  // (picker tiles, Giphy/Tenor, small inline animations) are silent loops too: not real players.
  // Feed videos are inside a link too, but within an <article>.
  const isGifSrc = v => /\b(giphy|tenor)\.com\b/i.test(v.currentSrc || v.src || '');
  const isSmall = v => { const r = v.getBoundingClientRect(); return r.width > 0 && (r.width < 200 || r.height < 80); };
  const isTile = v =>
    (!!v.closest('a[href]') && !v.closest('article, [role="dialog"]')) ||
    !!v.closest('button, [role="option"], [role="gridcell"]') ||
    isGifSrc(v) ||
    isSmall(v);
  const isStory = () => location.pathname.startsWith('/stories/'); // taps on the overlay = next/prev story
  const ours = v => !!v.closest('.igb-root');
  const onReels = () => location.pathname.startsWith('/reels/');
  // Reels tab with auto-scroll on: no looping, so the video ends and we move on
  const autoScroll = () => IGB.settings.reelsAutoScroll && onReels();
  const visible = new Set();   // videos currently on screen; only those need work

  function publish(s = IGB.settings) {
    root.dataset.igbVideo = JSON.stringify({ mode: s.videoMode, volume: +s.videoVolume || 0, loop: !!s.videoLoop, autoScroll: !!autoScroll() });
  }
  function syncLoop(v) {
    if (ours(v) || isTile(v) || isStory()) return;
    const want = !!IGB.settings.videoLoop && !autoScroll();
    if (v.loop !== want) { v.dataset.igbLoopSet = '1'; v.loop = want; delete v.dataset.igbLoopSet; }
  }
  IGB.onSettings(s => {
    publish(s);
    root.classList.toggle('igb-native', !!s.nativeControls);
    visible.forEach(prep);
    document.querySelectorAll('.igb-root video').forEach(v => { v.loop = !!s.videoLoop; });
  });

  // Instagram lays a transparent overlay (its play button, mute button, tag icon, double-tap like)
  // over every <video>, so the browser's own controls can't be clicked. Find whatever sits on top of
  // the video and mark the sibling subtree that holds it; CSS then makes it click-through and hides it.
  function markOverlay(v) {
    const vr = v.getBoundingClientRect();
    if (vr.width < 80 || vr.height < 80) return;
    // A grid, so buttons in the corners and along the edges are found too (Instagram's mute button
    // sits in the bottom-right corner, its centre at about 0.96 / 0.98)
    const pts = [];
    for (const fy of [0.04, 0.27, 0.5, 0.73, 0.97]) for (const fx of [0.04, 0.5, 0.96]) pts.push([fx, fy]);
    for (const [fx, fy] of pts) {
      const x = vr.left + vr.width * fx, y = vr.top + vr.height * fy;
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
      for (const e of document.elementsFromPoint(x, y)) {
        if (e === v || e.contains(v)) break;           // reached the video or its ancestors
        if (e.closest('.igb-root, .igb-ov')) continue;
        // climb to the child of the lowest common ancestor of `e` and the video
        let o = e, depth = 0;
        while (o.parentElement && !o.parentElement.contains(v)) o = o.parentElement;
        let a = o.parentElement;
        for (let p = v; p && p !== a; p = p.parentElement) depth++;
        if (!a || depth > 12) continue;                // something unrelated (header, dialog)
        const or = o.getBoundingClientRect(), er = e.getBoundingClientRect();
        const r = or.width * or.height ? or : er;
        // must stay within the video's box (with slack), so we never hide captions or action bars
        if (r.top < vr.top - 8 || r.bottom > vr.bottom + 8 || r.left < vr.left - 8 || r.right > vr.right + 8) continue;
        // A layer with text or links in it (on Reels: the caption, user and Follow, in the same block as
        // the mute button and the tap-to-pause layer) is sorted piece by piece; an empty one goes whole.
        if (o.classList.contains('igb-cap') || hasContent(o)) markCap(o, vr);
        else o.classList.add('igb-ov');
      }
    }
  }

  // Visible text only: Instagram's icons carry an SVG <title> ("Audio is muted") that isn't on screen
  const textOf = el => {
    let t = '';
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) if (!n.parentElement?.closest('svg')) { t += n.nodeValue; if (t.trim()) return t; }
    return t;
  };
  const hasContent = el => !!(textOf(el).trim() || el.matches('a[href], img') || el.querySelector('a[href], img'));
  // Inside a mixed layer: icon-only buttons (mute, play, tags) and big empty layers are hidden and
  // click-through like the rest of the overlay; text, links and small buttons with text (caption,
  // user, Follow, "… more") stay visible and get clicks (igb-hit). The layer itself is click-through.
  function markCap(o, vr) {
    o.classList.add('igb-cap');
    const big = vr.width * vr.height * 0.35;
    for (const el of o.querySelectorAll('*')) {
      if (el.closest('.igb-ov')) continue;
      const r = el.getBoundingClientRect(), area = r.width * r.height;
      if (!hasContent(el)) {
        if (!el.closest('a[href]') && (el.matches('button, [role="button"]') || area > big)) el.classList.add('igb-ov');
      } else if (el.matches('a[href], button, [role="button"], [role="link"]') && area < big) el.classList.add('igb-hit');
    }
  }

  function prep(v) {
    if (ours(v)) return;
    const tile = isTile(v);
    if (!tile) syncLoop(v);
    const on = !tile && IGB.settings.nativeControls && !isStory();
    if (on) {
      if (!v.controls) v.controls = true;
      v.dataset.igbNative = '1';
      unlink(v);
      markOverlay(v);
    } else if (v.dataset.igbNative) {
      v.controls = false;
      delete v.dataset.igbNative;
      relink(v);
    }
  }

  // Feed videos are wrapped in a link to the reel, so every click on the controls would open the
  // reel page. Park the href while our controls are on, and keep clicks on the video away from
  // Instagram's router (bubble phase, after the browser controls have handled them).
  function unlink(v) {
    const a = v.closest('a[href]');
    if (a) { a.dataset.igbHref = a.getAttribute('href'); a.removeAttribute('href'); }
    if (!v._igbClick) {
      v._igbClick = e => { if (v.dataset.igbNative) e.stopPropagation(); };
      v.addEventListener('click', v._igbClick);
    }
  }
  function relink(v) {
    const a = v.closest('a[data-igb-href]');
    if (a && !a.hasAttribute('href')) a.setAttribute('href', a.dataset.igbHref);
  }

  // Tab hidden or window unfocused: pause whatever plays (not Picture-in-Picture), stop starts meanwhile, resume on return
  const awayPaused = new Set();
  let blurred = false;
  const away = () => !!IGB.settings.videoPauseOnHide && (document.hidden || blurred);
  const pauseAway = () => {
    if (!away()) return;
    document.querySelectorAll('video').forEach(v => { if (!v.paused && document.pictureInPictureElement !== v) { awayPaused.add(v); v.pause(); } });
  };
  const resumeAway = () => {
    if (away() || !awayPaused.size) return;
    const list = [...awayPaused];
    awayPaused.clear();
    for (const v of list) {
      if (!v.isConnected || !v.paused || v.ended) continue;
      if (IGB.settings.videoPauseOffscreen && v._igbInView === false && !ours(v) && !isTile(v)) continue;
      v.play().catch(() => {});
    }
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseAway(); else resumeAway(); });
  addEventListener('blur', () => setTimeout(() => { if (!document.hasFocus()) { blurred = true; pauseAway(); } }));
  addEventListener('focus', () => { blurred = false; resumeAway(); });
  document.addEventListener('play', e => {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement)) return;
    if (away()) { v.pause(); return; }
    if (IGB.settings.videoPauseOffscreen && v._igbInView === false && !ours(v) && !isTile(v) && document.pictureInPictureElement !== v) { v.pause(); return; }
    syncLoop(v);
  }, true);

  const io = new IntersectionObserver(entries => {
    for (const e of entries) {
      const v = e.target;
      v._igbInView = e.isIntersecting;
      if (e.isIntersecting) { visible.add(v); prep(v); }
      else {
        visible.delete(v);
        if (IGB.settings.videoPauseOffscreen && !v.paused && !ours(v) && !isTile(v)) v.pause();
      }
    }
  }, { threshold: 0.15 });

  const seen = new WeakSet();
  let lastAuto = null;
  function scan() {
    const curAuto = !!autoScroll();
    if (curAuto !== lastAuto) { lastAuto = curAuto; publish(); }
    document.querySelectorAll('video').forEach(v => { if (!seen.has(v)) { seen.add(v); io.observe(v); syncLoop(v); } });
    for (const v of visible) v.isConnected ? prep(v) : visible.delete(v);
  }
  IGB.onDomChange(scan, 300);
  // Instagram re-renders overlays on hover/pause without adding videos; re-check what's on screen.
  setInterval(() => { if (!document.hidden) visible.forEach(prep); }, 1500);
  addEventListener('scroll', () => { clearTimeout(scan.t); scan.t = setTimeout(() => visible.forEach(prep), 150); }, { passive: true, capture: true });

  // ---------- Reels tab auto-scroll ----------
  // The Reels tab is one scroll-snap column, a reel per screen. When the reel on screen ends,
  // scroll to the next one, like the phone app's auto-scroll.
  const pageVideos = () => [...document.querySelectorAll('video')].filter(v => !ours(v) && !isTile(v));
  const onScreen = v => { const r = v.getBoundingClientRect(); return r.height > 80 && r.top < innerHeight * 0.6 && r.bottom > innerHeight * 0.4; };
  function scroller(el) {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight) return p;
    }
    return document.scrollingElement;
  }
  IGB.nextReel = function (from) {
    const vids = pageVideos();
    from = from || vids.find(onScreen);
    if (!from) return false;
    const top = from.getBoundingClientRect().top;
    const next = vids.map(v => [v, v.getBoundingClientRect().top]).filter(([, t]) => t > top + 40).sort((a, b) => a[1] - b[1])[0]?.[0];
    if (next) next.scrollIntoView({ behavior: 'smooth', block: 'center' });
    else scroller(from).scrollBy({ top: from.getBoundingClientRect().height, behavior: 'smooth' }); // next one not rendered yet
    return true;
  };
  // Instagram may reset loop itself; enforce our loop setting (or keep it off while auto-scroll is on)
  document.addEventListener('playing', e => {
    const v = e.target;
    if (v instanceof HTMLVideoElement) syncLoop(v);
  }, true);
  document.addEventListener('ended', e => {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement) || !autoScroll() || ours(v) || isTile(v) || !onScreen(v)) return;
    if (document.documentElement.hasAttribute('data-igb-lb')) return;
    IGB.nextReel(v);
  }, true);

  // On/off switch for auto-scroll, in the button column beside the reel (downloads.js builds it;
  // the column is rebuilt on every settings change, so the state shown is always current)
  IGB.autoScrollButton = () => {
    const on = !!IGB.settings.reelsAutoScroll;
    return IGB.h('button', {
      class: 'igb-tool igb-as-btn' + (on ? ' on' : ''), type: 'button', 'aria-pressed': String(on),
      'aria-label': 'Auto-scroll', title: on ? 'Auto-scroll on: the next reel starts when this one ends (click to turn off)' : 'Auto-scroll off: reels loop (click to turn on)',
      onclick: e => { e.preventDefault(); e.stopPropagation(); IGB.saveSetting('reelsAutoScroll', !on); }
    }, IGB.icon('autoScroll'), IGB.h('span', { class: 'igb-tool-label' }, on ? 'Auto' : 'Off'));
  };
  IGB.onSettings(() => {
    if (autoScroll()) visible.forEach(v => { if (!ours(v) && !isTile(v)) v.loop = false; });
  });

  // For videos we create ourselves (lightbox)
  IGB.setupOwnVideo = function (v) {
    const s = IGB.settings;
    v.playsInline = true;
    v.controls = true;
    v.loop = !!s.videoLoop;
    const vol = Math.max(0, Math.min(1, (+s.videoVolume || 0) / 100));
    if (s.videoMode === 'muted') v.muted = true;
    else if (s.videoMode !== 'default') { v.volume = vol; v.muted = vol === 0; }
    if (s.videoMode === 'off') return;
    v.play().catch(err => {
      if (err?.name !== 'NotAllowedError') return;   // e.g. load error: nothing to do with sound
      // Browser blocks sound before the first click on the page: start muted, unmute on the first click
      v.muted = true;
      v.play().catch(() => {});
      addEventListener('pointerdown', () => { if (v.isConnected && vol) v.muted = false; }, { once: true, capture: true });
    });
  };
  IGB.destroyVideos = el => el.querySelectorAll('video').forEach(v => { v.pause(); v.removeAttribute('src'); v.load(); });
})();

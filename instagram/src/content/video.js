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

  const getSessionVol = () => {
    const s = root.dataset.bbSessionVol;
    if (!s) return null;
    const n = +s;
    return Number.isFinite(n) && n > 0 && n <= 1 ? n : null;
  };
  const setSessionVol = v => {
    if (Number.isFinite(v) && v > 0 && v <= 1) root.dataset.bbSessionVol = String(v);
  };
  let lastSettingVol = null;

  function publish(s = IGB.settings) {
    if (lastSettingVol !== null && s.videoVolume !== lastSettingVol) delete root.dataset.bbSessionVol;
    lastSettingVol = s.videoVolume;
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
    root.classList.toggle('igb-uncrop', !!s.videoUncrop);
    visible.forEach(prep);
    document.querySelectorAll('.igb-root video').forEach(v => { v.loop = !!s.videoLoop; });
  });

  function isLightBg() {
    const bg = getComputedStyle(document.body).backgroundColor;
    const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    return !!m && (+m[1] + +m[2] + +m[3] > 380);
  }
  // Feed videos put the post header (avatar, username, Follow, ...) as an overlay at the top of the
  // video. Lift it above the video box via CSS (no React reparenting) regardless of wrapper depth.
  function liftFeedHeader(v, vr) {
    const art = v.closest('article');
    if (!art || v.closest('[role="dialog"]') || onReels()) return;
    if (art.querySelector('.igb-lifted-top')) return;
    const topPts = [[0.12, 0.06], [0.3, 0.06], [0.5, 0.06], [0.82, 0.06], [0.12, 0.11], [0.5, 0.11]];
    let hdr = null;
    for (const [fx, fy] of topPts) {
      const x = vr.left + vr.width * fx, y = vr.top + vr.height * fy;
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
      for (const e of document.elementsFromPoint(x, y)) {
        if (e === v || e.contains(v)) break;
        if (!art.contains(e) || e.closest('.igb-root, .igb-ov, .igb-lifted-top')) continue;
        for (let p = e; p && art.contains(p) && !p.contains(v); p = p.parentElement) {
          const pr = p.getBoundingClientRect();
          if (pr.height >= 24 && pr.height <= Math.min(110, vr.height * 0.35) && pr.top >= vr.top - 8 && pr.top <= vr.top + 32 && pr.width >= vr.width * 0.45 && hasContent(p)) {
            hdr = p;
          }
        }
        if (hdr) break;
      }
      if (hdr) break;
    }
    if (!hdr) return;
    // Lowest common ancestor of hdr and v (guaranteed inside art)
    let a = hdr.parentElement;
    while (a && !a.contains(v)) a = a.parentElement;
    if (!a || !art.contains(a)) return;
    // Outermost single-video wrapper inside art (same height as the video)
    let box = a;
    for (let p = a.parentElement; p && p !== art; p = p.parentElement) {
      const pr = p.getBoundingClientRect();
      if (Math.abs(pr.height - vr.height) <= 24 && Math.abs(pr.top - vr.top) <= 16) box = p;
      else break;
    }
    const liftH = Math.ceil(hdr.getBoundingClientRect().height) + 6;
    // Measure offsetParent BEFORE adding margin-top to box (which shifts both box and offsetParent down by liftH)
    const needsRel = !hdr.offsetParent || !box.contains(hdr.offsetParent);
    const opTop = needsRel ? vr.top : hdr.offsetParent.getBoundingClientRect().top;
    const liftTop = Math.round(vr.top - opTop - liftH);
    box.classList.add('igb-lift-box');
    box.style.setProperty('--igb-lift-h', liftH + 'px');
    if (needsRel) box.classList.add('igb-lift-rel');
    for (let p = hdr.parentElement; p && p !== box.parentElement; p = p.parentElement) p.classList.add('igb-lift-open');
    hdr.style.setProperty('--igb-lift-top', liftTop + 'px');
    hdr.classList.add('igb-lifted-top');
    hdr.classList.toggle('igb-lifted-light', isLightBg());
  }

  // On a feed <article> video, once the top header has been lifted above the video, nothing else
  // belongs overlaid inside the video box (mute/tag circles, sr-only spans, gradients, tap layers).
  // Hide every overlay subtree that does not hold the lifted header.
  function hideFeedOverlay(o) {
    if (o.classList.contains('igb-lifted-top')) return;
    if (!o.querySelector('.igb-lifted-top')) { o.classList.add('igb-ov'); return; }
    o.classList.add('igb-cap');
    for (const c of o.children) hideFeedOverlay(c);
  }

  // Instagram lays a transparent overlay (its play button, mute button, tag icon, double-tap like)
  // over every <video>, so the browser's own controls can't be clicked. Find whatever sits on top of
  // the video and mark the sibling subtree that holds it; CSS then makes it click-through and hides it.
  // A carousel's previous/next arrows: a small icon-only button flush with the left or right edge at mid
  // height. They are Instagram's controls, not an overlay to hide.
  function isCarouselNav(el, vr, art) {
    const b = el.closest('button');
    if (!b || !art || b.closest('.igb-root') || b.querySelector('video') || b.textContent.trim()) return false;
    const r = b.getBoundingClientRect();
    if (r.width > 90 || r.height > 110) return false;
    if (Math.abs(((r.top + r.bottom) / 2 - vr.top) / vr.height - 0.5) > 0.15) return false;
    return r.left - vr.left < vr.width * 0.15 || vr.right - r.right < vr.width * 0.15;
  }

  function markOverlay(v) {
    const vr = v.getBoundingClientRect();
    if (vr.width < 80 || vr.height < 80) return;
    liftFeedHeader(v, vr);
    // A grid, so buttons in the corners and along the edges are found too (Instagram's mute/tag
    // circles sit near the bottom corners)
    const pts = [];
    for (const fy of [0.04, 0.27, 0.5, 0.73, 0.94, 0.97]) for (const fx of [0.04, 0.5, 0.96]) pts.push([fx, fy]);
    pts.push([0.06, 0.94], [0.08, 0.94], [0.88, 0.94], [0.94, 0.94]);
    const art = v.closest('article');
    const isFeed = !!art && !v.closest('[role="dialog"]') && !onReels();
    for (const [fx, fy] of pts) {
      const x = vr.left + vr.width * fx, y = vr.top + vr.height * fy;
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) continue;
      for (const e of document.elementsFromPoint(x, y)) {
        if (e === v || e.contains(v)) break;           // reached the video or its ancestors
        if (e.closest('.igb-root, .igb-ov, .igb-lifted-top')) continue;
        if (isCarouselNav(e, vr, art)) continue;
        // climb to the child of the lowest common ancestor of `e` and the video
        let o = e, depth = 0;
        while (o.parentElement && !o.parentElement.contains(v)) o = o.parentElement;
        let a = o.parentElement;
        for (let p = v; p && p !== a; p = p.parentElement) depth++;
        if (!a || (depth > 12 && !(art && art.contains(a)))) continue; // something unrelated (page header, dialog)
        const or = o.getBoundingClientRect(), er = e.getBoundingClientRect();
        const r = or.width * or.height ? or : er;
        // must stay within the video's box (with slack), so we never hide captions or action bars
        if (r.top < vr.top - 8 || r.bottom > vr.bottom + 8 || r.left < vr.left - 8 || r.right > vr.right + 8) continue;
        if (isFeed) hideFeedOverlay(o);
        else if (o.classList.contains('igb-cap') || hasContent(o)) markCap(o, vr);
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
  // Inside a mixed layer: icon-only buttons (mute, play, tags), their circular background wrappers,
  // and big empty layers are hidden and click-through like the rest of the overlay; text, links and
  // small buttons with text (caption, user, Follow, "… more") stay visible and get clicks (igb-hit).
  function markCap(o, vr) {
    o.classList.add('igb-cap');
    const big = vr.width * vr.height * 0.35;
    for (const el of o.querySelectorAll('*')) {
      if (el.closest('.igb-ov, .igb-lifted-top')) continue;
      if (!hasContent(el)) {
        if (el.closest('a[href]')) continue;
        const ctl = el.closest('button, [role="button"], [role="link"]');
        if (ctl && ctl !== el && hasContent(ctl)) continue;
        el.classList.add('igb-ov');
      } else {
        const r = el.getBoundingClientRect();
        if (el.matches('a[href], button, [role="button"], [role="link"]') && r.width * r.height < big) el.classList.add('igb-hit');
      }
    }
  }

  function prep(v) {
    if (ours(v)) return;
    const tile = isTile(v);
    if (!tile) syncLoop(v);
    v.classList.toggle('igb-feed-vid', !tile && !isStory() && !onReels() && !!v.closest('article') && !v.closest('[role="dialog"]'));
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

  // Instagram swipes a carousel from a layer over the slide. With native controls that layer is click-through,
  // so a drag that starts on a video would do nothing: step the slides here, through Instagram's own arrows.
  const navButtons = (root, vr) => [...root.querySelectorAll('button')].filter(n => isCarouselNav(n, vr, root));
  let swipe = null, swiped = false;
  document.addEventListener('pointerdown', e => {
    swipe = null;
    const v = e.target;
    if (e.button !== 0 || !e.isPrimary || !(v instanceof HTMLVideoElement) || !v.dataset.igbNative) return;
    const root = v.closest('article') || v.closest('[role="dialog"]') || v.closest('main');
    const vr = v.getBoundingClientRect();
    if (!root || e.clientY > vr.bottom - 64 || !navButtons(root, vr).length) return;   // not a carousel / the browser's control strip
    swipe = { v, root, x: e.clientX, y: e.clientY, at: Math.round(vr.left) };
  }, true);
  document.addEventListener('pointerup', e => {
    const s = swipe;
    swipe = null;
    if (!s || !s.v.isConnected) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    swiped = true;                                  // the click that follows the release is not a play/pause
    setTimeout(() => { swiped = false; }, 0);
    setTimeout(() => {
      if (!s.v.isConnected) return;
      const vr = s.v.getBoundingClientRect(), mid = vr.left + vr.width / 2;
      if (Math.round(vr.left) !== s.at) return;     // Instagram moved the slides already
      const b = navButtons(s.root, vr).find(n => (dx < 0) === (n.getBoundingClientRect().left > mid));
      if (b) b.click();
    }, 80);
  }, true);
  document.addEventListener('click', e => { if (swiped) { e.stopPropagation(); e.preventDefault(); } }, true);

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
      if (!bbZone.active()) v._igbInView = e.isIntersecting;
      if (e.isIntersecting) { visible.add(v); prep(v); }
      else {
        visible.delete(v);
        if (!bbZone.active() && IGB.settings.videoPauseOffscreen && !v.paused && !ours(v) && !isTile(v)) v.pause();
      }
    }
  }, { threshold: 0.15 });

  // With a pause zone set, it (not the screen) decides; Instagram only starts what it picked itself, so a video
  // coming into the zone is started here (not one you paused yourself)
  bbZone.use(() => (IGB.settings.videoPauseOffscreen ? IGB.settings.videoZone : null), async zone => {
    const cur = (await IGB.api.storage.sync.get('settings')).settings || {};
    await IGB.api.storage.sync.set({ settings: Object.assign(cur, { videoZone: zone, videoPauseOffscreen: true }) });
  });
  IGB.onSettings(() => bbZone.refresh());
  // your own pause: right after a click or key on that video
  let touched = null, touchedAt = 0;
  ['pointerdown', 'keydown'].forEach(t => addEventListener(t, e => { touched = e.target; touchedAt = Date.now(); }, true));
  document.addEventListener('pause', e => { if (e.target === touched && Date.now() - touchedAt < 1200) e.target.dataset.igbUserPaused = '1'; }, true);
  document.addEventListener('playing', e => { delete e.target.dataset.igbUserPaused; }, true);
  const zoneIO = bbZone.observer(entries => {
    if (!bbZone.active()) return;
    for (const e of entries) {
      const v = e.target;
      if (ours(v) || isTile(v)) continue;
      v._igbInView = e.isIntersecting;
      if (!e.isIntersecting) {
        if (!v.paused && document.pictureInPictureElement !== v) v.pause();
      } else if (v.paused && !v.dataset.igbUserPaused && IGB.settings.videoMode !== 'off' && !away()) {
        v.play().catch(() => {});
      }
    }
  }, { threshold: 0.15 });

  const seen = new WeakSet();
  let lastAuto = null;
  function scan() {
    const curAuto = !!autoScroll();
    if (curAuto !== lastAuto) { lastAuto = curAuto; publish(); }
    document.querySelectorAll('video').forEach(v => { if (!seen.has(v)) { seen.add(v); io.observe(v); zoneIO.observe(v); syncLoop(v); } });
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
  const mine = new WeakMap();
  const noteAudio = v => mine.set(v, [v.muted, v.volume]);
  const isMineAudio = v => { const m = mine.get(v); return !!m && m[0] === v.muted && Math.abs(m[1] - v.volume) < 0.01; };
  const setAudio = (v, { muted = v.muted, volume = v.volume } = {}) => {
    if (volume !== v.volume) v.volume = volume;
    if (muted !== v.muted) v.muted = muted;
    noteAudio(v);
  };
  IGB.setupOwnVideo = function (v) {
    const s = IGB.settings;
    v.playsInline = true;
    v.controls = true;
    v.loop = !!s.videoLoop;
    const vol = getSessionVol() ?? Math.max(0, Math.min(1, (+s.videoVolume || 0) / 100));
    if (s.videoMode === 'muted') setAudio(v, { muted: true });
    else if (s.videoMode !== 'default') setAudio(v, { volume: vol, muted: vol === 0 });
    v.addEventListener('volumechange', () => {
      if (isMineAudio(v)) return;
      v.dataset.igbUserAudio = '1';
      if (!v.muted && v.volume > 0 && IGB.settings.videoMode !== 'muted') setSessionVol(v.volume);
    });
    if (s.videoMode === 'off') return;
    v.play().catch(err => {
      if (err?.name !== 'NotAllowedError') return;   // e.g. load error: nothing to do with sound
      // Browser blocks sound before the first click on the page: start muted, unmute on the first click
      setAudio(v, { muted: true });
      v.play().catch(() => {});
      addEventListener('pointerdown', () => {
        const curVol = getSessionVol() ?? Math.max(0, Math.min(1, (+IGB.settings.videoVolume || 0) / 100));
        if (v.isConnected && !v.dataset.igbUserAudio && curVol) setAudio(v, { muted: false, volume: curVol });
      }, { once: true, capture: true });
    });
  };
  IGB.destroyVideos = el => el.querySelectorAll('video').forEach(v => { v.pause(); v.removeAttribute('src'); v.load(); });
})();

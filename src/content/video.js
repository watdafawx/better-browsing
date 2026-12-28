/* Video autoplay / volume control (isolated world side) */
(() => {
  let lastGesture = 0, lastTarget = null, lastPath = [];
  ['pointerdown', 'keydown', 'touchstart'].forEach(t => window.addEventListener(t, e => {
    lastGesture = Date.now();
    lastPath = e.composedPath();     // e.target is only the outermost shadow host; the path reaches inside open roots
    lastTarget = e.type === 'keydown' ? (document.activeElement || e.target) : e.target;
  }, true));
  const gesture = () => Date.now() - lastGesture < 1200;

  bbZone.use(() => (RBE.settings.videoPauseOffscreen ? RBE.settings.videoZone : null), async zone => {
    const cur = (await RBE.api.storage.sync.get('settings')).settings || {};
    await RBE.api.storage.sync.set({ settings: Object.assign(cur, { videoZone: zone, videoPauseOffscreen: true }) });
  });
  RBE.onSettings(() => bbZone.refresh());

  // Tab hidden or window unfocused: pause everything that plays, stop starts meanwhile, resume on return
  const known = new Set();         // every <video> guard() has seen, including those inside players' shadow roots
  const awayPaused = new Set();    // videos pauseAway() paused, to resume when the tab/window is active again
  let blurred = false;
  // hasFocus() too: coming back by clicking straight into an embed fires no 'focus' on this window, and a stale
  // `blurred` would keep every player in the page paused.
  const away = () => !!RBE.settings.videoPauseOnHide && (document.hidden || (blurred && !document.hasFocus()));
  const pauseAway = () => {
    if (!away()) return;
    for (const v of known) {
      if (!v.isConnected) { known.delete(v); awayPaused.delete(v); }
      else if (!v.paused && document.pictureInPictureElement !== v) { awayPaused.add(v); v.pause(); }
    }
    if (RBE.ext && RBE.ext.send) RBE.ext.send({ type: 'bb-pause-frames' });
    for (const f of frameSrc.keys()) pauseFrameNow(f);
  };
  const resumeAway = () => {
    if (away()) return;
    if (awayPaused.size) {
      const list = [...awayPaused];
      awayPaused.clear();
      const s = RBE.settings;
      const lbOpen = document.documentElement.hasAttribute('data-rbe-lb');
      for (const v of list) {
        if (!v.isConnected || !v.paused || v.ended || v.dataset.rbeUserPaused) continue;
        if (lbOpen && !v.dataset.rbeOwn && !v.closest('.rbe-root')) continue;
        if (s.videoPauseOffscreen && (outOfView(v) || v.dataset.rbeYield === '1')) continue;
        if (v.dataset.rbeOwn) tryPlay(v);
        else v.play().catch(() => {});
      }
    }
    scheduleFocus();
  };
  document.addEventListener('visibilitychange', () => { if (document.hidden) pauseAway(); else resumeAway(); });
  addEventListener('blur', () => setTimeout(() => { if (!document.hasFocus()) { blurred = true; pauseAway(); } }));
  addEventListener('focus', () => { blurred = false; resumeAway(); });

  // A click/key on THIS video's player in the last moment: the video, its own container a level or two up, or
  // anything in the same shadow root. Never as far up as <body>, or every earlier click would count for every
  // video. Comparing root nodes alone would call any earlier click on the page a gesture on this video.
  const userOn = v => {
    if (!gesture() || !lastTarget) return false;      // long after any click: the page's doing, not the user's
    if (lastTarget === v) return true;
    const root = v.getRootNode();
    if (root !== document) return lastPath[0] === root.host || lastPath.some(n => n !== root && n.getRootNode?.() === root);
    let p = v;
    for (let i = 0; i < 2 && p; i++, p = p.parentElement) {
      if (!p || p === document.body || p === document.documentElement) break;
      if (p.contains(lastTarget)) return true;
    }
    return false;
  };

  // Wholly outside the viewport (the observer's "not intersecting"). Until the observer has reported on a video
  // its rect decides: our own players are started before they are inserted, and a play()/'playing' can come
  // before the first report. Not laid out yet (detached, no size): unknown, so not "outside".
  const rectOf = v => {
    // A just-inserted player often has no size yet: judge it by the nearest ancestor that has one (through shadow hosts).
    for (let n = v, i = 0; n && i < 12; i++) {
      const r = n.getBoundingClientRect();
      if (r.width && r.height) return r;
      n = n.parentElement || (n.getRootNode && n.getRootNode().host) || null;
    }
    return null;
  };
  const outside = v => {
    if (!v.isConnected) return false;
    if (bbZone.active() && !bbZone.exempt(v)) return bbZone.test(v) === false;
    const r = rectOf(v);
    if (!r) return false;
    return r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth;
  };
  const outsideScreen = v => { const r = rectOf(v); return !r || r.bottom <= 0 || r.top >= innerHeight; };
  const outOfView = v => v._rbeInView === false || (v._rbeInView === undefined && outside(v));
  const visibilityInfo = el => {
    if (!el || !el.isConnected) return { inView: false, eligible: false, ratio: 0, visH: 0, dist: Infinity, w: 0, h: 0 };
    const r = rectOf(el);
    if (!r) return { inView: false, eligible: false, ratio: 0, visH: 0, dist: Infinity, w: 0, h: 0 };
    const vw = innerWidth || 1, vh = innerHeight || 1;
    const visW = Math.max(0, Math.min(vw, r.right) - Math.max(0, r.left));
    const visH = Math.max(0, Math.min(vh, r.bottom) - Math.max(0, r.top));
    const ratio = (r.height > 0 && visW > 0) ? visH / r.height : 0;
    const dist = Math.abs((r.top + r.bottom) / 2 - vh / 2);
    if (bbZone.active()) {
      const z = !!bbZone.test(el);
      return { inView: z, eligible: z, ratio: z ? 1 : 0, visH, dist: Math.abs((r.top + r.bottom) / 2 - bbZone.mid()), w: r.width, h: r.height };
    }
    const inView = visH > 0 && visW > 0;
    // Require >= 35% of the player in view (or >= 45% of viewport height for tall embeds) to be the active media
    const eligible = visW > 0 && (ratio >= 0.35 || visH >= vh * 0.45);
    return { inView, eligible, ratio, visH, dist, w: r.width, h: r.height };
  };

  const seen = new WeakSet();
  const io = bbZone.observer(entries => {
    const s = RBE.settings;
    let feedChanged = false;
    for (const e of entries) {
      const v = e.target;
      v._rbeInView = e.isIntersecting;
      if (v.dataset.rbeOwn) {
        if (e.isIntersecting) v._rbeSeen = true;
        else if (!v._rbeSeen && !v.paused) { v.pause(); delete v.dataset.rbeStarted; continue; }   // started before we knew it is out of view
        // our own video that wanted to autoplay but was out of view (lightbox strip, long viewer): start it now
        if (e.isIntersecting && v.dataset.rbeWantPlay && !v.dataset.rbeStarted && !away()) { tryPlay(v); continue; }
      } else {
        feedChanged = true;
      }
      if (!e.isIntersecting) {
        // Playing as it leaves counts as playing even when we missed its 'playing' (an autoplay attribute that
        // fired before our scan found the player): the page meant it to play, so it comes back on entry.
        if (!v.paused && !v.dataset.rbeUserPaused) v._rbePlaying = true;
        if (s.videoPauseOffscreen && !v.paused) { v.dataset.rbeOffPaused = '1'; v.pause(); }
        // The site usually pauses feed videos itself as they leave. Remember that it was playing, so it can
        // come back when it returns — unless the user paused it on purpose.
        if (s.videoPauseOffscreen && v._rbePlaying && !v.dataset.rbeUserPaused) v.dataset.rbePausedOffscreen = '1';
        else delete v.dataset.rbePausedOffscreen;
      } else if (e.isIntersecting && v.dataset.rbePausedOffscreen && s.videoMode !== 'off' && !away() && v.dataset.rbeYield !== '1') {
        delete v.dataset.rbePausedOffscreen;
        v._rbePlaying = true;
        v.play().catch(() => {});
      }
    }
    if (feedChanged) reconcileFocus();
  }, { threshold: [0, 0.15, 0.35, 0.5] });

  function syncLoop(v) {
    if (v.dataset.rbeOwn && v.dataset.rbeSilent) return;   // GIFs in lightbox always loop
    const want = !!RBE.settings.videoLoop;
    if (v.loop !== want) { v.dataset.rbeLoopSet = '1'; v.loop = want; delete v.dataset.rbeLoopSet; }
  }

  function guard(v) {
    if (seen.has(v)) return;
    seen.add(v);
    known.add(v);
    io.observe(v);
    syncLoop(v);
    // Playing again (the user pressed play, or the page restarted it) ends an earlier user pause: a mark left
    // behind would stop it from ever coming back after it scrolls away and returns.
    v.addEventListener('playing', () => { v._rbePlaying = true; if (v.dataset.rbeUserPaused) delete v.dataset.rbeUserPaused; });
    // A pause right after a click/key on that player is the user's: never undo it later.
    v.addEventListener('pause', () => {
      if (away()) return;
      if (userOn(v)) {
        v._rbePlaying = false;
        v.dataset.rbeUserPaused = '1';
      }
    });
    v.addEventListener('play', () => {
      const s = RBE.settings;
      syncLoop(v);
      if (away() && !gesture()) { v.pause(); return; }
      // Started while wholly out of view (an autoplay attribute once the source arrives, a player that restarts
      // after buffering or a re-mount, hls.js once its stream is ready): pause it and let it start when it comes
      // in. The observer only acts when a video crosses the edge, so without this it would play out of sight.
      // main-world.js already holds back play() calls like these; this catches starts that never call play().
      if (s.videoPauseOffscreen && (outOfView(v) || v.dataset.rbeYield === '1') && !userOn(v) && document.pictureInPictureElement !== v) {
        v.pause();
        v.dataset.rbePausedOffscreen = '1';
        return;
      }
      // Reddit's players stay paused behind our lightbox. main-world.js's capture 'play' listener never sees a
      // start inside a shadow root (media events do not leave it), so an autoplay player there needs this.
      if (document.documentElement.hasAttribute('data-rbe-lb') && !v.dataset.rbeOwn && !v.closest('.rbe-root')) { v.pause(); return; }
      if (s.videoMode === 'off' && !gesture() && !v.dataset.rbeAllowed) v.pause();
      if (gesture()) v.dataset.rbeAllowed = '1';
      if (userOn(v) && !v.dataset.rbeOwn && !v.closest?.('.rbe-root')) { userFocusEl = v; delete v.dataset.rbeYield; }
      if (!v.dataset.rbeOwn && !v.closest?.('.rbe-root')) scheduleFocus();
    });
  }

  // Walk into (open) shadow roots of Reddit's player components to find <video>s.
  function scan(root, depth = 0) {
    if (!root || depth > 4) return;
    root.querySelectorAll('video').forEach(guard);
    root.querySelectorAll('iframe').forEach(guardFeedFrame);
    if (root === document) for (const f of frameSrc.keys()) if (!f.isConnected) forgetFrame(f);
    root.querySelectorAll('shreddit-player, shreddit-player-2, shreddit-media-player, media-player, shreddit-async-loader, shreddit-embed').forEach(h => h.shadowRoot && scan(h.shadowRoot, depth + 1));
  }

  const getSessionVol = () => {
    const s = document.documentElement.dataset.bbSessionVol;
    if (!s) return null;
    const n = +s;
    return Number.isFinite(n) && n > 0 && n <= 1 ? n : null;
  };
  const setSessionVol = v => {
    if (Number.isFinite(v) && v > 0 && v <= 1) document.documentElement.dataset.bbSessionVol = String(v);
  };
  let lastSettingVol = null;

  function publish(s) {
    if (lastSettingVol !== null && s.videoVolume !== lastSettingVol) delete document.documentElement.dataset.bbSessionVol;
    lastSettingVol = s.videoVolume;
    // `off`: videoPauseOffscreen, for main-world.js's hold on play() calls made out of view
    document.documentElement.dataset.rbeVideo = JSON.stringify({ mode: s.videoMode, volume: +s.videoVolume || 0, off: !!s.videoPauseOffscreen, loop: !!s.videoLoop, zone: bbZone.zone() });
    for (const v of known) if (v.isConnected) syncLoop(v);
  }
  RBE.onSettings(publish);
  bbZone.onChange(() => { publish(RBE.settings); scheduleFocus(); });

  RBE.onDomChange(() => scan(document), 300);
  // safety net for players that swap videos inside shadow roots (no light-DOM mutation); skip in background tabs
  setInterval(() => { if (!document.hidden) scan(document); }, 3000);

  // Our own audio writes on our own videos must never be taken for the user's choice: that would stop the
  // unmute-on-click below and leave a video silent for good.
  const mine = new WeakMap();          // video -> [muted, volume] we last left it at
  const noteAudio = v => mine.set(v, [v.muted, v.volume]);
  const isMineAudio = v => { const m = mine.get(v); return !!m && m[0] === v.muted && Math.abs(m[1] - v.volume) < 0.01; };
  const setAudio = (v, { muted = v.muted, volume = v.volume } = {}) => {
    if (volume !== v.volume) v.volume = volume;
    if (muted !== v.muted) v.muted = muted;
    noteAudio(v);
  };

  // Cross-origin players cannot be paused directly from Reddit: coordinate a single active feed media item
  // (across Reddit <video>s and embedded <iframe>s like Redgifs, YouTube, Streamable, Embedly, …) so peeking
  // iframes never play over a Reddit video in view and stop immediately once scrolled past.
  const frameSrc = new Map(), frameVisible = new WeakMap(), feedFrames = new WeakSet(), frameObservers = new WeakMap();
  const rgReadyFrames = new WeakSet();
  let activeFeedEl = null, userFocusEl = null, focusRaf = 0;

  function pauseFrameNow(f) {
    const w = f.contentWindow;
    if (!w) return;
    const src = frameSrc.get(f) || f.getAttribute('src') || '';
    try { w.postMessage({ bbRgPause: true }, '*'); } catch {}
    if (/youtube(?:-nocookie)?\.com/i.test(src)) {
      try { w.postMessage('{"event":"command","func":"pauseVideo","args":""}', '*'); } catch {}
    } else if (/vimeo\.com/i.test(src)) {
      try { w.postMessage('{"method":"pause"}', '*'); } catch {}
    }
  }
  function resumeFrameNow(f) {
    try { f.contentWindow?.postMessage({ bbRgResume: true }, '*'); } catch {}
  }
  function setFrameSrc(f, wanted) {
    const current = f.getAttribute('src') || '';
    if (current !== wanted && (current || wanted !== 'about:blank')) f.src = wanted;
    const hide = wanted === 'about:blank' ? 'hidden' : '';
    if (f.style.visibility !== hide) f.style.visibility = hide;
  }
  const hasExtRedgifs = () => !!RBE.ext && RBE.settings.redgifsTweaks !== false;
  const nearViewport = el => {
    const r = rectOf(el);
    if (!r) return false;
    const vh = innerHeight || 900;
    return r.bottom > -vh && r.top < vh * 2;
  };

  // A RedGIFs frame (ext/redgifs-ifr.js) can't see this page's activation: a frame with allow="autoplay" may play
  // with sound once the top page was clicked or keyed (Chrome's delegation), so tell it, or it stays muted
  window.addEventListener('message', e => {
    const d = e.data;
    if (!d || typeof d !== 'object' || !d.bbRgReady || !e.source || !/^https:\/\/([a-z0-9-]+\.)*redgifs\.com$/i.test(e.origin)) return;
    const active = !!(navigator.userActivation && navigator.userActivation.hasBeenActive);
    try { e.source.postMessage({ bbRgSound: active }, e.origin); } catch {}
  });
  window.addEventListener('message', e => {
    const d = e.data;
    if (!d || typeof d !== 'object' || (!d.bbRgReady && !d.bbRgUserPlay)) return;
    for (const f of frameSrc.keys()) {
      if (f.contentWindow !== e.source) continue;
      if (d.bbRgReady) {
        rgReadyFrames.add(f);
        if (feedFrames.has(f) && RBE.settings.videoPauseOffscreen && f !== activeFeedEl) pauseFrameNow(f);
      }
      if (d.bbRgUserPlay && feedFrames.has(f)) {
        userFocusEl = f;
        reconcileFocus();
      }
      break;
    }
  });

  function syncFrame(f) {
    const src = frameSrc.get(f);
    if (!src) return;
    const feed = feedFrames.has(f);
    const behindLightbox = document.documentElement.hasAttribute('data-rbe-lb') && !f.closest('.rbe-lb');
    const current = f.getAttribute('src') || '';
    if (!feed) {
      const visible = !frameIO || frameVisible.get(f);
      const wanted = visible && !behindLightbox ? src : 'about:blank';
      setFrameSrc(f, wanted);
      return;
    }
    if (!RBE.settings.videoPauseOffscreen) {
      const wanted = behindLightbox ? 'about:blank' : src;
      setFrameSrc(f, wanted);
      return;
    }
    const isWinner = !behindLightbox && !away() && f === activeFeedEl;
    if (isWinner) {
      setFrameSrc(f, src);
      if (current === src && isRedgifsUrl(src)) resumeFrameNow(f);
      return;
    }
    // In extension mode, ext/redgifs-ifr.js runs at document_start and honors bbRgPause before <video> mounts.
    // Let nearby Redgifs frames (within ~1 viewport) preload paused so they start instantly on scroll with no
    // white flash or cold reload, and unload them to about:blank once far offscreen or behind the lightbox.
    if (!behindLightbox && hasExtRedgifs() && isRedgifsUrl(src) && nearViewport(f)) {
      setFrameSrc(f, src);
      pauseFrameNow(f);
      return;
    }
    const info = visibilityInfo(f);
    if (!behindLightbox && info.inView && rgReadyFrames.has(f) && current === src) {
      pauseFrameNow(f);
      return;
    }
    if (current && current !== 'about:blank') pauseFrameNow(f);
    setFrameSrc(f, 'about:blank');
  }

  function reconcileFocus() {
    focusRaf = 0;
    const s = RBE.settings;
    const lbOpen = document.documentElement.hasAttribute('data-rbe-lb');
    if (!s.videoPauseOffscreen) {
      activeFeedEl = null;
      for (const v of known) {
        if (v.isConnected && v.dataset.rbeYield) delete v.dataset.rbeYield;
      }
      for (const f of frameSrc.keys()) if (feedFrames.has(f)) syncFrame(f);
      return;
    }
    if (lbOpen || away()) {
      activeFeedEl = null;
      for (const f of frameSrc.keys()) if (feedFrames.has(f)) syncFrame(f);
      return;
    }

    const candidates = [];
    for (const v of known) {
      if (!v.isConnected) { known.delete(v); continue; }
      if (v.dataset.rbeOwn || v.closest?.('.rbe-root')) continue;
      const info = visibilityInfo(v);
      if (info.w < 80 || info.h < 80) continue; // ignore hidden/tiny preview videos (e.g. shreddit-preview-video-lazy)
      candidates.push({ el: v, kind: 'video', info });
    }
    for (const f of frameSrc.keys()) {
      if (!f.isConnected) { forgetFrame(f); continue; }
      if (!feedFrames.has(f)) continue;
      candidates.push({ el: f, kind: 'frame', info: visibilityInfo(f) });
    }

    // with a zone set, a video you clicked outside it stays yours while it is on screen
    if (userFocusEl && (!userFocusEl.isConnected || !(bbZone.active() ? outsideScreen(userFocusEl) === false : visibilityInfo(userFocusEl).eligible))) userFocusEl = null;

    let winner = null, bestScore = -Infinity;
    for (const c of candidates) {
      if (c.el === userFocusEl) { winner = c.el; break; }
      if (!c.info.eligible) continue;
      const score = Math.min(1, c.info.ratio) * 1000 - c.info.dist + (c.el === activeFeedEl && c.info.ratio >= 0.45 ? 80 : 0);
      if (score > bestScore) { bestScore = score; winner = c.el; }
    }
    activeFeedEl = winner;

    for (const c of candidates) {
      if (c.kind !== 'video') continue;
      const v = c.el;
      if (v === winner) {
        if (v.dataset.rbeYield) delete v.dataset.rbeYield;
        if ((v.dataset.rbePausedFocus || v.dataset.rbePausedOffscreen) && s.videoMode !== 'off' && !v.dataset.rbeUserPaused) {
          delete v.dataset.rbePausedFocus;
          delete v.dataset.rbePausedOffscreen;
          v._rbePlaying = true;
          v.play().catch(() => {});
        }
      } else if (winner && winner !== v) {
        if (v.dataset.rbeYield !== '1') v.dataset.rbeYield = '1';
        if (!v.paused && document.pictureInPictureElement !== v && !userOn(v)) {
          if (!v.dataset.rbeUserPaused) v._rbePlaying = true;
          v.pause();
          if (v._rbePlaying && !v.dataset.rbeUserPaused) v.dataset.rbePausedFocus = '1';
        }
      } else if (v.dataset.rbeYield) {
        delete v.dataset.rbeYield;
      }
    }
    for (const f of frameSrc.keys()) if (feedFrames.has(f)) syncFrame(f);
  }
  function scheduleFocus() {
    if (focusRaf) return;
    focusRaf = requestAnimationFrame(reconcileFocus);
  }
  window.addEventListener('scroll', scheduleFocus, { passive: true });
  window.addEventListener('resize', scheduleFocus, { passive: true });

  const frameIO = typeof IntersectionObserver === 'function' && new IntersectionObserver(entries => {
    let feedChanged = false;
    for (const e of entries) {
      frameVisible.set(e.target, e.isIntersecting);
      if (feedFrames.has(e.target)) feedChanged = true;
      else syncFrame(e.target);
    }
    if (feedChanged) reconcileFocus();
  }, { threshold: [0, 0.15, 0.35, 0.5] });
  function forgetFrame(f) {
    frameIO?.unobserve(f);
    frameObservers.get(f)?.disconnect();
    frameObservers.delete(f); frameSrc.delete(f); frameVisible.delete(f); feedFrames.delete(f);
    if (activeFeedEl === f) activeFeedEl = null;
    if (userFocusEl === f) userFocusEl = null;
  }
  RBE.lazyFrame = function (frame, src = '') {
    if (!src) return frame;
    frameSrc.set(frame, src);
    if (frameIO) frameIO.observe(frame); else frame.src = src;
    return frame;
  };
  function isRedgifsUrl(raw) {
    try {
      const u = new URL(raw);
      if (/(^|\.)redgifs\.com$/i.test(u.hostname) && /^\/(?:ifr|watch)\//i.test(u.pathname)) return true;
      if (/(^|\.)embedly\.com$/i.test(u.hostname)) {
        for (const k of ['src', 'url']) {
          const inner = u.searchParams.get(k);
          if (inner && isRedgifsUrl(inner)) return true;
        }
      }
    } catch {}
    return false;
  }
  const NON_MEDIA_HOST = /(^|\.)(google\.com|gstatic\.com|hcaptcha\.com|challenges\.cloudflare\.com|stripe\.com|recaptcha\.net)$/i;
  const MEDIA_HOST = /(^|\.)(redgifs\.com|embedly\.com|youtube\.com|youtube-nocookie\.com|streamable\.com|vimeo\.com|twitch\.tv|giphy\.com|imgur\.com|tiktok\.com|dailymotion\.com|medal\.tv|rumble\.com|coub\.com|embed\.reddit\.com)$/i;
  function isMediaFeedFrame(f) {
    if (f.closest?.('.rbe-root')) return false;
    const raw = f.getAttribute('src') || '';
    if (!raw || raw === 'about:blank') return false;
    let u;
    try { u = new URL(raw, location.href); } catch { return false; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (NON_MEDIA_HOST.test(u.hostname)) return false;
    if (isRedgifsUrl(u.href) || MEDIA_HOST.test(u.hostname)) return true;
    const rootHost = f.getRootNode?.()?.host;
    return !!(f.closest?.('shreddit-embed') || rootHost?.tagName === 'SHREDDIT-EMBED');
  }
  function guardFeedFrame(f) {
    if (frameSrc.has(f) || !isMediaFeedFrame(f)) return;
    feedFrames.add(f);
    RBE.lazyFrame(f, f.src);
    // Reddit can restore src without inserting a new node. Keep that from restarting hidden audio.
    const observer = new MutationObserver(() => {
      if (f.getAttribute('src') !== 'about:blank') {
        if (!isMediaFeedFrame(f)) { forgetFrame(f); return; }
        frameSrc.set(f, f.src);
      }
      reconcileFocus();
    });
    frameObservers.set(f, observer);
    observer.observe(f, { attributes: true, attributeFilter: ['src'] });
    if (isRedgifsUrl(f.src)) { try { f.contentWindow?.postMessage({ bbRgPing: true }, '*'); } catch {} }
    reconcileFocus();
  }
  RBE.onSettings(() => { scan(document); reconcileFocus(); for (const f of frameSrc.keys()) if (!feedFrames.has(f)) syncFrame(f); });
  new MutationObserver(() => { reconcileFocus(); for (const f of frameSrc.keys()) if (!feedFrames.has(f)) syncFrame(f); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['data-rbe-lb'] });
  // Reload a provider player: their API is flaky (the same call answers 401, then 200), so a fresh frame often
  // brings the video back without closing the lightbox.
  RBE.reloadFrame = function (f) {
    const src = frameSrc.get(f) || f.getAttribute('src') || '';
    const nf = f.cloneNode(false);
    nf.removeAttribute('src');
    f.replaceWith(nf);
    if (src) RBE.lazyFrame(nf, src);
    return nf;
  };

  // play() that only falls back to muted when the browser really blocked audible autoplay.
  // Any other rejection (AbortError when hls.js swaps in its MediaSource while play() is pending,
  // NotSupportedError before a source exists) is not a sound problem; muting there silenced
  // Reddit videos in the lightbox/viewer even though the stream has audio.
  function tryPlay(v) {
    return v.play().catch(err => {
      if (err && err.name === 'NotAllowedError' && !v.muted) {
        // Firefox refuses sound when play() comes after the click's activation ran out (hls.js still loading).
        // Start muted, and give the sound back on the next click or key press.
        setAudio(v, { muted: true });
        const back = () => {
          ['pointerdown', 'keydown'].forEach(t => removeEventListener(t, back, true));
          const vol = getSessionVol() ?? Math.max(0, Math.min(1, (+RBE.settings.videoVolume || 0) / 100));
          if (v.isConnected && v.muted && !v.dataset.rbeUserAudio) setAudio(v, { muted: !vol || RBE.settings.videoMode === 'muted', volume: vol });
        };
        ['pointerdown', 'keydown'].forEach(t => addEventListener(t, back, true));
        return v.play().catch(() => {});
      }
    });
  }

  // Browser controls on our own videos, or none: then a click plays/pauses (and does not reach the page behind)
  function ownControls(v) {
    const on = RBE.settings.nativeControls !== false;
    v.controls = on;
    if (!v._rbeToggle) {
      v._rbeToggle = e => { if (v.controls) return; e.preventDefault(); e.stopPropagation(); if (v.paused) tryPlay(v); else v.pause(); };
      v.addEventListener('click', v._rbeToggle);
    }
  }
  RBE.onSettings(() => document.querySelectorAll('video[data-rbe-own]').forEach(v => { ownControls(v); syncLoop(v); }));

  // For videos we create ourselves (viewer / lightbox)
  RBE.setupOwnVideo = function (v, { autoplay = true } = {}) {
    const s = RBE.settings;
    v.playsInline = true;
    v.loop = !!s.videoLoop || !!v.dataset.rbeSilent;   // a GIF always loops
    v.dataset.rbeOwn = '1';
    ownControls(v);
    // Ours can sit in the Fast UI's shadow root, which scan() never enters: register it for pause-on-hide here, and
    // stop a start (hls.js retry, buffering) while the tab/window is away.
    known.add(v);
    v.addEventListener('play', () => { if (away() && !gesture()) v.pause(); });
    const vol = getSessionVol() ?? Math.max(0, Math.min(1, (+s.videoVolume || 0) / 100));
    if (s.videoMode === 'muted') setAudio(v, { muted: true });
    else if (s.videoMode === 'volume' || s.videoMode === 'off') setAudio(v, { muted: vol === 0, volume: vol });
    const wantsPlay = autoplay && s.videoMode !== 'off';
    v.addEventListener('volumechange', () => {
      if (isMineAudio(v)) return;
      v.dataset.rbeUserAudio = '1';
      if (!v.muted && v.volume > 0 && RBE.settings.videoMode !== 'muted') setSessionVol(v.volume);
    });
    if (wantsPlay) {
      v.dataset.rbeWantPlay = '1'; // hls.js retries play once the stream is ready
      // Out of view (strip neighbours, lower in the viewer): don't start; the observer starts it when it shows.
      // outOfView, not just the observer's verdict: the first 'playing' can come before its first report.
      v.addEventListener('play', () => { if (outOfView(v) && !gesture()) v.pause(); });
      v.addEventListener('playing', () => { if (outOfView(v) && !v._rbeSeen) v.pause(); else v.dataset.rbeStarted = '1'; });
      tryPlay(v);   // now, inside the click, so the browser lets it play with sound later
    }
    io.observe(v);
  };

  // hls.js (~400 KB) runs on first use: build.js wraps it in the function RBE_LOAD_HLS.
  let hlsLoad = null;
  RBE.loadHls = () => {
    if (globalThis.Hls) return Promise.resolve(true);
    return hlsLoad || (hlsLoad = Promise.resolve().then(() => RBE_LOAD_HLS())
      .then(() => !!globalThis.Hls, e => { console.warn('[RBE] hls.js load failed', e); return false; })
      .then(ok => { if (!ok) hlsLoad = null; return ok; }));
  };

  // Attach a Reddit video (HLS with audio; falls back to silent MP4)
  RBE.attachRedditVideo = function (v, item) {
    if (item.hls && !globalThis.Hls) {
      RBE.loadHls().then(() => { if (!v._rbeDead) attach(v, item); });
      return;
    }
    attach(v, item);
  };
  // Reddit's fallback_url is the video track alone, so a video left on it plays silent. Say so once
  // instead of leaving the lightbox looking broken.
  let toldSilent = false;
  const silentFallback = v => {
    v.dataset.rbeSilent = '1';
    console.warn('[RBE] no HLS player for this video; using Reddit\'s silent MP4 fallback');
    if (!toldSilent) { toldSilent = true; RBE.toast?.('This video plays silent: its HLS stream did not load. Opening the post plays it with sound.'); }
  };
  // A stream with no audio track at all (Reddit's silent preview of an external video, a GIF upload). Say it
  // once instead of leaving a "why is there no sound" mystery.
  let toldNoAudio = false;
  const silentStream = v => {
    if (v.dataset.rbeSilent) return;
    v.dataset.rbeSilent = '1';
    console.warn('[RBE] this video\'s stream has no audio track');
    if (!toldNoAudio) { toldNoAudio = true; RBE.toast?.('This video has no sound track (Reddit\'s silent preview or a GIF upload).'); }
  };
  function attach(v, item) {
    const fallback = () => {
      v._rbeHls?.destroy(); v._rbeHls = null;
      if (item.fallback && v.getAttribute('src') !== item.fallback) { silentFallback(v); v.src = item.fallback; if (v.dataset.rbeWantPlay && !outOfView(v)) v.play().catch(() => {}); }   // out of view: the observer starts it on entry
    };
    // Prefer hls.js: newer Chrome claims native HLS support but stalls at 0:00 on Reddit's streams
    if (item.hls && globalThis.Hls && Hls.isSupported()) {
      const hls = new Hls({ capLevelToPlayerSize: true, startLevel: -1 });
      hls.on(Hls.Events.ERROR, (_, data) => { if (data.fatal) { console.warn('[RBE] hls error', data.type, data.details); fallback(); } });
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (!hls.audioTracks.length && !hls.levels.some(l => /mp4a|ac-3|ec-3|opus|flac|alac/i.test(l.attrs?.CODECS || ''))) silentStream(v);
        if (v.dataset.rbeWantPlay && !outOfView(v) && !v.dataset.rbeStarted) tryPlay(v);
      });
      hls.loadSource(item.hls);
      hls.attachMedia(v);
      v._rbeHls = hls;
      // a paused player stops fetching: hls.js would keep filling its buffer, and the videos left behind in a feed
      // then share the bandwidth with the one on screen (seen in Firefox 2026-12-11: 5-8 s to a first frame)
      let stopped = false;
      const stop = () => { if (!stopped && v._rbeHls === hls && v.readyState >= 2) { stopped = true; try { hls.stopLoad(); } catch {} } };
      const resume = () => { if (stopped && v._rbeHls === hls) { stopped = false; try { hls.startLoad(-1); } catch {} } };
      v.addEventListener('pause', () => { if (!v.seeking) stop(); });
      v.addEventListener('play', resume);
      v.addEventListener('seeking', resume);
      return;
    }
    if (item.hls && v.canPlayType('application/vnd.apple.mpegurl')) {
      v.src = item.hls;
      v.addEventListener('error', fallback, { once: true });
      return;
    }
    if (item.fallback) { if (item.gif) { v.dataset.rbeSilent = '1'; v.loop = true; } else silentFallback(v); }   // a GIF's MP4 is meant to be silent: no "HLS did not load" toast
    v.src = item.fallback;
  }
  RBE.destroyVideos = root => root.querySelectorAll('video').forEach(v => { v._rbeDead = true; v.pause(); v._rbeHls?.destroy(); v.removeAttribute('src'); v.load(); });
})();

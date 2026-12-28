/* Runs in the PAGE's JS world so it can control Reddit's own players (including ones inside shadow DOM).
   Settings arrive from the content script via <html data-rbe-video='{"mode":"volume","volume":10}'>. */
(() => {
  if (window.__rbeMainWorld) return;
  window.__rbeMainWorld = true;

  // ---------- Prevent unwanted auto-scroll on Firefox unloaded-tab wake-up & Reddit auto feed reload ----------
  // 1. When Firefox wakes an unloaded feed tab, SessionStore / history scroll restoration can jump the fresh
  //    feed down to the old scrollY before shreddit-feed hydrates. Set scrollRestoration = 'manual' at
  //    document_start and snap any non-user scroll jump during load back to 0.
  // 2. When Reddit's background auto-refresh kicks in on visibilitychange (bg-auto-refresh-time-threshold),
  //    shreddit-feed's reloadFeed / restoreScrollAfterFailedRefresh / DOM replacement can jump scrollY back
  //    to where it thought it was. Block non-user programmatic jumps down right after wake-up / feed reload.
  (() => {
    const isFeedPage = () => !location.hash && !/\/comments\//.test(location.pathname);
    // Our lightbox, or Fast UI owning the page (<html data-rbe-fast="<route>">): the page scrolls are ours, not Reddit's
    const lbOpenNow = () => { const r = document.documentElement; if (!r) return false; const f = r.getAttribute('data-rbe-fast'); return r.hasAttribute('data-rbe-lb') || (!!f && f !== 'native'); };
    const origScrollTo = window.scrollTo.bind(window);
    const origScroll = window.scroll.bind(window);
    const origScrollBy = window.scrollBy.bind(window);
    const SCROLL_KEYS = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' ', 'j', 'k', 'J', 'K']);

    if (isFeedPage()) {
      try { history.scrollRestoration = 'manual'; } catch {}
    }

    let userInteracted = false;
    let userSinceWake = true;
    let loadGuardUntil = isFeedPage() ? Date.now() + 4500 : 0;
    let wakeAt = 0;
    let feedReloadAt = 0;
    let ownSnap = false;

    const snapTop = () => {
      if (window.scrollY <= 0) return;
      ownSnap = true;
      try { origScrollTo(0, 0); } finally { ownSnap = false; }
    };
    const markUser = e => {
      if (e && e.isTrusted === false) return;
      if (e && e.type === 'keydown' && !SCROLL_KEYS.has(e.key)) return;
      userInteracted = true;
      userSinceWake = true;
    };
    ['wheel', 'touchstart', 'pointerdown', 'keydown'].forEach(t =>
      window.addEventListener(t, markUser, { capture: true, passive: true })
    );

    const extendLoadGuard = () => {
      if (isFeedPage() && !userInteracted) {
        loadGuardUntil = Math.max(loadGuardUntil, Date.now() + 2500);
        if (window.scrollY > 0 && !lbOpenNow()) snapTop();
      }
    };
    document.addEventListener('DOMContentLoaded', extendLoadGuard, { once: true });
    window.addEventListener('load', extendLoadGuard, { once: true });
    window.addEventListener('pageshow', e => {
      if (!e.persisted && isFeedPage() && !userInteracted) {
        try { history.scrollRestoration = 'manual'; } catch {}
        loadGuardUntil = Math.max(loadGuardUntil, Date.now() + 2500);
        if (window.scrollY > 0 && !lbOpenNow()) snapTop();
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && isFeedPage()) {
        wakeAt = Date.now();
        userSinceWake = false;
      }
    });
    window.addEventListener('scroll', () => {
      if (ownSnap || lbOpenNow() || !isFeedPage()) return;
      const now = Date.now();
      if (!userInteracted && now < loadGuardUntil && window.scrollY > 0) {
        snapTop();
        return;
      }
      if (!userSinceWake && feedReloadAt && now - feedReloadAt < 5000 && window.scrollY > 100) {
        snapTop();
      }
    }, { passive: true });

    const targetTopOf = (args, isBy) => {
      let y = null;
      if (args.length === 1 && args[0] && typeof args[0] === 'object') {
        if (typeof args[0].top === 'number') y = args[0].top;
      } else if (args.length >= 2 && typeof args[1] === 'number') {
        y = args[1];
      }
      if (y === null || !Number.isFinite(y)) return null;
      return isBy ? window.scrollY + y : y;
    };
    const guardScrollCall = (orig, isBy) => function () {
      if (!ownSnap && !lbOpenNow() && isFeedPage()) {
        const now = Date.now();
        const targetTop = targetTopOf(arguments, isBy);
        if (targetTop !== null) {
          if (!userInteracted && now < loadGuardUntil && targetTop > 0) return;
          const inWake = !userSinceWake && (now - wakeAt < 8000 || (feedReloadAt && now - feedReloadAt < 5000));
          if (inWake) {
            // Reddit's reloadFeed scrolls up to top of shreddit-feed on automatic background refresh:
            // snap cleanly to 0 and guard against subsequent restoreScrollAfterFailedRefresh / anchoring jumps.
            if (isBy && targetTop <= 100 && window.scrollY > 100) {
              feedReloadAt = now;
              snapTop();
              return;
            }
            if (targetTop > 100) return;
          }
        }
      }
      return orig.apply(this, arguments);
    };
    window.scrollTo = guardScrollCall(origScrollTo, false);
    window.scroll = guardScrollCall(origScroll, false);
    window.scrollBy = guardScrollCall(origScrollBy, true);
  })();

  const P = HTMLMediaElement.prototype;
  const origPlay = P.play;
  const mutedDesc = Object.getOwnPropertyDescriptor(P, 'muted');
  const volDesc = Object.getOwnPropertyDescriptor(P, 'volume');
  const loopDesc = Object.getOwnPropertyDescriptor(P, 'loop');
  // Remember the audio state our own writes leave, so the volumechange they cause is never taken for the
  // user's (a video we had to mute before the first click stayed muted for good that way).
  const mine = new WeakMap();
  const note = el => mine.set(el, [mutedDesc.get.call(el), volDesc.get.call(el)]);
  const isMine = el => { const m = mine.get(el); return !!m && m[0] === el.muted && Math.abs(m[1] - el.volume) < 0.01; };
  const setMuted = (el, v) => { mutedDesc.set.call(el, v); note(el); };
  const setVol = (el, v) => { volDesc.set.call(el, v); note(el); };
  // May this video make sound now? Unmuting a playing video that may not makes the browser pause it, and
  // Reddit then restarts it with sound still refused: play, stop, play silent.
  const canSound = el => { try { if (navigator.getAutoplayPolicy) return navigator.getAutoplayPolicy(el) === 'allowed'; } catch {} return activated(); };

  let lastGesture = 0, lastTarget = null, lastPath = [];
  const gesture = () => Date.now() - lastGesture < 1200 || !!(navigator.userActivation && navigator.userActivation.isActive && Date.now() - lastGesture < 5000);
  // A recent click/key on THIS video's own player (the video, its controls, across shadow DOM).
  // A click elsewhere doesn't make Reddit's mute of a player the user's choice. Clicks on the rest
  // of the post (upvote, comments, title, Join) used to count because the walk up from the video
  // reaches the shared <article>; that made Reddit's mute of the video stick, so a video that
  // started with sound went back to muted. Inside a shadow root only that same root counts; in the
  // light DOM the player's own container is at most a couple of levels up.
  const userOn = el => {
    if (!gesture() || !lastTarget) return false;
    const root = el.getRootNode();
    // lastTarget is only the outermost shadow host, so a player nested deeper needs the event's path
    if (root !== document) return lastPath[0] === root.host || lastPath.some(n => n !== root && n.getRootNode?.() === root);
    let p = el;
    for (let i = 0; i < 3 && p; i++, p = p.parentElement) if (p.contains(lastTarget)) return true;
    return false;
  };
  const activated = () => !!navigator.userActivation?.hasBeenActive;
  // Parse the settings attribute only when it changes (the setters below run on every volume/mute write)
  let cfgCache = {};
  const readCfg = () => { try { cfgCache = JSON.parse(document.documentElement.dataset.rbeVideo || '{}'); } catch { cfgCache = {}; } };
  readCfg();
  new MutationObserver(readCfg).observe(document.documentElement, { attributes: true, attributeFilter: ['data-rbe-video'] });
  const cfg = () => cfgCache;
  // Our own players (viewer, lightbox) are built before they are attached, so `.rbe-root` alone misses them
  const ours = el => !!(el.dataset?.rbeOwn || el.closest?.('.rbe-root'));
  const active = el => { const m = cfgCache.mode; return !!m && m !== 'default' && el instanceof HTMLVideoElement && !ours(el); };

  const getSessionVol = () => {
    const s = document.documentElement.dataset.bbSessionVol;
    if (!s) return null;
    const n = +s;
    return Number.isFinite(n) && n > 0 && n <= 1 ? n : null;
  };
  const setSessionVol = v => {
    if (Number.isFinite(v) && v > 0 && v <= 1) document.documentElement.dataset.bbSessionVol = String(v);
  };
  const wantVol = c => getSessionVol() ?? Math.max(0, Math.min(1, (c.volume || 0) / 100));
  const wantMuted = c => c.mode === 'muted' || !wantVol(c);

  // Videos that had to start muted because the browser blocked audible autoplay; unmute on first interaction.
  const waitingForGesture = new Set();
  const onGesture = e => {
    lastGesture = Date.now();
    lastPath = e.composedPath();
    lastTarget = e.type === 'keydown' ? (document.activeElement || e.target) : e.target;
    const c = cfg();
    const vol = wantVol(c);
    if (c.mode !== 'volume' || !vol) return;
    for (const v of waitingForGesture) {
      if (!v.isConnected) { waitingForGesture.delete(v); continue; }
      if (!v.paused && !v.dataset.rbeUserAudio) { setVol(v, vol); setMuted(v, false); }
      waitingForGesture.delete(v);
    }
  };
  ['pointerdown', 'keydown', 'touchstart'].forEach(t => window.addEventListener(t, onGesture, true));

  function applyAudio(el, c) {
    if (el.dataset.rbeUserAudio) return;
    if (c.mode === 'muted') setMuted(el, true);
    else if (c.mode === 'volume' || c.mode === 'off') {
      const vol = wantVol(c);
      setVol(el, vol);
      // a playing muted video stays muted until it may make sound: unmuting it now would pause it
      if (vol && el.muted && !el.paused && !canSound(el)) { waitingForGesture.add(el); return; }
      setMuted(el, !vol);
    }
  }

  // While our lightbox is open (<html data-rbe-lb>), Reddit's players behind it stay paused.
  // Fast UI owning the page counts too: Reddit's hidden players must never start under it.
  const lbOpen = () => { const r = document.documentElement, f = r.getAttribute('data-rbe-fast'); return r.hasAttribute('data-rbe-lb') || (!!f && f !== 'native'); };
  const behindLb = el => lbOpen() && el instanceof HTMLVideoElement && !ours(el);
  function pausePlayed() { for (const v of played) { if (!v.isConnected) played.delete(v); else if (!v.paused) v.pause(); } }
  new MutationObserver(() => { if (lbOpen()) pausePlayed(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-rbe-lb', 'data-rbe-fast'] });
  // players inside shadow roots: catch anything that starts anyway (autoplay attribute, internal resume)
  document.addEventListener('play', e => { if (behindLb(e.target)) e.target.pause(); }, true);
  const played = new Set();   // for the safety net below (media events don't leave shadow roots)

  // Out of view (videoPauseOffscreen, `off` in the settings attribute). Reddit's players start a video a little
  // before it scrolls in, and they re-mount or restart theirs after buffering. video.js only pauses what its
  // scan found (light DOM, open shadow roots) and only when a video crosses the viewport's edge. Every play()
  // passes here, closed shadow roots included, so a start while the video is wholly outside the viewport is
  // held until it comes in. Holding the call instead of pausing after it also keeps a player that restarts
  // its video on every pause from fighting us in a loop.
  const rectOf = v => {
    // A just-inserted player often has no size yet: judge it by the nearest ancestor that has one (through shadow hosts).
    for (let n = v, i = 0; n && i < 12; i++) {
      const r = n.getBoundingClientRect();
      if (r.width && r.height) return r;
      n = n.parentElement || (n.getRootNode && n.getRootNode().host) || null;
    }
    return null;
  };
  const outside = el => {
    if (!el.isConnected) return false;
    const r = rectOf(el);
    if (!r) return false;          // nothing laid out at all: unknown, leave it to the page
    const z = cfg().zone;          // a pause zone (userscript/zone.js): out of view = its middle is past the lines
    if (z) { const c = (r.top + r.bottom) / 2; return c < innerHeight * z.top / 100 || c > innerHeight * (1 - z.bottom / 100) || r.right <= 0 || r.left >= innerWidth; }
    return r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth;
  };
  const held = new Set();          // page videos whose play() waits for them to come into view
  const closed = new WeakSet();    // videos in closed shadow roots: video.js cannot reach them, so we pause them
  const resume = new WeakSet();    // ...and play them again when they come back, as video.js does for the rest
  const closedRoot = el => { const r = el.getRootNode(); return r !== document && !!r.host && r.host.shadowRoot !== r; };
  const viewIO = new IntersectionObserver(entries => {
    const off = !!cfg().off;
    for (const e of entries) {
      const v = e.target;
      if (e.isIntersecting) {
        const yielded = v.dataset.rbeYield === '1';
        const go = !yielded && (held.delete(v) || resume.has(v));
        if (!yielded) resume.delete(v);
        if (!closed.has(v) && !yielded) viewIO.unobserve(v);
        if (go && v.isConnected && v.paused) v.play().catch(() => {});
      } else if (closed.has(v) && off && !v.paused) { v.pause(); resume.add(v); }
    }
  }, { threshold: 0.15 });
  // The observers only fire at the screen's edges: with a zone set, scrolling is checked against it
  const closedList = new Set();
  let zoneFrame = 0;
  function zoneCheck() {
    zoneFrame = 0;
    if (!cfg().zone) return;
    for (const v of [...held]) if (v.isConnected && !outside(v) && v.dataset.rbeYield !== '1') { held.delete(v); v.play().catch(() => {}); }
    for (const v of closedList) {
      if (!v.isConnected) { closedList.delete(v); continue; }
      if (outside(v)) { if (cfg().off && !v.paused) { v.pause(); resume.add(v); } }
      else if (resume.has(v) && v.paused) { resume.delete(v); v.play().catch(() => {}); }
    }
  }
  addEventListener('scroll', () => { if (!zoneFrame && cfg().zone) zoneFrame = requestAnimationFrame(zoneCheck); }, { passive: true, capture: true });
  function trackClosed(v) {
    if (closed.has(v)) return;
    closed.add(v);
    closedList.add(v);
    viewIO.observe(v);
    v.addEventListener('pause', () => { if (userOn(v)) resume.delete(v); });   // the user's pause stays
    v.addEventListener('play', () => guardStart(v));
  }
  function guardStart(v, allowUser = true) {
    if (behindLb(v)) { v.pause(); return; }
    if (cfg().off && (outside(v) || v.dataset.rbeYield === '1') && (!allowUser || !userOn(v)) && document.pictureInPictureElement !== v) { v.pause(); resume.add(v); viewIO.observe(v); }
  }
  // Native autoplay bypasses play(), and media events never leave a shadow root.
  // Listen when roots are created so closed players are covered before their first start.
  const origAttachShadow = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function () {
    const root = origAttachShadow.apply(this, arguments);
    root.addEventListener('play', e => {
      const v = e.target;
      if (!(v instanceof HTMLVideoElement) || ours(v)) return;
      played.add(v);
      if (closedRoot(v)) trackClosed(v);
      guardStart(v);
    }, true);
    root.addEventListener('volumechange', e => onVolChange(e), true);
    return root;
  };
  const origPause = P.pause;
  P.pause = function () { held.delete(this); return origPause.apply(this, arguments); };   // the page changed its mind

  P.play = function () {
    if (behindLb(this)) return Promise.resolve();
    if (this instanceof HTMLVideoElement && !ours(this)) { // so the lightbox can pause it, even inside shadow DOM
      if (cfg().loop && loopDesc && !loopDesc.get.call(this)) loopDesc.set.call(this, true);
      if (played.size > 40) for (const v of played) if (!v.isConnected) played.delete(v);
      played.add(this);
      if (closedRoot(this)) trackClosed(this);
      if (cfg().off && this.paused && (outside(this) || this.dataset.rbeYield === '1') && !userOn(this)) {
        held.add(this);
        viewIO.observe(this);
        return Promise.resolve();
      }
    }
    if (!active(this)) return origPlay.apply(this, arguments);
    played.add(this);
    const c = cfg();
    const user = gesture();
    if (c.mode === 'off' && !user && !this.dataset.rbeAllowed) {
      return Promise.resolve();               // swallow autoplay
    }
    if (user) this.dataset.rbeAllowed = '1';
    applyAudio(this, c);
    const el = this;
    return origPlay.call(this).catch(err => {
      if (err && err.name === 'NotAllowedError' && !el.muted) {
        setMuted(el, true);                    // browser refuses sound before first click → start muted
        waitingForGesture.add(el);
        return origPlay.call(el).catch(e => { if (e?.name !== 'AbortError') throw e; });
      }
      throw err;
    });
  };

  // Stop Reddit from overriding our audio level; accept changes that come from the user's own clicks.
  Object.defineProperty(P, 'muted', {
    configurable: true, enumerable: true,
    get() { return mutedDesc.get.call(this); },
    set(v) {
      if (active(this)) {
        if (this.hasAttribute('data-bb-vol-write')) {
          this.dataset.rbeUserAudio = '1';
          waitingForGesture.delete(this);
          setMuted(this, v);
          return;
        }
        if (!this.dataset.rbeUserAudio) {
          if (!userOn(this)) return;               // ignore page-initiated (un)mute
          // Only a change that leaves the video away from our level needs protecting from the
          // safety net below. An unmute that lands on our level must not switch that net off.
          if (!!v !== wantMuted(cfg())) this.dataset.rbeUserAudio = '1';
          waitingForGesture.delete(this);
        }
        this._rbePageWrite = performance.now();
      }
      setMuted(this, v);
    }
  });
  Object.defineProperty(P, 'volume', {
    configurable: true, enumerable: true,
    get() { return volDesc.get.call(this); },
    set(v) {
      if (active(this)) {
        if (this.hasAttribute('data-bb-vol-write')) {
          this.dataset.rbeUserAudio = '1';
          waitingForGesture.delete(this);
          setVol(this, v);
          if (v > 0 && cfg().mode !== 'muted') setSessionVol(v);
          return;
        }
        if (!this.dataset.rbeUserAudio) {
          if (!userOn(this)) return;
          if (Math.abs(v - wantVol(cfg())) > 0.01) this.dataset.rbeUserAudio = '1';
        }
        this._rbePageWrite = performance.now();
        if (userOn(this) && v > 0 && cfg().mode !== 'muted') setSessionVol(v);
      }
      setVol(this, v);
    }
  });

  // Re-apply our level when playback starts (players set `muted` on mount, before play()).
  // A video still waiting for a click is fine to unmute once the page has had one.
  document.addEventListener('playing', e => {
    const v = e.target;
    if (v instanceof HTMLVideoElement && !ours(v) && cfg().loop && loopDesc && !loopDesc.get.call(v)) loopDesc.set.call(v, true);
    if (!active(v)) return;
    if (waitingForGesture.has(v) && canSound(v)) waitingForGesture.delete(v);
    if (!waitingForGesture.has(v)) applyAudio(v, cfg());
  }, true);
  // The browser's own controls change volume/mute without the setters above: a change on this
  // player that differs from our level is the user's, and sticks for this page load.
  const onVolChange = e => {
    const v = e.target, c = cfg();
    if (!active(v) || isMine(v) || !mine.has(v)) return;
    if (performance.now() - (v._rbePageWrite || 0) < 100) return;
    if (!v.dataset.rbeUserAudio) {
      const want = c.mode === 'muted' ? null : wantVol(c);
      const isOurs = want === null ? v.muted : v.muted === (want === 0) && Math.abs(v.volume - want) < 0.01;
      if (isOurs) return;
      v.dataset.rbeUserAudio = '1';
      waitingForGesture.delete(v);
    }
    if (!v.muted && v.volume > 0 && c.mode !== 'muted') setSessionVol(v.volume);
  };
  document.addEventListener('volumechange', onVolChange, true);

  // Safety net: a playing video that is muted (or silent, e.g. volume left at 0) though the user
  // never changed its audio gets our level back. Only where the browser would let it make sound:
  // unmuting before that makes the browser pause it.
  // Videos inside shadow roots don't show up in querySelectorAll, so track what has played.
  document.addEventListener('play', e => { if (active(e.target)) played.add(e.target); }, true);
  setInterval(() => {
    const c = cfg();
    const want = wantVol(c);
    const audio = c.mode === 'volume' && want && !document.hidden;
    for (const v of played) {
      if (!v.isConnected) { played.delete(v); continue; }
      if (v.paused) continue;
      // Settings and layout can change after the start event and the last observer report.
      if (v instanceof HTMLVideoElement && !ours(v)) guardStart(v, false);
      if (v.paused || !audio || v.dataset.rbeUserAudio || !active(v) || !canSound(v)) continue;
      if (!v.muted && Math.abs(v.volume - want) < 0.01) continue;
      waitingForGesture.delete(v);
      setVol(v, want);
      setMuted(v, false);
    }
  }, 600);

  // Read-only console diagnostics include closed-root players that DOM queries cannot reach.
  window.__rbeVideoState = () => ({ viewport: innerHeight, settings: cfg(), videos: [...played].filter(v => v.isConnected).map(v => {
    const r = v.getBoundingClientRect();
    return { paused: v.paused, muted: v.muted, volume: v.volume, ready: v.readyState,
      closed: closedRoot(v), top: Math.round(r.top), bottom: Math.round(r.bottom),
      width: Math.round(r.width), height: Math.round(r.height), outside: outside(v) };
  }) });

  // Native autoplay attribute bypasses play(); neuter it when autoplay is off.
  const autoDesc = Object.getOwnPropertyDescriptor(P, 'autoplay');
  Object.defineProperty(P, 'autoplay', {
    configurable: true, enumerable: true,
    get() { return autoDesc.get.call(this); },
    set(v) { if (v && active(this) && cfg().mode === 'off') return; autoDesc.set.call(this, v); }
  });
  if (loopDesc) Object.defineProperty(P, 'loop', {
    configurable: true, enumerable: true,
    get() { return loopDesc.get.call(this); },
    set(v) {
      if (!v && cfg().loop && this instanceof HTMLVideoElement && !ours(this) && !this.hasAttribute('data-rbe-loop-set')) return;
      loopDesc.set.call(this, v);
    }
  });
})();
